#!/usr/bin/env python3
"""Credential-preserving maintenance; only fixed GitHub release artifacts are accepted."""
import argparse
import base64
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import tarfile
import platform
import time
import urllib.parse
import urllib.request
import urllib.error
import zipfile

ROOT = Path("/usr/local/libexec/aster-network-observatory")
CONFIG = Path("/etc/aster-network-observatory")
STATE = Path("/var/lib/aster-network-observatory")
RELEASE_BASE = "https://github.com/shaolonger/Komari-Theme-Aster/releases/download/"
PY_FILES = ["agent.py", "native.py", "public_speed.py", "tcp_quality.py", "tcpquality_full.py", "nodequality_full.py", "tcpquality_helper.py", "http_receiver.py", "updater.py"]
SERVICE_FILES = ["aster-network-observatory-agent.service", "aster-network-observatory-probe@.service", "aster-network-observatory-http.service", "aster-network-observatory.openrc", "aster-network-observatory-http.openrc", "aster-network-observatory-update.service", "aster-network-observatory-update.timer", "aster-network-observatory-update.openrc", "aster-network-observatory-tcpquality.service", "aster-network-observatory-tcpquality.openrc"]
JOURNAL = "upgrade-transaction.json"
HEALTH_SECONDS = 45


def atomic_write(path, data, mode=0o644):
    path = Path(path)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as temporary:
        temporary.write(data)
        temporary.flush()
        os.fsync(temporary.fileno())
        name = temporary.name
    os.chmod(name, mode)
    os.replace(name, path)


def manager():
    marker = CONFIG / "service-manager"
    return marker.read_text().strip() if marker.exists() else "systemd"


def service_name(config):
    probe = config.get("role", "node") == "probe"
    if manager() == "openrc":
        return "aster-network-observatory" + ("-probe-" + config["nodeUuid"] if probe else "")
    return "aster-network-observatory-probe@" + config["nodeUuid"] + ".service" if probe else "aster-network-observatory-agent.service"


def service(name, action, check=True):
    args = ["rc-service", name, action] if manager() == "openrc" else ["systemctl", action, name]
    return subprocess.run(args, check=check, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, timeout=50)


def disable_tcpquality_helper():
    """Keep the privileged helper off until all workers are safely upgraded.

    This is persistent across reboot. A failed rollback never restarts it with
    old root-UID workers.
    """
    if manager() == "openrc":
        name = "aster-network-observatory-tcpquality"
        # Prevent a reboot during an unexpectedly slow stop from restarting
        # the root helper alongside workers restored from the old version.
        subprocess.run(["rc-update", "del", name, "default"], check=False, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        enabled = subprocess.run(["rc-update", "show", "default"], check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        if any(line.strip().split()[0:1] == [name] for line in enabled.stdout.decode().splitlines()):
            raise RuntimeError("无法安全停用完整 TcpQuality 执行器的开机启动")
        service(name, "stop", check=False)
        active = service(name, "status", check=False)
        if active.returncode == 0:
            raise RuntimeError("无法安全停用完整 TcpQuality 执行器")
    else:
        name = "aster-network-observatory-tcpquality.service"
        subprocess.run(["systemctl", "disable", name], check=False, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        enabled = subprocess.run(["systemctl", "is-enabled", "--quiet", name], check=False)
        if enabled.returncode == 0:
            raise RuntimeError("无法安全停用完整 TcpQuality 执行器的开机启动")
        subprocess.run(["systemctl", "stop", name], check=False, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        active = subprocess.run(["systemctl", "is-active", "--quiet", name], check=False)
        if active.returncode == 0:
            raise RuntimeError("无法安全停用完整 TcpQuality 执行器")


def journal_files(configs):
    files = {str(ROOT / name) for name in [*PY_FILES, *SERVICE_FILES, "release.json"]}
    if manager() == "openrc":
        files.update(str(Path("/etc/init.d") / service_name(c)) for c in configs)
        files.update(str(Path("/etc/init.d") / n) for n in ["aster-network-observatory-http", "aster-network-observatory-update", "aster-network-observatory-tcpquality"])
    else:
        files.update(str(Path("/etc/systemd/system") / n) for n in SERVICE_FILES if n.endswith((".service", ".timer")))
    return files


def recover():
    file = STATE / JOURNAL
    if not file.exists():
        return False
    data = json.loads(file.read_text())
    if data.get("disableTcpQuality") or any("aster-network-observatory-tcpquality" in name for name in data.get("services", [])):
        disable_tcpquality_helper()
        print("为保护旧探测器，完整 TcpQuality 执行器已停用；恢复完成后如需重新启用，请执行一键安装器 --upgrade --enable-tcpquality-full。", file=sys.stderr)
    # The journal is root-only. Still reject paths outside our own service files.
    allowed = journal_files(data["configs"])
    for name in data["services"]:
        service(name, "stop", check=False)
    for name, previous in data["files"].items():
        if name not in allowed:
            raise ValueError("升级恢复记录包含非探测器文件")
        path = Path(name)
        if previous is None:
            path.unlink(missing_ok=True)
        else:
            atomic_write(path, base64.b64decode(previous["data"]), previous["mode"])
    if manager() == "systemd":
        subprocess.run(["systemctl", "daemon-reload"], check=True)
        for name in data["services"]:
            subprocess.run(["systemctl", "reset-failed", name], check=True)
    for name in data["services"]:
        if "aster-network-observatory-tcpquality" in name:
            continue
        service(name, "start")
    file.unlink()
    return True


def version_tuple(version):
    if not isinstance(version, str) or not re.fullmatch(r"\d+\.\d+\.\d+", version):
        raise ValueError("发行版本无效")
    return tuple(map(int, version.split(".")))


def release_url(release):
    version_tuple(release.get("version"))
    if release.get("protocol") != 2 or not re.fullmatch(r"v\d+\.\d+\.\d+", release.get("releaseTag", "")) or not re.fullmatch(r"Aster-Network-Observatory-v\d+\.\d+\.\d+\.zip", release.get("archive", "")):
        raise ValueError("面板没有提供兼容的固定版本发行包")
    return RELEASE_BASE + release["releaseTag"] + "/" + release["archive"]


class HTTPSRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, message, headers, newurl):
        if urllib.parse.urlsplit(newurl).scheme != "https":
            raise ValueError("发行包只允许通过 HTTPS 下载")
        return super().redirect_request(request, fp, code, message, headers, newurl)


def download(url, output, limit):
    opener = urllib.request.build_opener(HTTPSRedirect())
    deadline = time.monotonic() + 150
    with opener.open(url, timeout=30) as response, open(output, "wb") as file:
        size = 0
        while True:
            if time.monotonic() > deadline:
                raise ValueError("下载超时")
            block = response.read(65536)
            if not block:
                break
            size += len(block)
            if size > limit:
                raise ValueError("发行包超过升级大小限制")
            file.write(block)


def bundle_files(archive, checksum, release):
    expected_digest = checksum.read_text().strip()
    match = re.fullmatch(r"([0-9a-f]{64})\s+\*?" + re.escape(release["archive"]), expected_digest)
    if not match or hashlib.sha256(archive.read_bytes()).hexdigest() != match[1]:
        raise ValueError("发行包 SHA-256 校验失败")
    expected = {"runner/" + name for name in [*PY_FILES, *SERVICE_FILES, "release.json"]} | {"komari-plugin.json"}
    files = {}
    with zipfile.ZipFile(archive) as bundle:
        if len(bundle.infolist()) > 80:
            raise ValueError("发行包文件数量异常")
        for entry in bundle.infolist():
            if entry.filename not in expected:
                continue
            if entry.filename in files or entry.file_size > 2 * 1024 * 1024 or (entry.external_attr >> 16) & 0o170000 == 0o120000:
                raise ValueError("发行包包含重复、不安全或过大的文件")
            files[entry.filename] = bundle.read(entry)
    if set(files) != expected:
        raise ValueError("发行包缺少升级文件")
    manifest = json.loads(files["komari-plugin.json"])
    if manifest.get("short") != "aster-network-observatory" or release["archive"] != "Aster-Network-Observatory-v" + manifest.get("version", "") + ".zip" or json.loads(files["runner/release.json"]) != release:
        raise ValueError("发行包版本与面板声明不一致")
    source = files["runner/agent.py"].decode()
    if not re.search(r'^RUNNER_VERSION = "' + re.escape(release["version"]) + '"$', source, re.M):
        raise ValueError("探测器版本与发行声明不一致")
    for name in PY_FILES:
        compile(files["runner/" + name], name, "exec")
    for name in SERVICE_FILES:
        if name.endswith(".openrc"):
            subprocess.run(["sh", "-n"], input=files["runner/" + name], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    return files


def install_services(files, configs):
    if manager() == "openrc":
        for config in configs:
            atomic_write(Path("/etc/init.d") / service_name(config), files["runner/aster-network-observatory.openrc"], 0o755)
        for name in ["aster-network-observatory-http", "aster-network-observatory-update", "aster-network-observatory-tcpquality"]:
            atomic_write(Path("/etc/init.d") / name, files["runner/" + name + ".openrc"], 0o755)
    else:
        for name in SERVICE_FILES:
            if name.endswith((".service", ".timer")):
                atomic_write(Path("/etc/systemd/system") / name, files["runner/" + name])
        subprocess.run(["systemctl", "daemon-reload"], check=True)


def enable_scheduler():
    if manager() == "openrc":
        subprocess.run(["rc-update", "add", "aster-network-observatory-update", "default"], check=True)
        if service("aster-network-observatory-update", "status", check=False).returncode:
            service("aster-network-observatory-update", "start")
    else:
        subprocess.run(["systemctl", "enable", "--now", "aster-network-observatory-update.timer"], check=True)


def install_diagnostic_tools(missing):
    # Only the distribution's configured repositories and these fixed
    # package names are used. Neither tool names nor commands come from the panel.
    for manager, dns_package, install_args in (
        ("apk", "bind-tools", ["add", "--no-cache"]),
        ("apt-get", "dnsutils", ["install", "-y", "--no-install-recommends"]),
        ("dnf", "bind-utils", ["install", "-y"]),
        ("yum", "bind-utils", ["install", "-y"]),
        ("zypper", "bind-utils", ["--non-interactive", "install"]),
    ):
        executable = shutil.which(manager)
        if not executable:
            continue
        packages = [tool for tool in ("bash", "curl", "jq", "python3", "bc", "sysbench", "fio") if tool in missing]
        if "dig" in missing:
            packages.append(dns_package)
        if not packages:
            return
        env = {**os.environ, "DEBIAN_FRONTEND": "noninteractive"}
        if manager == "apt-get":
            if "fio" in packages or "sysbench" in packages:
                install_args.append("--no-remove")
            subprocess.run([executable, "update"], check=True, timeout=90, env=env)
        subprocess.run([executable, *install_args, *packages], check=True, timeout=120, env=env)
        return
    raise ValueError("未找到受支持的系统包管理器")


# Official archives. Never accept an archive name, checksum or shell from the server.
GB5 = {
    "x86_64": ("Linux", "32037e55c3dc8f360fe16b7fbb188d31387ea75980e48d8cf028330e3239c404"),
    "aarch64": ("LinuxARMPreview", "9eb3ca9ec32abf0ebe1c64002b19108bfea53c411c6b556b0c2689514b8cbd6f"),
}


def install_gb5(destination, architecture):
    variant, expected = GB5[architecture]
    folder = "Geekbench-5.5.1-" + variant
    required = {"geekbench5", "geekbench_" + architecture, "geekbench.plar"}
    if destination.exists() or destination.is_symlink():
        raise ValueError("Geekbench 缓存目录异常，请检查权限")
    with tempfile.TemporaryDirectory(prefix=".gb5-", dir=ROOT) as temporary:
        archive, stage = Path(temporary) / "gb5.tar.gz", Path(temporary) / "bin"
        download("https://cdn.geekbench.com/" + folder + ".tar.gz", archive, 120 * 1024**2)
        digest = hashlib.sha256()
        with archive.open("rb") as stream:
            for chunk in iter(lambda: stream.read(65536), b""):
                digest.update(chunk)
        if digest.hexdigest() != expected:
            raise ValueError("Geekbench 5 下载校验失败")
        stage.mkdir()
        with tarfile.open(archive, "r:gz") as bundle:
            for entry in bundle:
                name = entry.name.split("/")[-1]
                if entry.isdir() and entry.name == folder:
                    continue
                if (not entry.isfile() or entry.name != folder + "/" + name or
                        not 0 < entry.size <= 80 * 1024**2):
                    raise ValueError("Geekbench 5 压缩包结构异常")
                if architecture == "aarch64" and name == "geekbench_armv7":
                    continue
                if name not in required:
                    raise ValueError("Geekbench 5 文件异常")
                required.remove(name)
                with bundle.extractfile(entry) as source, (stage / name).open("xb") as target:
                    shutil.copyfileobj(source, target)
                (stage / name).chmod(0o644 if name.endswith(".plar") else 0o755)
        if required:
            raise ValueError("Geekbench 5 文件不完整")
        stage.chmod(0o755)
        stage.rename(destination)


def prepare_hq(native):
    # No privileged execution of benchmarks, even for version checks.
    available = native.hq_capacity(STATE)
    missing = set(native.HQ_TOOLS) - set(native.hq_available(verify=False))
    packages = missing - {"geekbench5"}
    architecture = platform.machine()
    gb = "geekbench5" in missing and native.hq_gb5_ready(available)
    supported = architecture in GB5 and platform.libc_ver()[0] == "glibc"
    if packages or (gb and supported):
        if available < 160:
            raise ValueError(f"安装工具需 160 MiB 可用内存，当前 {available} MiB，将使用已有工具")
        if min(shutil.disk_usage(p).free for p in (ROOT, STATE, "/")) < 512 * 1024**2:
            raise ValueError("自动准备 HQ 需要至少 512 MiB 可用空间，将使用已有工具")
        # Limit retries on unavailable repositories / slow links across restarts.
        stamp = ROOT / ".hq-attempt"
        if stamp.exists() and 0 <= time.time() - stamp.stat().st_mtime < 6 * 3600:
            raise ValueError("上次准备未完成，6 小时内不重复安装")
        atomic_write(stamp, b"")
        if packages:
            install_diagnostic_tools(packages)
        if gb and supported and native.hq_gb5_ready(native.hq_capacity(STATE)):
            install_gb5(native.HQ_CACHE, architecture)
        if packages - set(native.hq_available(verify=False)):
            raise ValueError("软件源未能补齐 HQ 工具")
        stamp.unlink()
    if not native.hq_gb5_ready(available):
        return "内存和 Swap 余量不足以运行 Geekbench 5，按可用工具运行 Sysbench 和 fio"
    if gb and not supported:
        return "该平台无适配的 Geekbench 5 包，仅检测可用分项"
    return "HQ 依赖检查完成，等待探测器验证"


def repair_diagnostics(agent, configs, policies, missing, hq=False):
    if any(policy.get("busy") for policy in policies) or any(
        service(service_name(config), "status", check=False).returncode != 0 for config in configs
    ):
        return
    release = policies[0]["release"]
    release_url(release)
    if any(policy["release"] != release for policy in policies):
        return
    leases = []
    hq_message = ""
    state, message = "waiting", "等待同机测量端空闲后补齐 IP 质量与解锁检测依赖"
    try:
        for config in configs:
            claim = {"action": "claim", "version": release["version"], "automatic": True}
            if hq and config.get("role") == "node":
                claim["prepareHQ"] = True
            lease = agent.api_request(config, "maintenance", method="POST", body=claim)
            leases.append((config, lease["lease"]))
        if hq:
            try:
                hq_message = prepare_hq(agent.native)
                state, message = "ok", hq_message
            except (OSError, ValueError, tarfile.TarError, EOFError, subprocess.SubprocessError) as exc:
                print(str(exc), file=sys.stderr)
                hq_message = str(exc) if isinstance(exc, ValueError) else "HQ 准备未完成，请检查软件源、下载和维护日志"
                state, message = "failed", hq_message
        else:
            install_diagnostic_tools(missing)
            if agent.native.missing_diagnostic_tools():
                raise ValueError("安装后仍有检测依赖不可用")
            state, message = "ok", "已补齐 IP 质量与解锁检测依赖"
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        if not isinstance(error, urllib.error.HTTPError) or error.code != 409:
            state, message = "failed", "补齐检测依赖未完成，下次维护会重试；请检查本机维护日志和软件源"
            print(str(error), file=sys.stderr)
    finally:
        for config, lease in leases:
            try:
                body = {"action": "release", "lease": lease, "state": state, "message": message}
                if hq_message and config.get("role") == "node":
                    body["hqPreparation"] = hq_message
                agent.api_request(config, "maintenance", method="POST", body=body)
            except (OSError, ValueError):
                pass  # The lease also has a server-side deadline.


def perform(args):
    urgent = args.command == "prepare-hq"
    repair_only = urgent or args.command == "repair-diagnostics"
    if repair_only and (STATE / JOURNAL).exists():
        return  # Leave recovery to the normal updater service.
    if not repair_only:
        recover()
    if args.command == "recover":
        return
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import agent
    paths = ([CONFIG / "agent.json"] if (CONFIG / "agent.json").exists() else []) + sorted(CONFIG.glob("probe-*.json"))
    configs = [agent.load_config(p) for p in paths]
    if not configs:
        if args.command != "manual":
            return
        raise ValueError("未找到已有凭证；首次安装请勿使用 --upgrade")
    auto = args.command == "auto"
    missing = []
    can_repair = (repair_only or (auto and manager() == "openrc")) and any(c["role"] == "node" for c in configs)
    if can_repair:
        if not urgent:
            missing = agent.native.missing_diagnostic_tools()
    elif repair_only:
        return
    if args.command == "manual":
        if args.node_uuid and args.probe_id:
            raise ValueError("--node-uuid 与 --probe-id 不能同时使用")
        if args.profile != "preserve":
            raise ValueError("维护升级保留原安装模式；调整工具请使用不带 --upgrade 的安装命令")
        selected_id = args.probe_id or args.node_uuid
        selected_role = "probe" if args.probe_id else "node"
        selected = next((c for c in configs if c.get("role", "node") == selected_role and (not selected_id or c["nodeUuid"] == selected_id)), None)
        if not selected or (args.server_url and agent.validate_base_url(args.server_url) != selected["serverUrl"]):
            raise ValueError("升级参数与已保存的面板 / 节点身份不匹配，未修改凭证")
    try:
        policies = [agent.api_request(c, "update-policy") for c in configs]
    except urllib.error.HTTPError as error:
        if error.code == 404:
            if auto or repair_only:
                return
            raise ValueError("请先更新面板网络观测插件，以使用保留凭证的维护升级") from error
        raise
    def report(message, state="waiting"):
        for config, policy in zip(configs, policies):
            if args.command == "manual" or policy.get("enabled"):
                agent.api_request(config, "maintenance", method="POST", body={"action": "report", "state": state, "message": message})
    # A local wakeup is just a hint. Recheck the live request before acting.
    if urgent and not any(c["role"] == "node" and p.get("wakeHQ") is True
                          for c, p in zip(configs, policies)):
        return
    if (auto or repair_only) and not all(p.get("enabled") is True for p in policies):
        if (auto or urgent) and any(p.get("enabled") for p in policies):
            report("本机另有接入身份尚未允许自动更新，等待管理员授权")
        return
    if urgent:
        if any(p.get("busy") for p in policies):
            report("同机测量尚未结束，等待空闲后准备 HQ")
            return
        if any(service(service_name(c), "status", check=False).returncode != 0 for c in configs):
            report("同机有探测器已停用，请检查服务状态")
            return
        if any(p["release"] != policies[0]["release"] for p in policies):
            report("同机身份的建议版本不同，请先统一版本")
            return
    # Use separate leases so failures in the optional DNS packages cannot
    # permanently suppress HQ maintenance (and vice versa).
    if missing:
        repair_diagnostics(agent, configs, policies, missing)
    if can_repair and any(
            c["role"] == "node" and p.get("prepareHQ") is True for c, p in zip(configs, policies)):
        repair_diagnostics(agent, configs, policies, [], hq=True)
    if repair_only:
        return
    release = policies[0]["release"]
    url = release_url(release)
    if any(p["release"] != release for p in policies):
        raise ValueError("本机接入身份的面板建议版本不同，等待管理员统一后升级")
    current = re.search(r'^RUNNER_VERSION = "([\d.]+)"$', (ROOT / "agent.py").read_text(), re.M)
    if not current:
        raise ValueError("无法确定已安装探测器版本")
    if args.command == "auto" and version_tuple(current[1]) >= version_tuple(release["version"]):
        report("检查完成：当前探测器 " + current[1] + " 无需更新", "ok")
        return
    if version_tuple(current[1]) > version_tuple(release["version"]):
        raise ValueError("面板建议版本早于当前探测器，拒绝降级")
    if any(p.get("busy") for p in policies):
        if args.command == "auto":
            report("当前测量尚未结束，等待下次空闲检查")
            return
        raise ValueError("测量尚未结束，等待下一次检查或空闲后重试")
    services = [service_name(c) for c in configs if service(service_name(c), "status", check=False).returncode == 0]
    helper_name = "aster-network-observatory-tcpquality" if manager() == "openrc" else "aster-network-observatory-tcpquality.service"
    helper_installed = (Path("/etc/init.d") / helper_name).exists() if manager() == "openrc" else (Path("/etc/systemd/system") / helper_name).exists()
    if args.command == "auto" and len(services) != len(configs):
        report("存在管理员停止的探测器，等待其恢复后更新")
        return  # Never restart a worker the administrator intentionally stopped.
    if args.command == "manual" and service_name(selected) not in services:
        services.append(service_name(selected))
    helper_running = helper_installed and service(helper_name, "status", check=False).returncode == 0
    helper_requested = helper_running or os.environ.get("ASTER_ENABLE_TCPQUALITY_FULL") == "1"
    leases = []
    try:
        with tempfile.TemporaryDirectory(prefix="aster-upgrade-") as temporary:
            directory = Path(temporary)
            archive, checksum = directory / release["archive"], directory / "checksum"
            download(url, archive, 8 * 1024 * 1024)
            download(url + ".sha256", checksum, 1024)
            files = bundle_files(archive, checksum, release)
            candidate = directory / "candidate"
            candidate.mkdir()
            for name in PY_FILES:
                (candidate / name).write_bytes(files["runner/" + name])
            for path in paths:
                subprocess.run([sys.executable, "-B", str(candidate / "agent.py"), "check", "--config", str(path)], check=True, timeout=35, stdout=subprocess.DEVNULL)
            for config in configs:
                lease = agent.api_request(config, "maintenance", method="POST", body={"action": "claim", "version": release["version"], "automatic": args.command == "auto"})
                leases.append((config, lease["lease"]))
            targets = journal_files(configs)
            snapshot = {name: {"data": base64.b64encode(Path(name).read_bytes()).decode(), "mode": Path(name).stat().st_mode & 0o777} if Path(name).exists() else None for name in targets}
            atomic_write(STATE / JOURNAL, json.dumps({"files": snapshot, "services": services, "configs": configs_without_tokens(configs), "disableTcpQuality": bool(helper_installed or helper_requested)}).encode(), 0o600)
            try:
                if helper_installed:
                    disable_tcpquality_helper()
                for name in services:
                    service(name, "stop")
                previous_instances = {service_name(c): agent.api_request(c, "update-policy").get("instanceId", "") for c in configs}
                for name in [*PY_FILES, *SERVICE_FILES, "release.json"]:
                    atomic_write(ROOT / name, files["runner/" + name], 0o755 if name.endswith(".openrc") else 0o644)
                install_services(files, configs)
                for name in services:
                    service(name, "start")
                deadline = time.monotonic() + HEALTH_SECONDS
                def healthy(config):
                    name = service_name(config)
                    status = agent.api_request(config, "update-policy")
                    return service(name, "status", check=False).returncode == 0 and status.get("version") == release["version"] and bool(re.fullmatch(r"[0-9a-f]{32}", status.get("instanceId", ""))) and status["instanceId"] != previous_instances[name]
                while True:
                    if all(healthy(c) for c in configs if service_name(c) in services):
                        break
                    if time.monotonic() >= deadline:
                        raise RuntimeError("新版探测器启动 / 心跳检查未通过")
                    time.sleep(1)
                enable_scheduler()
                if helper_requested:
                    if manager() == "openrc":
                        subprocess.run(["rc-update", "add", helper_name, "default"], check=True)
                        service(helper_name, "start")
                    else:
                        subprocess.run(["systemctl", "enable", "--now", helper_name], check=True)
                (STATE / JOURNAL).unlink()
            except BaseException:
                for name in services:
                    service(name, "stop", check=False)
                recover()
                raise
        message = f"探测器已升级至 {release['version']}，原配置和凭证保持不变"
        print(message)
        state = "ok"
    except BaseException:
        message, state = "升级未完成；已保留原凭证并恢复原探测器（若已进入替换阶段）", "failed"
        if helper_installed or helper_requested:
            message += "；若完整 TcpQuality 执行器已停用，请执行一键安装器 --upgrade --enable-tcpquality-full 重新启用"
            print(message, file=sys.stderr)
        raise
    finally:
        for config, lease in leases:
            try:
                agent.api_request(config, "maintenance", method="POST", body={"action": "release", "lease": lease, "state": locals().get("state", "waiting"), "message": locals().get("message", "等待其他本机身份空闲，下次重试")})
            except Exception:
                pass  # The reservation expires independently after ten minutes.


def configs_without_tokens(configs):
    return [{"role": c.get("role", "node"), "nodeUuid": c["nodeUuid"]} for c in configs]


def main():
    parser = argparse.ArgumentParser(description="Aster 保留凭证升级器")
    parser.add_argument("command", choices=["manual", "auto", "recover", "repair-diagnostics", "prepare-hq"])
    parser.add_argument("--server-url", default="")
    parser.add_argument("--node-uuid", default="")
    parser.add_argument("--probe-id", default="")
    parser.add_argument("--profile", choices=["preserve", "lite", "full", "auto"], default="preserve")
    args = parser.parse_args()
    try:
        if os.geteuid() != 0:
            raise PermissionError("请使用 root / sudo 执行升级")
        STATE.mkdir(mode=0o700, parents=True, exist_ok=True)
        with open(STATE / "upgrade.lock", "w") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            perform(args)
    except BlockingIOError:
        if args.command in {"auto", "recover", "repair-diagnostics", "prepare-hq"}:
            return 0
        print("另一个升级进程正在运行，请稍后重试", file=sys.stderr)
        return 1
    except Exception as error:
        print("探测器升级未完成：" + str(error), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
