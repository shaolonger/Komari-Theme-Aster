#!/usr/bin/env python3
"""Fixed native measurements. Jobs are data; no supplied text is executed."""
import hashlib
import ipaddress
import json
import os
import re
import select
import shutil
import subprocess
import tempfile
import time
import threading
import socket
import statistics
import signal
import math
import sys
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlsplit
from datetime import datetime, timezone
from contextlib import contextmanager
from pathlib import Path

HOST = re.compile(r"^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$", re.I)
_active = {}
_active_lock = threading.Lock()
_task_local = threading.local()
_auth_scheme_cache = None
_auth_scheme_lock = threading.Lock()


@contextmanager
def task_context(task_id):
    event = threading.Event()
    with _active_lock:
        _active[task_id] = event
    _task_local.cancel = event
    try:
        yield
    finally:
        with _active_lock:
            _active.pop(task_id, None)
        _task_local.cancel = None


def active_tasks():
    with _active_lock:
        return list(_active)


def reconcile_tasks(allowed):
    with _active_lock:
        for task_id, event in _active.items():
            if task_id not in allowed:
                event.set()


def cancelled():
    event = getattr(_task_local, "cancel", None)
    return bool(event and event.is_set())


def host(value):
    if not isinstance(value, str) or not value or len(value) > 253:
        raise ValueError("测量目标无效")
    try:
        ipaddress.ip_address(value)
    except ValueError:
        if re.fullmatch(r"[0-9.]+", value) or not HOST.fullmatch(value):
            raise ValueError("测量目标必须是主机名或 IP")
    return value


def integer(value, minimum, maximum, label):
    if isinstance(value, bool) or not isinstance(value, int) or not minimum <= value <= maximum:
        raise ValueError(label + "无效")
    return value


def execute(command, timeout=30, env=None, cwd=None, input_text=None):
    process = subprocess.Popen(command, stdin=subprocess.PIPE if input_text is not None else None,
                               stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, env=env, cwd=cwd,
                               start_new_session=True)
    deadline = time.monotonic() + timeout
    while True:
        if cancelled() or time.monotonic() >= deadline:
            code, reason = (130, "检测已取消") if cancelled() else (124, "测量超时")
            try:
                os.killpg(process.pid, signal.SIGTERM)
            except ProcessLookupError:
                pass
            try:
                output, _ = process.communicate(timeout=2)
            except subprocess.TimeoutExpired:
                try:
                    os.killpg(process.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                output, _ = process.communicate()
            return code, output, reason
        try:
            pending, input_text = input_text, None
            output, error = process.communicate(input=pending, timeout=min(0.25, max(0.01, deadline - time.monotonic())))
            return process.returncode, output, error[:4000]
        except subprocess.TimeoutExpired:
            continue


def family_args(options):
    value = options.get("family", "auto")
    if value not in {"auto", "4", "6"}:
        raise ValueError("地址族无效")
    return [] if value == "auto" else ["-" + value]


def tcp_connect_quality(address, port, count):
    """Full TCP handshakes to one observed IP; failures are not packet loss."""
    count = integer(count, 1, 10, "TCP 样本数")
    try:
        ip = ipaddress.ip_address(address)
    except ValueError:
        return {"method": "TCP connect", "state": "unavailable", "address": "", "addressScope": "unknown", "sent": 0, "received": 0, "failurePercent": None, "avgMs": None, "medianMs": None, "minMs": None, "maxMs": None, "stdevMs": None, "samples": []}
    samples, attempts = [], []
    family = socket.AF_INET6 if ip.version == 6 else socket.AF_INET
    for i in range(count):
        if cancelled():
            break
        started = time.monotonic()
        try:
            with socket.socket(family, socket.SOCK_STREAM) as connection:
                connection.settimeout(1.5)
                connection.connect((str(ip), port))
                elapsed = (time.monotonic() - started) * 1000
                samples.append(elapsed)
                attempts.append({"index": i + 1, "state": "ok", "rttMs": elapsed, "address": str(ip), "error": ""})
        except OSError as error:
            attempts.append({"index": i + 1, "state": "timeout" if isinstance(error, (TimeoutError, socket.timeout)) else "refused" if isinstance(error, ConnectionRefusedError) else "failed", "rttMs": None, "address": str(ip), "error": str(error)[:200]})
        if i + 1 < count:
            time.sleep(0.1)
    sent = len(attempts)
    return {"method": "TCP connect", "state": "ok" if len(samples) == count else "partial" if samples else "failed", "address": str(ip), "addressScope": "public" if ip.is_global and not ip.is_multicast else "non-public", "sent": sent, "received": len(samples), "failurePercent": 100 * (sent - len(samples)) / sent if sent else None, "avgMs": statistics.mean(samples) if samples else None, "medianMs": statistics.median(samples) if samples else None, "minMs": min(samples) if samples else None, "maxMs": max(samples) if samples else None, "stdevMs": statistics.pstdev(samples) if samples else None, "samples": attempts}


def resolve_ip(target, options):
    """Use the OS resolver in a bounded child, then pin this measurement's IP."""
    pinned = options.get("pinnedIp")
    if pinned:
        candidates = [pinned]
    else:
        resolver = "import socket,sys,json; f={'4':socket.AF_INET,'6':socket.AF_INET6}.get(sys.argv[2],socket.AF_UNSPEC); print(json.dumps(list(dict.fromkeys(r[4][0] for r in socket.getaddrinfo(sys.argv[1],None,f,socket.SOCK_STREAM)))[:16]))"
        code, raw, error = execute([sys.executable, "-c", resolver, host(target), options.get("family", "auto")], 5)
        if code:
            raise ValueError("DNS 解析失败或超时：" + error[:200])
        candidates = json.loads(raw)
    for candidate in candidates:
        ip = ipaddress.ip_address(candidate)
        if options.get("family", "auto") in {"auto", str(ip.version)}:
            return str(ip)
    raise ValueError("没有符合地址族的解析地址")


def latency(target, options):
    target = host(target)
    family_args(options)
    port = integer(options.get("port", 443), 1, 65535, "端口")
    started = datetime.now(timezone.utc).isoformat()
    try:
        address = resolve_ip(target, options)
        ip = ipaddress.ip_address(address)
        if not ip.is_global or ip.is_multicast:
            raise ValueError("解析为非公网地址，未执行公共目标探测")
        quality = tcp_connect_quality(address, port, 10)
        data = {"kind": "latency", "state": quality["state"], "method": "TCP connect", "target": target, "resolvedIp": address, "family": str(ip.version), "port": port, "startedAt": started, "tcpQuality": quality}
        if options.get("https") and port == 443:
            # Independent application check; do not substitute its timing for TCP samples.
            data["https"] = website(target, {key: value for key, value in {**options, "pinnedIp": address}.items() if key != "tcpSamples"}) if shutil.which("curl") else {"kind": "website", "state": "missing", "diagnostic": "没有 curl，未采集 HTTPS 应用阶段"}
        data["completedAt"] = datetime.now(timezone.utc).isoformat()
        return data
    except (ValueError, OSError) as error:
        return {"kind": "latency", "state": "failed", "method": "TCP connect", "target": target, "family": options.get("family"), "port": port, "startedAt": started, "completedAt": datetime.now(timezone.utc).isoformat(), "errorStage": "dns", "diagnostic": str(error)[:500], "tcpQuality": tcp_connect_quality("", port, 10)}


def mtr_hops(payload):
    """Statistics from one MTR run only. Silence has no RTT, including Last=0."""
    hops = []
    for index, hub in enumerate(payload.get("report", {}).get("hubs", [])[:64]):
        sent = max(0, int(hub.get("Snt", 0)))
        loss = min(100, max(0, float(hub.get("Loss%", 100))))
        received = int(hub.get("Rcv", round(sent * (100 - loss) / 100)))
        responded = received > 0
        address = str(hub.get("host") or "")
        if address in {"???", "*"}:
            address = ""
        stats = {key: float(hub[field]) if responded and isinstance(hub.get(field), (int, float)) else None for key, field in [("lastMs", "Last"), ("avgMs", "Avg"), ("bestMs", "Best"), ("worstMs", "Wrst"), ("stdevMs", "StDev")]}
        hops.append({"ttl": int(hub.get("count", index + 1)), "address": address, "asn": "", "rttMs": stats["avgMs"], "sent": sent, "received": received, "receivedEstimated": "Rcv" not in hub, "lossPercent": loss, **stats})
    return hops


def mtr_route(target, options):
    address = resolve_ip(target, options)
    cycles = integer(options.get("packets", 20), 5, 50, "MTR 采样数")
    protocol = options.get("protocol", "tcp")
    if protocol not in {"tcp", "icmp"}:
        raise ValueError("路径协议无效")
    port = integer(options.get("port", 443), 1, 65535, "端口")
    # mtr refuses intervals below one second for non-root users even when
    # CAP_NET_RAW is available. Keep its real MTR observations after the
    # worker is deliberately dropped to the unprivileged service account.
    interval = 0.2 if os.geteuid() == 0 else 1.0
    command = ["mtr", *family_args(options), "--json", "--no-dns", "--report-cycles", str(cycles), "--interval", str(interval), "--max-ttl", "32"]
    if protocol == "tcp":
        command += ["--tcp", "--port", str(port)]
    code, output, error = execute([*command, address], max(45, int(cycles * interval) + 15))
    try:
        hops = mtr_hops(json.loads(output))
    except (ValueError, TypeError):
        hops = []
    complete = bool(hops and hops[-1]["address"] == address and hops[-1]["received"] > 0)
    terminal = hops[-1] if hops else {}
    return {"kind": "route", "state": "ok" if code == 0 and hops and complete else "partial" if code == 0 and hops else "failed", "method": "MTR", "target": target, "resolvedIp": address, "protocol": protocol, "family": str(ipaddress.ip_address(address).version), "port": port, "hops": hops, "complete": complete, "stopReason": "destination_reached" if complete else "unconfirmed", "quality": {"address": terminal.get("address", ""), "sent": terminal.get("sent", 0), "lossPercent": terminal.get("lossPercent"), "avgMs": terminal.get("avgMs"), "jitterMs": terminal.get("stdevMs"), "terminalConfirmed": complete}, "rawOutput": output[:16000], "diagnostic": error[:4000], "exitCode": code}


def website(target, options):
    target = host(target)
    port = integer(options.get("port", 443), 1, 65535, "端口")
    resource = options.get("path", "/")
    if not isinstance(resource, str) or not resource.startswith("/") or len(resource) > 500 or re.search(r"[\x00-\x20\x7f\\]", resource):
        raise ValueError("网站路径无效")
    authority = "[" + target + "]" if ":" in target else target
    url = "https://%s:%s%s" % (authority, port, resource)
    template = '{"httpStatus":%{http_code},"dns":%{time_namelookup},"connect":%{time_connect},"tls":%{time_appconnect},"ttfb":%{time_starttransfer},"total":%{time_total},"remoteIp":"%{remote_ip}","localIp":"%{local_ip}","redirects":%{num_redirects},"bytes":%{size_download},"tlsVerify":%{ssl_verify_result}}'
    base = ["curl", *family_args(options), "--noproxy", "*", "--proto", "=https", "--silent", "--show-error", "--connect-timeout", "5", "--max-time", "12", "--output", "/dev/null", "--write-out", template]
    if options.get("pinnedIp"):
        pinned = str(ipaddress.ip_address(options["pinnedIp"]))
        base += ["--resolve", "%s:%s:%s" % (target, port, "[" + pinned + "]" if ":" in pinned else pinned)]
    code, output, diagnostic = execute([*base, "--head", url], 15)
    try:
        data = json.loads(output)
    except (ValueError, TypeError):
        data = {}
    if data.get("httpStatus") == 405:
        code, output, diagnostic = execute([*base, "--range", "0-4095", "--max-filesize", "65536", url], 15)
        try:
            data = json.loads(output)
        except (ValueError, TypeError):
            data = {}
    status = data.get("httpStatus", 0)
    responded = isinstance(status, int) and status > 0
    stage = "response" if responded else "dns" if code == 6 else "tls" if code in {35, 51, 60} else "response" if data.get("tls", 0) > 0 else "tls" if data.get("connect", 0) > 0 else "connect"
    tcp_address = data.get("remoteIp", "")
    if "tcpSamples" in options and not tcp_address and code != 6:
        # A failed curl connect may omit remote_ip. Resolve with the same OS
        # resolver in a bounded child; Python's getaddrinfo has no timeout.
        resolver = "import socket,sys,json; f={'4':socket.AF_INET,'6':socket.AF_INET6}.get(sys.argv[2],socket.AF_UNSPEC); print(json.dumps([r[4][0] for r in socket.getaddrinfo(sys.argv[1],None,f,socket.SOCK_STREAM)][:4]))"
        resolve_code, resolved, _ = execute([sys.executable, "-c", resolver, target, options.get("family", "auto")], 3)
        try:
            candidates = json.loads(resolved) if resolve_code == 0 else []
            tcp_address = candidates[0] if isinstance(candidates, list) and candidates else ""
        except (ValueError, TypeError):
            pass
    return {
        "kind": "website", "target": target, "family": options.get("family", "auto"),
        "state": "ok" if responded and 200 <= status < 400 else "application" if responded else "failed",
        "errorStage": "" if responded else stage, "exitCode": code,
        "httpStatus": status, "resolvedIp": data.get("remoteIp", ""), "localIp": data.get("localIp", ""),
        "timingsMs": {"dns": 1000 * data.get("dns", 0), "connect": 1000 * max(0, data.get("connect", 0) - data.get("dns", 0)), "tls": 1000 * max(0, data.get("tls", 0) - data.get("connect", 0)), "ttfb": 1000 * data.get("ttfb", 0), "total": 1000 * data.get("total", 0)},
        "tlsVerified": data.get("tlsVerify") == 0 and data.get("tls", 0) > 0,
        "path": resource,
        "tcpQuality": tcp_connect_quality(tcp_address, port, options["tcpSamples"]) if "tcpSamples" in options else None,
        "diagnostic": diagnostic,
    }


def parse_traceroute(output):
    hops = []
    for line in output.splitlines():
        match = re.match(r"^\s*(\d{1,2})\s+(\*|[0-9a-fA-F:.]+)(?:\s+([0-9.]+)\s*ms)?", line)
        if match:
            hops.append({"ttl": int(match[1]), "address": "" if match[2] == "*" else match[2], "asn": "", "rttMs": float(match[3]) if match[3] else None})
    return hops


def nexttrace_route(target, options):
    """Keep the independent observation, including metadata with no origin ASN."""
    started = datetime.now(timezone.utc).isoformat()
    beginning = time.monotonic()
    command = ["nexttrace", *family_args(options), "--json", "--no-rdns", "--map", "--max-hops", "32", "--queries", "1" if options.get("metadataOnly") else "3"]
    if options.get("protocol", "tcp") == "tcp":
        command += ["--tcp", "--port", str(options.get("port", 443))]
    destination = options.get("pinnedIp") or target
    code, output, error = execute([*command, destination], 25 if options.get("metadataOnly") else 85)
    queried = datetime.now(timezone.utc).isoformat()
    hops, parse_error, stop_reason = [], "", "unknown"
    try:
        # Some versions prepend progress messages. Accept only an actual trace
        # object, never a JSON error object or unrelated log entry.
        decoder = json.JSONDecoder()
        payload = None
        for match in re.finditer(r"\{", output):
            try:
                candidate, _ = decoder.raw_decode(output[match.start():])
            except ValueError:
                continue
            if isinstance(candidate, dict) and isinstance(candidate.get("Hops"), list):
                payload = candidate
                break
        if payload is None:
            raise ValueError("NextTrace 未返回包含 Hops 的有效 JSON")
        for index, probes in enumerate(payload["Hops"][:32]):
            probes = probes if isinstance(probes, list) else [probes]
            probes = [p for p in probes if isinstance(p, dict)]
            value = next((p for p in probes if p.get("Success")), probes[0] if probes else {})
            address = value.get("Address") or {}
            address = address.get("IP", "") if isinstance(address, dict) else address
            candidates = [p["Geo"] for p in probes if p.get("Address") == value.get("Address") and isinstance(p.get("Geo"), dict)]
            geo = dict(max(candidates, key=lambda g: sum(bool(g.get(k)) for k in ("asnumber", "country", "prov", "city", "owner", "isp", "domain", "whois")), default={}))
            # A TTL can contain ECMP peers. Reuse fields only for this same IP.
            for peer in probes:
                if peer.get("Address") == value.get("Address") and isinstance(peer.get("Geo"), dict):
                    for key, entry in peer["Geo"].items():
                        if not geo.get(key) and entry:
                            geo[key] = entry
            asn = re.sub(r"^AS", "", str(geo.get("asnumber") or "")).strip()
            source = "NextTrace / " + str(geo.get("source") or "GeoIP")[:80]
            location = " · ".join(dict.fromkeys(str(geo.get(k) or "") for k in ("country", "prov", "city", "district") if geo.get(k)))[:160]
            network = " · ".join(dict.fromkeys(str(geo.get(k) or "") for k in ("owner", "isp") if geo.get(k)))[:160]
            available = bool(asn or location or network or geo.get("domain") or geo.get("whois") or geo.get("prefix"))
            status = "available" if available else "lookup-failed" if geo.get("source") in {"timeout", "pending"} else "not-provided"
            hops.append({"ttl": value.get("TTL", index + 1), "address": str(address), "asn": asn,
                         "rttMs": value.get("RTT", 0) / 1e6 if value.get("Success") else None,
                         "network": network, "location": location, "domain": str(geo.get("domain") or "")[:160],
                         "whois": str(geo.get("whois") or "")[:120], "hostname": str(value.get("Hostname") or "")[:160],
                         "prefix": str(geo.get("prefix") or "")[:80], "geoSource": source,
                         "geoQueriedAt": queried, "geoStatus": status,
                         "asnSource": source if asn else "", "asnQueriedAt": queried if asn else "",
                         "asnStatus": "available" if asn else "lookup-failed" if status == "lookup-failed" else "not-provided"})
        stop_reason = (payload.get("StopReason") or {}).get("reason", "unknown")
    except (ValueError, TypeError, KeyError, AttributeError) as failure:
        parse_error = str(failure)[:500]
    return {"method": "nexttrace", "hops": hops, "exitCode": code, "rawOutput": output,
            "stderr": error, "parseError": parse_error, "stopReason": stop_reason,
            "complete": stop_reason == "destination_reached", "target": str(destination),
            "startedAt": started, "completedAt": queried, "durationMs": round((time.monotonic() - beginning) * 1000, 1)}


def route_metadata(result, target, options):
    observation = {"method": "nexttrace", "target": target, "resolvedIp": result.get("resolvedIp", ""),
                   "protocol": options.get("protocol", "tcp"), "port": options.get("port", 443),
                   "matchedIps": [], "hops": [], "conditions": "独立 NextTrace 观测仅按相同 IP 补充元数据；不合并路径、RTT 或未响应率"}
    result["metadataObservation"] = observation
    if not options.get("routeMetadata", True):
        observation.update(state="disabled", diagnostic="此任务未启用 NextTrace 元数据补充")
        return
    if cancelled():
        observation.update(state="cancelled", diagnostic="任务已取消，未继续补充元数据")
        return
    if not shutil.which("nexttrace"):
        observation.update(state="missing", diagnostic="未安装 NextTrace；MTR 统计独立保留")
        return
    try:
        metadata = nexttrace_route(target, {**options, "metadataOnly": True, "pinnedIp": result.get("resolvedIp") or target})
    except (OSError, ValueError) as failure:
        observation.update(state="failed", diagnostic="NextTrace 无法执行：" + str(failure)[:500], completedAt=datetime.now(timezone.utc).isoformat())
        return
    fields = ("asn", "asnSource", "asnQueriedAt", "asnStatus", "network", "location", "prefix", "domain", "whois", "hostname", "geoSource", "geoQueriedAt", "geoStatus")
    matching = {h["address"]: h for h in metadata["hops"] if h.get("address") and (h.get("geoStatus") == "available" or h.get("hostname"))}
    for hop in result["hops"]:
        peer = matching.get(hop["address"])
        if not peer:
            continue
        for key in fields:
            if peer.get(key) and not (key.startswith("asn") and not peer.get("asn")):
                hop[key] = peer[key]
        observation["matchedIps"].append(hop["address"])
    observation.update({k: metadata[k] for k in ("exitCode", "parseError", "stopReason", "complete", "startedAt", "completedAt", "durationMs")})
    observation["queriedAt"] = metadata["completedAt"]
    observation["state"] = "failed" if metadata["exitCode"] or metadata["parseError"] else "ok" if matching else "empty"
    observation["diagnostic"] = metadata["parseError"] or ("NextTrace 执行失败" if metadata["exitCode"] else "未取得可关联的元数据" if not observation["matchedIps"] else "")
    observation["hops"] = metadata["hops"]
    observation["stdout"] = metadata["rawOutput"][:6000]
    observation["stderr"] = metadata["stderr"][:2000]
    observation["stdoutTruncated"] = len(metadata["rawOutput"]) > 6000
    observation["stderrTruncated"] = len(metadata["stderr"]) > 2000
    # Remain compatible with the existing 48k result contract on older panels.
    # Drop raw excerpts before sacrificing structured per-hop evidence.
    def result_size():
        # JavaScript validates UTF-16 code units, including supplementary text.
        return len(json.dumps(result, ensure_ascii=False, separators=(",", ":")).encode("utf-16-le")) // 2
    for owner, key in ((observation, "stdout"), (result, "rawOutput"), (observation, "stderr")):
        excess = result_size() - 46000
        if excess > 0 and owner.get(key):
            owner[key] = owner[key][:max(0, len(owner[key]) - excess - 1000)]
            owner[key + "Truncated"] = True
    for limit in (80, 32, 16):
        if result_size() <= 46000:
            break
        observation["metadataTruncated"] = True
        for hop in [*result["hops"], *observation["hops"]]:
            for key in ("network", "location", "domain", "whois", "hostname", "prefix"):
                if hop.get(key):
                    hop[key] = hop[key][:limit]


def route(target, options):
    target = host(target)
    if options.get("fullMtr") and shutil.which("mtr"):
        result = mtr_route(target, options)
        if result["hops"]:
            route_metadata(result, target, options)
            return result
    protocol = options.get("protocol", "tcp")
    if protocol not in {"tcp", "icmp"}:
        raise ValueError("路径协议无效")
    port = integer(options.get("port", 443), 1, 65535, "端口")
    hops, output, diagnostic, code = [], "", "", 127
    stop_reason, method = "unknown", "nexttrace"
    if shutil.which("nexttrace"):
        trace = nexttrace_route(target, options)
        code, output, diagnostic = trace["exitCode"], trace["rawOutput"], trace["stderr"]
        hops, stop_reason = trace["hops"], trace["stopReason"]
        if trace["parseError"]:
            diagnostic = (diagnostic + "\n" + trace["parseError"]).strip()
    if (code != 0 or not hops) and not options.get("metadataOnly"):
        first_error = diagnostic or output[:2000]
        method = "traceroute"
        command = ["traceroute", *family_args(options), "-n", "-q", "3", "-m", "32", "-w", "0.5"]
        command += ["-T", "-p", str(port)] if protocol == "tcp" else ["-I"]
        code, output, diagnostic = execute([*command, target], 60)
        diagnostic = ("NextTrace: " + first_error + "\n" + diagnostic)[:4000]
        hops = parse_traceroute(output)
        try:
            resolved = {row[4][0] for row in socket.getaddrinfo(target, None)}
            if hops and hops[-1]["address"] in resolved:
                stop_reason = "destination_reached"
        except OSError:
            pass
    quality = None
    if options.get("quality", True) and shutil.which("mtr"):
        interval = 0.2 if os.geteuid() == 0 else 1.0
        command = ["mtr", *family_args(options), "--json", "--no-dns", "--report-cycles", "20", "--interval", str(interval)]
        if protocol == "tcp":
            command += ["--tcp", "--port", str(port)]
        mtr_code, mtr_output, mtr_error = execute([*command, target], max(25, int(20 * interval) + 15))
        try:
            hubs = json.loads(mtr_output).get("report", {}).get("hubs", [])
            if hubs:
                last = hubs[-1]
                quality = {"address": last.get("host", ""), "sent": last.get("Snt", 0), "lossPercent": last.get("Loss%", 0), "avgMs": last.get("Avg", 0), "jitterMs": last.get("StDev", 0), "terminalConfirmed": bool(hops and last.get("host") == hops[-1]["address"] and stop_reason == "destination_reached")}
        except (ValueError, TypeError):
            diagnostic += "\nMTR: " + mtr_error
    return {"kind": "route", "target": target, "family": options.get("family", "auto"), "protocol": protocol, "port": port, "state": "ok" if code == 0 and hops else "failed", "exitCode": code, "method": method, "hops": hops, "stopReason": stop_reason, "complete": stop_reason == "destination_reached", "quality": quality, "diagnostic": (diagnostic + "\n" + output)[:8000]}


def auth_scheme():
    executable = shutil.which("iperf3")
    if not executable:
        return "unavailable"
    try:
        metadata = os.stat(executable)
    except OSError:
        return "unavailable"
    # Heartbeats run every 30s. Probe once per binary identity; package upgrades
    # and path changes invalidate the result without a permanent stale cache.
    identity = (executable, metadata.st_dev, metadata.st_ino, metadata.st_size, metadata.st_mtime_ns)
    global _auth_scheme_cache
    with _auth_scheme_lock:
        if _auth_scheme_cache is not None and _auth_scheme_cache[0] == identity:
            return _auth_scheme_cache[1]
        code, output, error = execute([executable, "--help"], 5)
        if code in {124, 130}:
            return "unavailable"  # Do not cache an interrupted / timed-out probe.
        scheme = "unavailable" if "--rsa-private-key-path" not in output + error else "oaep" if "--use-pkcs1-padding" in output + error else "pkcs1"
        _auth_scheme_cache = (identity, scheme)
        return scheme


def receiver_intervals(payload, reverse):
    """Client is receiver in reverse mode; server is receiver in forward mode."""
    receiver = payload if reverse else payload.get("server_output_json")
    if isinstance(receiver, str):
        try:
            receiver = json.loads(receiver)
        except ValueError:
            receiver = None
    if not isinstance(receiver, dict):
        return [], "unavailable"
    intervals, origin = [], None
    for interval in receiver.get("intervals", [])[:80]:
        summary = interval.get("sum", {})
        if summary.get("omitted") or summary.get("sender") is True:
            continue
        start, end, duration, size = (summary.get(key) for key in ["start", "end", "seconds", "bytes"])
        if not all(isinstance(v, (int, float)) and not isinstance(v, bool) and v >= 0 for v in [start, end, duration, size]) or duration <= 0:
            continue
        if origin is None:
            origin = start
        intervals.append({"start": start - origin, "end": end - origin, "seconds": duration, "bytes": size, "bitsPerSecond": size * 8 / duration, "completeSecond": 0.95 <= duration <= 1.05})
    return intervals, "client-receiver" if reverse else "server-receiver"


def sender_tcp_metrics(payload, reverse):
    sender = payload.get("server_output_json") if reverse else payload
    if isinstance(sender, str):
        try:
            sender = json.loads(sender)
        except ValueError:
            sender = None
    sender = sender if isinstance(sender, dict) else {}
    # A receiver client's sum_sent may carry the server's sender counters even
    # when full server output is unavailable. RTT is never taken from a ping.
    sent = sender.get("end", {}).get("sum_sent") or payload.get("end", {}).get("sum_sent") or {}
    retransmits = sent.get("retransmits")
    rtts = [row.get("sender", {}).get("mean_rtt") for row in sender.get("end", {}).get("streams", [])]
    rtts = [x / 1000 for x in rtts if isinstance(x, (int, float)) and not isinstance(x, bool) and x > 0]
    return {"retransmits": retransmits if isinstance(retransmits, int) and retransmits >= 0 else None, "tcpRttMs": statistics.mean(rtts) if rtts else None, "tcpRttMethod": "iperf3 sender TCP_INFO mean_rtt (µs→ms)" if rtts else "unavailable", "tcpSampleSide": "server-sender" if reverse else "client-sender"}


def benchmark(target, options, credentials=None):
    target = host(target)
    port = integer(options.get("port", 5201), 1, 65535, "端口")
    seconds = integer(options.get("seconds", 10), 5, 20, "测速时长")
    streams = options.get("streams", [1, 4])
    if not isinstance(streams, list) or not streams or len(streams) > 2 or any(isinstance(x, bool) or x not in {1, 4, 8} for x in streams):
        raise ValueError("测速连接数无效")
    env = os.environ.copy()
    runs = []
    structured = options.get("reportVersion") == 3
    warmup = integer(options.get("warmupSeconds", 0), 0, 2, "测速预热时长") if structured else 0
    pinned = resolve_ip(target, options) if structured else target
    tool_version = ""
    if structured:
        _, version, _ = execute(["iperf3", "--version"], 5)
        tool_version = version.splitlines()[0][:120] if version else "unknown"
    with tempfile.TemporaryDirectory(prefix="aster-speed-") as directory:
        key = Path(directory) / "public.pem"
        if credentials:
            public = credentials.get("publicKey", "")
            if not isinstance(public, str) or not public.startswith("-----BEGIN PUBLIC KEY-----") or len(public) > 4096:
                raise ValueError("测速公钥无效")
            key.write_text(public)
            os.chmod(key, 0o600)
            if not isinstance(credentials.get("password"), str) or not re.fullmatch(r"[0-9a-f]{64}", credentials["password"]):
                raise ValueError("测速会话密码无效")
            env["IPERF3_PASSWORD"] = credentials["password"]
        for count in dict.fromkeys(streams):
            for reverse in [False, True]:
                if cancelled():
                    break
                command = ["iperf3", *family_args(options), "-c", pinned, "-p", str(port), "-t", str(seconds), "-P", str(count), "-J", "--connect-timeout", "5000"]
                if structured:
                    command += ["--get-server-output", "-i", "1"]
                    if warmup:
                        command += ["-O", str(warmup)]
                if reverse:
                    command += ["-R"]
                if credentials:
                    command += ["--username", "aster", "--rsa-public-key-path", str(key)]
                    if credentials.get("scheme") == "pkcs1" and auth_scheme() == "oaep":
                        command += ["--use-pkcs1-padding"]
                code, output, error = execute(command, seconds + warmup + 15, env)
                try:
                    payload = json.loads(output)
                except ValueError:
                    payload = {"error": error or output[:500] or "iperf3 未返回数据"}
                received = payload.get("end", {}).get("sum_received", {})
                sent = payload.get("end", {}).get("sum_sent", {})
                valid = code == 0 and not payload.get("error") and isinstance(received.get("bits_per_second"), (int, float)) and math.isfinite(received["bits_per_second"]) and received["bits_per_second"] >= 0
                if structured:
                    values = [received.get("bytes"), received.get("seconds")]
                    valid = valid and all(isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) and v >= 0 for v in values) and received.get("seconds", 0) > 0
                    actual_rate = received["bytes"] * 8 / received["seconds"] if valid else None
                else:
                    actual_rate = received.get("bits_per_second") if valid else None
                connected = payload.get("start", {}).get("connected") or [{}]
                intervals, interval_source = receiver_intervals(payload, reverse) if structured else ([{"seconds": x.get("sum", {}).get("end", 0), "bitsPerSecond": x.get("sum", {}).get("bits_per_second", 0)} for x in payload.get("intervals", [])[:25]], "legacy-client-output")
                tcp = sender_tcp_metrics(payload, reverse) if structured and valid else {"retransmits": sent.get("retransmits") if valid else None}
                omitted = sum(x.get("sum", {}).get("bytes", 0) for x in payload.get("intervals", []) if x.get("sum", {}).get("omitted"))
                direction = "upload" if (reverse and options.get("vpsRole", "server") == "server") or (not reverse and options.get("vpsRole", "server") == "client") else "download"
                runs.append({"direction": "target-to-source" if reverse else "source-to-target", "vpsDirection": direction, "streams": count, "state": "ok" if valid else "failed", "bitsPerSecond": actual_rate, "bytes": received.get("bytes") if valid else None, "seconds": received.get("seconds") if valid else None, **tcp, "remoteIp": connected[0].get("remote_host", ""), "intervals": intervals, "intervalSource": interval_source, "receiverIntervalsAvailable": bool(intervals), "maxBitsPerSecond": max((x["bitsPerSecond"] for x in intervals if x.get("completeSecond")), default=None), "warmupBytesObserved": omitted, "trafficBytesObserved": (received.get("bytes", 0) if valid else 0) + omitted, "congestionControl": payload.get("start", {}).get("test_start", {}).get("congestion") or payload.get("start", {}).get("sockopts", {}).get("tcp_congestion", "unknown"), "cpuLoad": payload.get("end", {}).get("cpu_utilization_percent", {}), "diagnostic": str(payload.get("error") or error)[:1000]})
    return {"kind": "speed", "target": target, "resolvedIp": pinned, "port": port, "family": options.get("family", "auto"), "protocol": "TCP", "method": "iperf3", "toolVersion": tool_version, "rateLimited": False, "warmupSeconds": warmup, "state": "ok" if runs and all(x["state"] == "ok" for x in runs) else "partial" if any(x["state"] == "ok" for x in runs) else "failed", "runs": runs}


def tcp_info(connection):
    """Read only the data socket. Unsupported layouts return unavailable."""
    try:
        import struct
        raw = connection.getsockopt(socket.IPPROTO_TCP, socket.TCP_INFO, 232)
        if len(raw) < 104 or not sys.platform.startswith("linux"):
            return {"tcpRttMs": None, "retransmits": None}
        return {"tcpRttMs": struct.unpack_from("=I", raw, 68)[0] / 1000,
                "retransmits": struct.unpack_from("=I", raw, 100)[0],
                "bytesAcked": struct.unpack_from("=Q", raw, 120)[0] if len(raw) >= 128 else None}
    except (OSError, AttributeError):
        return {"tcpRttMs": None, "retransmits": None}


def http_speed(target, options, credentials=None):
    """One pinned HTTP data connection per direction; no rate limiting."""
    import http.client
    import ssl
    target = host(target)
    endpoint = options.get("endpoint") or {}
    if credentials and credentials.get("token") and endpoint.get("https", True) is False:
        raise ValueError("带密钥的测速端点必须使用 HTTPS")
    seconds = integer(options.get("seconds", 10), 5, 20, "测速时长")
    warmup = integer(options.get("warmupSeconds", 2), 0, 2, "预热")
    if options.get("streams", [1]) != [1]:
        raise ValueError("HTTP 测速仅支持单连接；多连接请选择 iperf3")
    port = integer(options.get("port", 443), 1, 65535, "端口")
    pinned = resolve_ip(target, options)
    if not ipaddress.ip_address(pinned).is_global or ipaddress.ip_address(pinned).is_multicast:
        raise ValueError("HTTP 测速端点必须是公网地址")
    paths = [("download", endpoint.get("path", "/")), ("upload", endpoint.get("uploadPath", ""))]
    load_before = list(os.getloadavg()) if hasattr(os, "getloadavg") else []
    runs = []
    for direction, path in paths:
        if not path:
            runs.append({"direction": "target-to-source" if direction == "download" else "source-to-target", "vpsDirection": direction, "streams": 1, "state": "missing", "diagnostic": "端点未提供获授权的上传接收接口", "intervals": []})
            continue
        if not isinstance(path, str) or not path.startswith("/") or any(c in path for c in "\r\n") or len(path) > 500:
            raise ValueError("HTTP 测速路径无效")
        connection, data_socket = None, None
        intervals, rtts, size, omitted, bucket, started, last = [], [], 0, 0, 0, 0, 0
        try:
            # Retain the underlying socket even if http.client detaches it at EOF.
            data_socket = socket.create_connection((pinned, port), timeout=5)
            if endpoint.get("https", True):
                data_socket = ssl.create_default_context().wrap_socket(data_socket, server_hostname=target)
            data_socket.settimeout(1)
            connection = http.client.HTTPConnection(target, port)
            connection.sock = data_socket
            headers = {"Host": target if port in {80, 443} else f"{target}:{port}", "Accept-Encoding": "identity", "User-Agent": "Aster-Network-Observatory/2", "Connection": "close"}
            if credentials and credentials.get("token"):
                headers["Authorization"] = "Bearer " + credentials["token"]
            started = time.monotonic()
            last = started + warmup
            deadline = last + seconds
            early = False
            if direction == "download":
                connection.request("GET", path, headers=headers)
                response = connection.getresponse()
                if response.status not in {200, 206} or response.getheader("Content-Encoding", "identity") != "identity":
                    raise ValueError(f"下载接口返回 HTTP {response.status} 或压缩响应；未跟随跳转")
                started = time.monotonic()
                last, deadline = started + warmup, started + warmup + seconds
                while time.monotonic() < deadline and not cancelled():
                    try:
                        block = response.read1(65536)
                    except socket.timeout:
                        break  # Socket readers cannot safely resume after timeout.
                    now = time.monotonic()
                    if not block:
                        early = now < deadline - 0.1
                        break
                    if now < started + warmup:
                        omitted += len(block)
                    else:
                        size += len(block)
                        bucket += len(block)
                        if now - last >= 1:
                            duration = now - last
                            intervals.append({"start": last - started - warmup, "end": now - started - warmup, "seconds": duration, "bytes": bucket, "bitsPerSecond": bucket * 8 / duration, "completeSecond": 0.95 <= duration <= 1.05})
                            last, bucket = now, 0
                            metrics = tcp_info(data_socket)
                            if metrics["tcpRttMs"] is not None:
                                rtts.append(metrics["tcpRttMs"])
                early = early or time.monotonic() < deadline - 0.1
                elapsed = max(0, time.monotonic() - started - warmup)
                if bucket and elapsed > last - started - warmup:
                    duration = elapsed - (last - started - warmup)
                    intervals.append({"start": last - started - warmup, "end": elapsed, "seconds": duration, "bytes": bucket, "bitsPerSecond": bucket * 8 / duration, "completeSecond": 0.95 <= duration <= 1.05})
                receiver = {"bytes": size, "seconds": elapsed, "intervals": intervals}
            else:
                # Companion receiver contract: chunked POST, explicit warmup,
                # receiver byte/time acknowledgement. Sent bytes are never speed.
                headers.update({"Transfer-Encoding": "chunked", "Content-Type": "application/octet-stream", "X-Aster-Warmup": str(warmup)})
                connection.putrequest("POST", path, skip_host=True)
                for name, value in headers.items():
                    connection.putheader(name, value)
                connection.endheaders()
                started = time.monotonic()
                deadline = started + warmup + seconds
                block = b"\0" * 65536
                framed_block = b"10000\r\n" + block + b"\r\n"
                last_tcp_sample = started
                while time.monotonic() < deadline and not cancelled():
                    connection.send(framed_block)
                    omitted += len(block)
                    now = time.monotonic()
                    if now - last_tcp_sample >= 0.25:
                        metrics = tcp_info(data_socket)
                        if metrics["tcpRttMs"] is not None:
                            rtts.append(metrics["tcpRttMs"])
                        last_tcp_sample = now
                connection.send(b"0\r\n\r\n")
                data_socket.settimeout(5)
                response = connection.getresponse()
                if response.status != 200:
                    raise ValueError(f"上传接收器返回 HTTP {response.status}")
                receiver = json.loads(response.read(32769))
                if not isinstance(receiver, dict) or receiver.get("schema") != "aster-http-receiver-v1":
                    raise ValueError("接收器未提供可核实的接收端报告")
                size, elapsed = receiver.get("bytes"), receiver.get("seconds")
                if not isinstance(size, int) or size < 0 or not isinstance(elapsed, (int, float)) or not math.isfinite(elapsed) or not 0 < elapsed <= seconds + 10:
                    raise ValueError("上传接收端字节/时间无效")
                intervals = receiver.get("intervals", [])[:80]
                for row in intervals:
                    if not all(isinstance(row.get(k), (int, float)) and math.isfinite(row[k]) and row[k] >= 0 for k in ["start", "end", "seconds", "bytes"]) or row["seconds"] <= 0:
                        raise ValueError("上传接收端区间无效")
                    row["bitsPerSecond"] = row["bytes"] * 8 / row["seconds"]
                    row["completeSecond"] = 0.95 <= row["seconds"] <= 1.05
                omitted = receiver.get("warmupBytes", 0)
                if not isinstance(omitted, int) or omitted < 0:
                    raise ValueError("上传接收端预热字节无效")
                if sum(r["bytes"] for r in intervals) > size:
                    raise ValueError("上传接收端区间字节超出总量")
            metrics = tcp_info(data_socket)
            try:
                congestion_control = data_socket.getsockopt(socket.IPPROTO_TCP, socket.TCP_CONGESTION, 64).rstrip(b"\0").decode("ascii")
            except (OSError, AttributeError, UnicodeError):
                congestion_control = "unavailable"
            rate = size * 8 / elapsed if elapsed > 0 and size > 0 else None
            runs.append({"direction": "target-to-source" if direction == "download" else "source-to-target", "vpsDirection": direction, "streams": 1, "state": ("partial" if early or cancelled() else "ok") if rate is not None else "failed", "bitsPerSecond": rate, "bytes": size, "seconds": elapsed, "intervals": intervals, "intervalSource": "vps-receiver" if direction == "download" else "http-remote-receiver", "maxBitsPerSecond": max((r["bitsPerSecond"] for r in intervals if r.get("completeSecond")), default=None), "tcpRttMs": statistics.mean(rtts) if rtts else metrics["tcpRttMs"], "retransmits": metrics["retransmits"] if direction == "upload" else receiver.get("retransmits"), "tcpRttMethod": "data socket TCP_INFO tcpi_rtt", "tcpSampleSide": "VPS data socket", "congestionControl": congestion_control, "congestionControlSampleSide": "VPS data socket; download sender configuration unavailable", "warmupBytesObserved": omitted, "trafficBytesObserved": size + omitted, "diagnostic": "文件提前结束或测量中断；有效时间少于计划时间" if early or cancelled() else ""})
        except (OSError, ValueError, http.client.HTTPException) as error:
            runs.append({"direction": "target-to-source" if direction == "download" else "source-to-target", "vpsDirection": direction, "streams": 1, "state": "failed", "intervals": [], "diagnostic": str(error)[:500]})
        finally:
            if connection:
                connection.close()
            if data_socket:
                data_socket.close()
    return {"kind": "speed", "method": "HTTP/1.1 single connection", "protocol": "TCP", "target": target, "resolvedIp": pinned, "port": port, "family": options.get("family"), "warmupSeconds": warmup, "rateLimited": False, "toolVersion": "Python " + sys.version.split()[0], "cpuLoad": {"before": load_before, "after": list(os.getloadavg()) if hasattr(os, "getloadavg") else []}, "runs": runs, "state": "ok" if all(r["state"] == "ok" for r in runs) else "partial" if any(r["state"] in {"ok", "partial"} for r in runs) else "failed"}


class Listener:
    """Authenticated, short-lived iperf listener; caller owns its lifetime."""
    def __init__(self, port, password, peer_scheme="oaep", lifetime=240):
        self._lock = threading.Lock()
        self._closed = False
        self.timer = None
        self.port = integer(port, 20000, 40000, "临时测速端口")
        if not isinstance(password, str) or not re.fullmatch(r"[0-9a-f]{64}", password):
            raise ValueError("测速会话凭证无效")
        scheme = auth_scheme()
        if scheme == "unavailable" or not shutil.which("openssl"):
            raise ValueError("测速端需要带认证支持的 iperf3 和 openssl")
        self.scheme = "pkcs1" if "pkcs1" in {scheme, peer_scheme} else "oaep"
        self.temp = tempfile.TemporaryDirectory(prefix="aster-listener-")
        folder = Path(self.temp.name)
        private, public, users = folder / "private.pem", folder / "public.pem", folder / "users.csv"
        code, _, error = execute(["openssl", "genrsa", "-out", str(private), "2048"], 15)
        if code:
            self.temp.cleanup()
            raise ValueError(error)
        code, _, error = execute(["openssl", "rsa", "-in", str(private), "-pubout", "-out", str(public)], 5)
        if code:
            self.temp.cleanup()
            raise ValueError(error)
        users.write_text("aster," + hashlib.sha256(("{aster}" + password).encode()).hexdigest() + "\n")
        for file in [private, public, users]:
            os.chmod(file, 0o600)
        self.public_key = public.read_text()
        self.log = open(folder / "server.log", "w+")
        command = ["iperf3", "-s", "-J", "-p", str(port), "--rsa-private-key-path", str(private), "--authorized-users-path", str(users)]
        if scheme == "oaep" and self.scheme == "pkcs1":
            command += ["--use-pkcs1-padding"]
        try:
            self.process = subprocess.Popen(command, stdout=self.log, stderr=subprocess.STDOUT)
        except OSError:
            self.log.close()
            self.temp.cleanup()
            raise
        self.expires = time.monotonic() + lifetime
        time.sleep(0.3)
        if self.process.poll() is not None:
            self.log.seek(0)
            error = self.log.read(1000)
            self.close()
            raise ValueError("测速监听未启动：" + error)

        self.timer = threading.Timer(lifetime, self.close)
        self.timer.daemon = True
        self.timer.start()

    def close(self):
        with self._lock:
            if self._closed:
                return
            self._closed = True
        if self.timer:
            self.timer.cancel()
        if self.process.poll() is None:
            self.process.terminate()
            try:
                self.process.wait(3)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.wait()
        self.log.close()
        self.temp.cleanup()


HOME_DIAGNOSTIC_OPERATIONS = ("ip-quality", "media-unlock")
DIRECT_SERVICES = {"Claude": "https://claude.ai/",
                   "MetaAI": "https://www.meta.ai/"}
CLAUDE_HOSTS = ("claude.ai", "www.anthropic.com", "anthropic.com", "claude.com", "www.claude.com")
CLAUDE_RESTRICTED = ("/app-unavailable-in-region", "/unavailable")
ANSI = re.compile(r"(?:\x1b|\\033|\\?x1[bB])\[[0-?]*[ -/]*[@-~]")
MAX_SCRIPT = 524288


def missing_diagnostic_tools():
    return [tool for tool in ("bash", "curl", "jq", "python3", "dig") if not shutil.which(tool)]


def home_diagnostics_supported():
    return not missing_diagnostic_tools()


def object_or_empty(value):
    return value if isinstance(value, dict) else {}


def geo_message(name, text):
    service = "Claude" if name == "Claude" else "Meta AI"
    return re.search(service + r" (?:is not|isn't|isn’t|is currently not|is unavailable|is not yet)"
                     r"(?: available)?(?: yet)? (?:here\b|in (?:your|this) (?:country|region|location)\b)", text, re.I)


# Only these names may resolve in Chromium. Pin each to one public IP of
# the requested family, including static dependencies. No general proxy.
BROWSER_HOSTS = {
    "Claude": (*CLAUDE_HOSTS, "cdn.claude.ai", "static.claude.ai", "challenges.cloudflare.com"),
    "MetaAI": ("www.meta.ai", "meta.ai", "static.xx.fbcdn.net", "static.xx.fbcdn.com",
               "static.meta.ai", "graph.meta.ai", "static.cdninstagram.com"),
}
_browser_lock = threading.Lock()


def browser_path():
    for path in ("/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome-stable",
                 "/usr/bin/google-chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"):
        if os.path.isfile(path) and os.access(path, os.X_OK):
            return path
    return None


def browser_pins(name, family, env):
    def resolve(domain):
        try:
            code, output, _ = execute(["dig", "+tries=1", "+time=2", "+short", domain,
                                       "AAAA" if family == "6" else "A"], timeout=3, env=env, input_text="")
            if not code:
                for line in output.splitlines():
                    try:
                        ip = ipaddress.ip_address(line.strip())
                    except ValueError:
                        continue
                    if str(ip.version) == family and ip.is_global and not ip.is_multicast and not getattr(ip, "ipv4_mapped", None):
                        return "[" + str(ip) + "]" if family == "6" else str(ip)
        except OSError:
            pass
        return None

    hosts = BROWSER_HOSTS[name]
    with ThreadPoolExecutor(max_workers=4) as pool:
        return {domain: ip for domain, ip in zip(hosts, pool.map(resolve, hosts)) if ip}


# Re-map stdin/stdout to Chromium's CDP pipes in a fresh interpreter. No
# listening debug port and no preexec_fn in the multi-threaded runner.
_BROWSER_EXEC = """
import os, sys
if sys.platform.startswith('linux'):
    import ctypes
    if ctypes.CDLL(None).prctl(47, 4, 0, 0, 0) != 0:  # PR_CAP_AMBIENT_CLEAR_ALL
        sys.exit(1)
os.dup2(0, 3)
os.dup2(1, 4)
os.dup2(2, 0)
os.dup2(2, 1)
os.execv(sys.argv[1], sys.argv[1:])
"""
_VISIBLE_PAGE = """(() => {
  const visible = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible';
  const inputs = document.querySelectorAll('textarea:not(:disabled):not([readonly]),[contenteditable=true]');
  return {origin: location.origin, path: location.pathname, text: document.body?.innerText.slice(0, 6000) || '',
    title: document.title.slice(0, 200), editable: [...inputs].some(visible)};
})()"""


def rendered_signal(name, page):
    if not isinstance(page, dict) or page.get("origin") not in {"https://" + host for host in (
            CLAUDE_HOSTS if name == "Claude" else ("www.meta.ai", "meta.ai"))}:
        return "unknown"
    text = " ".join(str(page.get("text", "")).split())
    title = str(page.get("title", ""))
    if geo_message(name, text) or (name == "Claude" and str(page.get("path", "")).rstrip("/") in CLAUDE_RESTRICTED):
        return "restricted"
    if re.search(r"too many requests|rate limit exceeded", text, re.I):
        return "rate-limited"
    if re.search(r"just a moment|verify (?:that )?you are human|security verification|checking your browser|captcha",
                 title + " " + text, re.I):
        return "challenge"
    if re.search(r"\b" + ("Claude" if name == "Claude" else "Meta AI") + r"\b", title + " " + text, re.I):
        if page.get("editable") and re.search(r"ask (?:meta ai|anything)|how can I help|message Claude|start a chat|new chat", text, re.I):
            return "composer"
        if re.search(r"sign in|log in|continue with (?:email|google|apple|facebook|instagram)", text, re.I):
            return "login"
    return "unknown"


def inspect_browser(process, name, deadline):
    buffer = bytearray()
    serial = 0
    session = None

    def call(method, **params):
        nonlocal serial
        serial += 1
        msg = {"id": serial, "method": method, "params": params}
        if session:
            msg["sessionId"] = session
        process.stdin.write(json.dumps(msg).encode() + b"\0")
        process.stdin.flush()
        while not cancelled() and time.monotonic() < deadline:
            index = buffer.find(0)
            if index < 0:
                if len(buffer) > 1024 * 1024:
                    raise ValueError("CDP message too large")
                if not select.select([process.stdout], [], [], 0.25)[0]:
                    continue
                chunk = os.read(process.stdout.fileno(), 65536)
                if not chunk:
                    raise OSError("browser exited")
                buffer.extend(chunk)
                continue
            reply = json.loads(buffer[:index])
            del buffer[:index + 1]
            if reply.get("id") == serial:
                if "error" in reply:
                    raise ValueError("CDP command failed")
                return reply["result"]
        raise TimeoutError()

    target = call("Target.createTarget", url="about:blank")["targetId"]
    session = call("Target.attachToTarget", targetId=target, flatten=True)["sessionId"]
    if call("Page.navigate", url=DIRECT_SERVICES[name]).get("errorText"):
        return "error"
    last = "unknown"
    # Allow a dynamic shell or an interstitial to settle. Never interact
    # with a challenge, submit a prompt or enter account information.
    while not cancelled() and time.monotonic() + 1 < deadline:
        time.sleep(1)
        result = call("Runtime.evaluate", expression=_VISIBLE_PAGE, returnByValue=True)
        current = rendered_signal(name, result["result"].get("value"))
        if current in ("restricted", "rate-limited") or (current == last and current in ("login", "composer")):
            return current
        last = current
    return last


def browser_check(name, family, env):
    binary = browser_path()
    if not binary:
        return "missing"
    if os.geteuid() == 0:
        return "error"
    # A single browser per runner, even when dual-stack tasks overlap.
    deadline = time.monotonic() + 42
    while not _browser_lock.acquire(timeout=0.25):
        if cancelled() or time.monotonic() >= deadline:
            return "timeout"
    try:
        if cancelled():
            return "timeout"
        if sys.platform.startswith("linux"):
            available = re.search(r"MemAvailable:\s+(\d+)", Path("/proc/meminfo").read_text())
            if available and int(available.group(1)) < 384 * 1024:
                return "low-memory"
        pins = browser_pins(name, family, env)
        if urlsplit(DIRECT_SERVICES[name]).hostname not in pins:
            return "no-family"
        rules = ["MAP " + host + " " + ip for host, ip in pins.items()] + ["MAP * ~NOTFOUND"]
        with tempfile.TemporaryDirectory(dir=env["TMPDIR"], prefix="browser-") as directory:
            args = [sys.executable, "-I", "-c", _BROWSER_EXEC, binary, "--headless", "--remote-debugging-pipe",
                    "--user-data-dir=" + directory + "/profile", "--no-first-run", "--disable-background-networking",
                    "--disable-extensions", "--disable-sync", "--disable-gpu", "--disable-dev-shm-usage",
                    "--disable-quic", "--js-flags=--jitless", "--lang=en-US",
                    "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
                    "--host-resolver-rules=" + ",".join(rules), "--proxy-server=http://blocked.invalid:443",
                    "--proxy-bypass-list=<-loopback>;" + ";".join(pins), "about:blank"]
            with subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                  start_new_session=True, cwd=directory,
                                  env={**env, "HOME": directory, "TMPDIR": directory}) as process:
                try:
                    return inspect_browser(process, name, time.monotonic() + 17)
                finally:
                    try:
                        os.killpg(process.pid, signal.SIGTERM)
                        process.wait(timeout=2)
                    except subprocess.TimeoutExpired:
                        os.killpg(process.pid, signal.SIGKILL)
                    except ProcessLookupError:
                        pass
    except TimeoutError:
        return "timeout"
    except (OSError, ValueError, KeyError, TypeError, RecursionError, subprocess.SubprocessError):
        return "error"
    finally:
        _browser_lock.release()


def download(spec, destination, env):
    url, digest = spec
    status, _, _ = execute(["curl", "-q", "-fsS", "--proto", "=https", "--max-time", "15",
                            "--max-filesize", str(MAX_SCRIPT), "-o", str(destination), url], timeout=17, env=env)
    if status or not destination.is_file() or destination.stat().st_size > MAX_SCRIPT:
        return False
    return hashlib.sha256(destination.read_bytes()).hexdigest() == digest


# Stance-git/ip-quality, v2026.12.23. Use the upstream script unchanged and
# verify the exact bytes before executing it as the unprivileged worker.
STANCE_SCRIPT = ("https://raw.githubusercontent.com/Stance-git/ip-quality/5be043a7579f01e5c90f9bf76a32656dc08c1a6f/ip.sh",
                 "ff931f575c23838ffe63e2f4c0cc0e3c7c75df76daf84f967c7c22c7f7e7c2aa")
STANCE_VERSION = "v2026.12.23"
GLOBAL_SERVICES = ("TikTok", "DisneyPlus", "Netflix", "YouTube", "AmazonPrimeVideo", "Spotify", "Reddit")
AI_SERVICES = ("ChatGPT", "Claude", "Gemini", "Grok", "MetaAI")
STANCE_STATES = ("yes", "no", "bad", "cn", "noprem", "org", "web", "app", "idc", "limited", "captcha", "pending", "noipv6")
PROVIDER_TYPES = {"家宽", "手机", "家宽代理", "代理", "机房", "CDN", "蜘蛛", "商业", "教育", "政府", "银行", "组织", "其他"}
SCORES = {"IPPure": "ippureFraudScore", "Scamalytics": "scamalyticsScore",
          "IPForAI": "ipforaiRiskScore", "IPQuery": "ipqueryRiskScore"}
MAIL_SERVICES = ("Gmail", "Outlook", "Yahoo", "Apple", "Proton", "Fastmail", "GMX", "MailRU", "QQ", "163")
_merged_checks = {}


def stance_text(value, limit=120):
    if not isinstance(value, str):
        return ""
    text = " ".join(ANSI.sub("", value).split())
    # Never relay unmasked addresses, links or arbitrary response bodies.
    # Canonicalize the script's redacted IPv6 network notation before
    # rejecting any remaining addresses (including IPv6 literals).
    text = re.sub(r"\b([a-fA-F0-9]{1,4}:[a-fA-F0-9]{1,4})(?::\*)?::/(?=\d+\b)", r"\1:*/", text)
    if re.search(r"://|\b(?:\d{1,3}\.){3}\d{1,3}\b|(?:[0-9a-fA-F]{0,4}:){3}|::|[<>]", text):
        return ""
    return text[:limit] if not re.search(r"[\x00-\x1f]", text) else ""


def stance_region(value):
    return value.upper() if isinstance(value, str) and re.fullmatch("[a-zA-Z]{2}", value) else ""


def stance_services(payload, names):
    services = {}
    for name in names:
        row = object_or_empty(payload.get(name))
        status = row.get("status")
        service = {"status": status if status in STANCE_STATES else "unknown"}
        region = stance_region(row.get("region"))
        if region:
            service["region"] = region
        if row.get("method") in ("native", "dns"):
            service["method"] = row["method"]
        detail = stance_text(row.get("detail"))
        if detail:
            service["detail"] = detail
        services[name] = service
    return services


def stance_media(report):
    unlock = object_or_empty(report.get("unlock"))
    suite = unlock.get("regionalSuite")
    extra = object_or_empty(unlock.get("regional"))
    data = {"version": STANCE_VERSION,
            "global": stance_services(object_or_empty(unlock.get("global")), GLOBAL_SERVICES),
            "ai": stance_services(object_or_empty(unlock.get("ai")), AI_SERVICES)}
    if suite in ("US", "GB", "HK", "TW", "JP", "CN", "SG", "KR", "AU", "EU_DE", "EU_FR", "EU_GEN", "GEN"):
        names = [name for name in extra if name not in ("constructor", "prototype", "toString") and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9. +/-]{0,23}", name)][:12]
        data.update(regionalSuite=suite, regional=stance_services(extra, names))
    return data


def stance_tables(text):
    # The JSON export omits sections 2 and 4. The pinned console format uses
    # an explicit placeholder for every missing value. Never shift columns.
    types, factors = {}, {}
    labels = {"地区": "region", "代理": "proxy", "Tor": "tor", "VPN": "vpn",
              "服务器": "server", "滥用": "abuse", "机器人": "bot"}
    for line in text.splitlines():
        label, _, body = line.strip().partition("：")
        cells = body.split()
        if label in ("使用类型", "公司类型") and len(cells) == 6:
            types["usage" if label == "使用类型" else "company"] = [v if v in PROVIDER_TYPES else None for v in cells]
        if label in labels and len(cells) == 7 and labels[label] not in factors:
            if label == "地区":
                factors["region"] = [stance_region(v.strip("[]")) or None for v in cells]
            else:
                factors[labels[label]] = [{"是": True, "否": False}.get(v) for v in cells]
    return types, factors


def stance_mail(raw, text):
    if not isinstance(raw, dict):
        return {}
    mail = {}
    for field, choices in (("port25Outbound", ("ok", "block", "reject", "proxy_deny")),
                           ("fcrdns", ("pass", "dyn", "mismatch_dyn", "mismatch", "missing"))):
        if raw.get(field) in choices:
            mail[field] = raw[field]
    dnsbl = object_or_empty(raw.get("dnsbl"))
    if all(type(dnsbl.get(k)) is int and 0 <= dnsbl[k] <= 100 for k in ("checked", "clean", "marked", "listed")):
        mail["dnsbl"] = {k: dnsbl[k] for k in ("checked", "clean", "marked", "listed")}
    section = text.partition("六、邮局连通性及邮件信誉检测")[2]
    if "本机已监听25端口" in section:
        mail["listening"] = True
    mx = {name: {"-": "block", "+": "ok", "!": "reject"}[flag]
          for flag, name in re.findall(r"([+!-])(\w+)", section) if name in MAIL_SERVICES}
    if "所有测试邮局远端 25 端口均不可达" in section:
        mx = dict.fromkeys(MAIL_SERVICES, "block")
    if mx:
        mail["delivery"] = mx
    platforms = {}
    for name in ("Spamhaus", "Blocklist.de", "StopForumSpam", "MXToolbox"):
        match = re.search(re.escape(name) + r":([A-Za-z0-9./_+,-]+(?:\([A-Za-z0-9./_+, -]+\))?)", section)
        if match and stance_text(match[1], 80):
            platforms[name] = match[1][:80]
    if platforms:
        mail["platforms"] = platforms
    hits = section.partition("命中黑名单：")[2].partition("====")[0]
    names = [n for n in re.split(r"[,\s]+", hits) if re.fullmatch(r"[A-Za-z0-9.-]{1,90}\.[A-Za-z]{2,12}", n)]
    if names:
        mail["hits"] = names[:40]
    return mail


def stance_quality(report, terminal):
    basic = object_or_empty(report.get("basic"))
    text = ANSI.sub("", terminal)
    types, factors = stance_tables(text.partition("五、流媒体")[0])
    fields = {"asn": 16, "organization": 180, "prefixAssignment": 360, "leasePlatform": 80,
              "prefixHistory": 2048, "city": 120, "timezone": 64}
    info = {k: value for k, size in fields.items() if (value := stance_text(basic.get(k), size))}
    if not re.fullmatch(r"AS[0-9]{1,10}", info.get("asn", "")):
        info.pop("asn", None)
    if basic.get("ownership") in ("dual_isp", "isp", "single_isp_hosting", "hosting"):
        info["ownership"] = basic["ownership"]
    if isinstance(basic.get("isNative"), bool):
        info["isNative"] = basic["isNative"]
    for k in ("countryCode", "registeredCountryCode"):
        if stance_region(basic.get(k)):
            info[k] = stance_region(basic[k])
    for key, prop in (("googleGeo", "location"), ("metaGeo", "country")):
        geo = object_or_empty(basic.get(key))
        value = " ".join(filter(None, (stance_region(geo.get("countryCode")), stance_text(geo.get(prop)))))
        if value:
            info[key] = value
    point = re.search(r"地图：\s*https://maps\.google\.com/\?q=(-?\d{1,2}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)", text)
    if point and abs(float(point[1])) <= 90 and abs(float(point[2])) <= 180:
        info["coordinates"] = point[1] + "," + point[2]
    head = object_or_empty(report.get("head"))
    if isinstance(head.get("ip"), str) and re.fullmatch(r"(?:\d{1,3}\.\d{1,3}\.\*\.\*|[\da-fA-F]{1,4}:[\da-fA-F]{1,4}:(?:\*:){5}\*)", head["ip"]):
        info["maskedIp"] = head["ip"]
    scores = object_or_empty(report.get("scores"))
    risk = {k: scores[v] for k, v in SCORES.items() if type(scores.get(v)) in (int, float) and 0 <= scores[v] <= 100}
    return {"version": STANCE_VERSION, "basic": info, "types": types, "scores": risk, "factors": factors,
            "mail": stance_mail(report.get("mail"), text)}


def run_stance(root, family, env, with_mail):
    script, out = root / "ip.sh", root / "report.ansi"
    if not download(STANCE_SCRIPT, script, env):
        raise ValueError("Stance 脚本下载或 SHA-256 校验失败")
    # -I disables upstream image uploads. Never install packages from a job.
    command = ["bash", str(script), "-" + family, "-I", "-n", "-j", "-l", "cn", "-o", str(out)]
    if not with_mail:
        command.append("-S")
    code, output, _ = execute(command, timeout=150, env=env, cwd=str(root), input_text="")
    if code in (40, 60):
        raise ValueError("未检测到 IPv" + family + " 公网出口")
    if code:
        raise ValueError({124: "Stance 执行超时", 130: "检测已取消"}.get(code, "Stance 执行失败"))
    if len(output) > MAX_SCRIPT:
        raise ValueError("Stance 报告过大")
    try:
        report = json.loads(output)
    except (ValueError, RecursionError):
        raise ValueError("Stance JSON 格式无效") from None
    head = object_or_empty(object_or_empty(report).get("head"))
    if head.get("version") != STANCE_VERSION or head.get("stack") != "IPv" + family:
        raise ValueError("Stance 版本或地址族不匹配")
    text = out.read_text(errors="replace") if out.is_file() and out.stat().st_size <= MAX_SCRIPT else ""
    quality, media = stance_quality(report, text), stance_media(report)
    stamp = head.get("time")
    if isinstance(stamp, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} CST", stamp):
        quality["reportedAt"] = media["reportedAt"] = stamp
    return quality, media


def home_diagnostics(kind, family, *, batch="", with_mail=False, browser=False):
    if kind not in HOME_DIAGNOSTIC_OPERATIONS or family not in ("4", "6"):
        raise ValueError("主页检测类型或地址族无效")
    failed = {"kind": kind, "state": "failed"}
    if not home_diagnostics_supported():
        return {**failed, "diagnostic": "探测器缺少 Stance 检测依赖"}
    ip = kind == "ip-quality"
    try:
        with tempfile.TemporaryDirectory(prefix="aster-home-") as directory:
            root = Path(directory)
            env = {"PATH": "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin", "HOME": directory, "TMPDIR": directory,
                   "LC_ALL": "C", "TERM": "dumb"}
            # The worker claims diagnostics serially. Retain only the other
            # half of a same-batch result, scoped to suite/node and IP family.
            now = time.monotonic()
            for key, (expiry, _) in list(_merged_checks.items()):
                if expiry <= now:
                    del _merged_checks[key]
            cached = _merged_checks.pop((batch, family, kind), None) if batch else None
            if cached:
                data = cached[1]
            else:
                quality, media = run_stance(root, family, env, ip or with_mail)
                data = quality if ip else media
                if batch and not cancelled() and (ip or with_mail):
                    other = "media-unlock" if ip else "ip-quality"
                    if len(_merged_checks) >= 8:
                        _merged_checks.pop(next(iter(_merged_checks)))
                    _merged_checks[batch, family, other] = (time.monotonic() + 900, media if ip else quality)
            issues, state = [], "ok"
            if ip:
                if not (data["scores"] or data["basic"].get("asn") or data["basic"].get("countryCode") or
                        any(any(row) for row in data["types"].values())):
                    return {**failed, "diagnostic": "Stance 未返回可用 IP 质量数据"}
                if len(data["types"]) != 2 or len(data["factors"]) != 7:
                    issues.append("部分类型或风险因子未返回")
                if not data["scores"]:
                    issues.append("未返回风险评分")
            else:
                rows = {**data["global"], **data["ai"], **data.get("regional", {})}
                missing = [key for key, row in rows.items() if row["status"] in ("unknown", "bad")]
                if len(missing) == len(rows):
                    state = "failed"
                if missing:
                    issues.append("未取得判定：" + "、".join(missing))
                if browser:
                    # A browser observation is supplemental evidence only.
                    for name in BROWSER_HOSTS:
                        if data["ai"][name]["status"] in ("unknown", "bad", "captcha") and not cancelled():
                            data.setdefault("browser", {})[name] = browser_check(name, family, env)
            if cancelled():
                return {**failed, "diagnostic": "检测已取消"}
            if state == "ok" and issues:
                state = "partial"
            return {"kind": kind, "state": state,
                    "stance": data, "diagnostic": "。".join(issues)}
    except (OSError, ValueError) as error:
        return {**failed, "diagnostic": str(error) if type(error) is ValueError else "Stance 执行环境异常"}


def measure(job):
    if not isinstance(job, dict) or job.get("operation") not in {"route", "benchmark", "latency", "http-speed", "iperf-speed", "public-speed", "tcp-quality", *HOME_DIAGNOSTIC_OPERATIONS}:
        raise ValueError("原生测量任务无效")
    options = job.get("options") or {}
    if not isinstance(options, dict):
        raise ValueError("测量参数无效")
    if job["operation"] in HOME_DIAGNOSTIC_OPERATIONS:
        if options.get("stance") is not True:
            return {"kind": job["operation"], "state": "failed", "diagnostic": "请先更新网络观测插件以接收 Stance 报告"}
        group = options.get("stanceBatch")
        scope = (job.get("nodeUuid"), job.get("policyId"), group)
        batch = scope if all(isinstance(v, str) and 0 < len(v) <= 128 for v in scope) else None
        return home_diagnostics(job["operation"], options.get("family"), batch=batch,
                                browser=options.get("browserCheck") is True, with_mail=options.get("withMail") is True)
    if options.get("reportVersion") == 3 and job["operation"] in {"benchmark", "iperf-speed", "route"}:
        address = resolve_ip(job["target"], options)
        ip = ipaddress.ip_address(address)
        if not ip.is_global or ip.is_multicast:
            raise ValueError("新版测量端点必须解析为公网地址；未对私网或代理保留地址测量")
        options = {**options, "pinnedIp": address}
    if job["operation"] == "public-speed":
        import public_speed
        return public_speed.measure(options, sys.modules[__name__])
    if job["operation"] == "tcp-quality":
        import tcp_quality
        return tcp_quality.measure(job["target"], options, sys.modules[__name__])
    if job["operation"] == "latency":
        return latency(job["target"], options)
    if job["operation"] == "route":
        return route(job["target"], options)
    if job["operation"] == "http-speed":
        return http_speed(job["target"], options, job.get("credentials"))
    if job["operation"] == "iperf-speed":
        options = {**options, "vpsRole": "client"}
    return benchmark(job["target"], options, job.get("credentials"))


# Keep local tests in the existing runner bundle: older updaters install a
# fixed allowlist of Python files. Only fixed operations, never shell input.
_MIB = 1024 * 1024


def _proc_fields(path):
    try:
        return {row.split()[0].rstrip(":"): int(row.split()[1])
                for row in Path(path).read_text().splitlines()
                if len(row.split()) >= 2 and row.split()[1].isdigit()}
    except OSError:
        return {}


def performance_capacity():
    mem = _proc_fields("/proc/meminfo")
    total, available = mem.get("MemTotal", 0) // 1024, mem.get("MemAvailable", 0) // 1024
    cpus = len(os.sched_getaffinity(0)) if hasattr(os, "sched_getaffinity") else os.cpu_count() or 1
    # Reuse the read-only controller discovery used by the full test preflight.
    # The host-wide MemAvailable figure often hides a container's parent limit.
    from tcpquality_full import controller_paths, finite_limit
    for root in controller_paths("memory"):
        for cap, used in (("memory.max", "memory.current"), ("memory.limit_in_bytes", "memory.usage_in_bytes")):
            limit = finite_limit(root / cap)
            if limit is not None:
                total = min(total, limit // _MIB)
                usage = finite_limit(root / used)
                available = min(available, max(0, limit - usage) // _MIB if usage is not None else 0)
    for root in controller_paths("cpu"):
        try:
            if (root / "cpu.max").is_file():
                quota, period = (root / "cpu.max").read_text().split()
            else:
                quota = (root / "cpu.cfs_quota_us").read_text()
                period = (root / "cpu.cfs_period_us").read_text()
            if int(quota) > 0:
                cpus = min(cpus, max(1, int(quota) // int(period)))
        except (ValueError, OSError, ZeroDivisionError):
            pass
    return total, min(total, available), cpus


def _pressure(values, name):
    try:
        line = Path("/proc/pressure/" + name).read_text().splitlines()[0]
        values[name + "Pressure"] = float(re.search(r"avg10=([0-9.]+)", line).group(1))
    except (OSError, ValueError, IndexError, AttributeError):
        pass


def _cpu_ticks():
    try:
        return [int(x) for x in Path("/proc/stat").read_text().splitlines()[0].split()[1:9]]
    except (OSError, ValueError, IndexError):
        return []


def _cpu_rates(values, threads, light):
    import zlib
    # Fixed 64 KiB repeating input. Count completed bytes, including
    # worker start skew in a shared wall-clock window. zlib releases the GIL.
    block = bytes(range(256)) * 256
    def rate(n):
        def work():
            count = 0
            while not cancelled() and time.monotonic() < deadline:
                zlib.compress(block, 6)
                count += 1
            return count
        start = time.monotonic()
        deadline = start + (0.25 if light else 0.75)
        if n == 1:
            count = work()
        else:
            with ThreadPoolExecutor(max_workers=n) as pool:
                count = sum(pool.map(lambda _: work(), range(n)))
        return count * len(block) / 1e6 / (time.monotonic() - start)
    before = _cpu_ticks()
    values["single"] = rate(1)
    if threads > 1:
        values["multi"] = rate(threads)
    else:
        values["multi"] = values["single"]
    if not light and not cancelled():
        values["sustained"] = statistics.median(rate(threads) for _ in range(3))
    after = _cpu_ticks()
    if len(before) == len(after) == 8 and sum(after) > sum(before) and after[7] >= before[7]:
        values["steal"] = 100 * (after[7] - before[7]) / (sum(after) - sum(before))


def _memory_rates(values, light):
    import ctypes
    size = (2 if light else 16) * _MIB
    src, dst = ctypes.create_string_buffer(size), ctypes.create_string_buffer(size)
    libc = ctypes.CDLL(None)
    scan = libc.memchr
    scan.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_size_t]
    scan.restype = ctypes.c_void_p
    ctypes.memset(src, 42, size)
    for key, action in (("copy", lambda: ctypes.memmove(dst, src, size)),
                        ("readMem", lambda: scan(src, 0, size)),
                        ("writeMem", lambda: ctypes.memset(dst, 1, size))):
        if cancelled():
            return
        action()
        start, loops = time.monotonic(), 0
        while time.monotonic() - start < (0.08 if light else 0.22) and not cancelled():
            action()
            loops += 1
        if loops:
            values[key] = loops * size / 1e9 / (time.monotonic() - start)


    # A dependent chain, one index per cache line. This measures end-to-end
    # indexed access in Python, not a raw DRAM latency. Reuse the same buffer.
    if not cancelled():
        with memoryview(src).cast("B").cast("I") as chain:
            count = len(chain) // 16
            index = 0
            for _ in range(count):
                following = (index * 1664525 + 1013904223) % count
                chain[index * 16] = following * 16
                index = following
            start = time.perf_counter_ns()
            for _ in range(count):
                index = chain[index]
            values["access"] = (time.perf_counter_ns() - start) / count


def _disk_rates(values, directory, light):
    import mmap
    import random
    if not hasattr(os, "O_DIRECT") or not hasattr(os, "preadv"):
        raise OSError("direct")
    size = (8 if light else 32) * _MIB
    if shutil.disk_usage(directory).free < 192 * _MIB + size:
        raise BufferError("space")
    # Unlinked private temporary file, direct QD1, no raw devices or cache drop.
    # Sequential and random writes together never exceed twice the file size.
    import fcntl
    with tempfile.TemporaryFile(dir=directory) as f, mmap.mmap(-1, _MIB) as page:
        fd = f.fileno()
        fcntl.fcntl(fd, fcntl.F_SETFL, fcntl.fcntl(fd, fcntl.F_GETFL) | os.O_DIRECT)
        page[:] = os.urandom(_MIB)
        for key, write, stride in (("seqWrite", True, _MIB), ("seqRead", False, _MIB),
                                   ("randRead", False, 4096), ("randWrite", True, 4096)):
            if cancelled():
                return
            count = size // stride
            offsets = list(range(0, size, stride))
            if stride == 4096:
                random.Random(117).shuffle(offsets)
            elapsed = []
            with memoryview(page)[:stride] as buf:
                start = time.monotonic()
                for pos in offsets:
                    t = time.monotonic()
                    if cancelled() or t - start > 3:
                        break
                    n = (os.pwritev if write else os.preadv)(fd, [buf], pos)
                    if n != stride:
                        raise OSError("short io")
                    elapsed.append((time.monotonic() - t) * 1000)
                if write:
                    os.fdatasync(fd)
                duration = time.monotonic() - start
            if key == "seqWrite" and len(elapsed) != count:
                raise TimeoutError("write")
            if len(elapsed) >= min(100, count):
                values[key] = len(elapsed) / duration * (stride / 1e6 if stride != 4096 else 1)
                if stride == 4096:
                    values[key + "Avg"] = statistics.mean(elapsed)
                    values[key + "P99"] = sorted(elapsed)[math.ceil(.99 * len(elapsed)) - 1]


# The Inspector uses Python gzip.compress on the Silesia dickens corpus.
# Cache only the fixed, digest-checked input, never an executable or remote URL
# supplied by a job. Old controllers don't send standardCpu and incur no I/O.
_CORPUS_URL = ("https://raw.githubusercontent.com/MiloszKrajewski/SilesiaCorpus/"
               "3f3fa2cdbbb3795c903b74e774acb309e1360337/dickens.zip")
_CORPUS_SHA = "b0fcae3adb0334b5b3b73b1d1d06edfc5839c0bb7561255e0c490ab4682b46cc"
_CORPUS_SIZE = 3685084


def _load_corpus(directory):
    import io
    import zipfile
    cache = Path(directory) / "dickens-v1.zip"

    def verified(file):
        if file.is_symlink() or not file.is_file() or file.stat().st_size != _CORPUS_SIZE:
            return None
        with file.open("rb") as fp:
            blob = fp.read(_CORPUS_SIZE + 1)
        return blob if hashlib.sha256(blob).hexdigest() == _CORPUS_SHA else None

    data = verified(cache)
    if not data:
        if shutil.disk_usage(directory).free < 128 * _MIB:
            raise BufferError("space")
        with tempfile.TemporaryDirectory(dir=directory) as tmp:
            dest = Path(tmp) / "input.zip"
            code, _, _ = execute(["curl", "-q", "-fsS", "--proto", "=https", "--max-filesize",
                                  str(_CORPUS_SIZE), "--retry", "1", "--connect-timeout", "4",
                                  "--max-time", "12", "-o", str(dest), _CORPUS_URL], timeout=27)
            data = verified(dest)
            if code or not data:
                raise ValueError("input")
            os.replace(dest, cache)
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        return archive.read("dickens")


def _gzip_rate(directory):
    import gzip
    block = _load_corpus(directory)
    first = gzip.compress(block, compresslevel=1)
    if gzip.decompress(first) != block or abs(len(first) / len(block) * 100 - 44.99047628) >= 0.001:
        raise ValueError("version")
    del first
    times = []
    for _ in range(2):
        if cancelled():
            raise RuntimeError("cancelled")
        start = time.perf_counter()
        gzip.compress(block, compresslevel=1)
        times.append(time.perf_counter() - start)
    return len(block) / min(times) / 1e6


def _score_cpu(values, threads, cpus):
    env = dict(os.environ, LC_ALL="C")
    code, out, err = execute(["stress-ng", "--version"], timeout=3, env=env)
    version = re.search(r"\b0\.(17\.08|20\.01)\b", out + err)
    if code or not version:
        raise ValueError("version")
    for count in ([1, threads] if cpus == threads and threads > 1 else [1]):
        if cancelled():
            return
        code, out, err = execute(["stress-ng", "--metrics", "--cpu", str(count),
                                  "--cpu-method", "div16", "-t", "10"], timeout=15, env=env)
        # The fifth numeric column is throughput in real (wall-clock) time.
        match = re.search(r"metrc:\s*\[\s*\d+\]\s+cpu\s+(?:[\d.]+\s+){4}([\d.]+)", out + err)
        if code or not match:
            raise RuntimeError("stress")
        values[("div" if count == 1 else "full") + version[1][:2]] = float(match[1])


def bw_tool():
    tool = shutil.which("bw_mem")
    if tool:
        return tool
    base = Path("/usr/lib/lmbench/bin")
    for path in (base / "bw_mem", *base.glob("*/bw_mem")):
        if path.is_file() and os.access(path, os.X_OK):
            return str(path)


def _bw64(values, threads):
    tool = bw_tool() or "bw_mem"
    code, out, err = execute([tool, "-P", str(threads), "64M", "rd"], timeout=10, env=dict(os.environ, LC_ALL="C"))
    match = re.search(r"^64(?:\.0+)?\s+([\d.]+)\s*$", out + "\n" + err, re.M)
    if code or not match:
        raise RuntimeError("bw")
    values["bw64"] = float(match[1]) / 1000


def _fio_read(directory):
    # The controller never supplies a device, filename, job file or command.
    if shutil.disk_usage(directory).free < 1024 * _MIB:
        raise BufferError()
    env = dict(os.environ, LC_ALL="C")
    code, version, _ = execute(["fio", "--version"], timeout=4, env=env)
    version = version.strip()
    if code or not re.fullmatch(r"fio-3\.\d{1,3}", version):
        raise ValueError("version")
    with tempfile.TemporaryDirectory(prefix="fio-", dir=directory) as root:
        deadline = time.monotonic() + 30
        with (Path(root) / "sample").open("xb") as sample:
            for _ in range(256):
                if cancelled() or time.monotonic() > deadline:
                    raise TimeoutError()
                sample.write(os.urandom(_MIB))
            sample.flush()
            os.fsync(sample.fileno())
        if cancelled():
            raise RuntimeError("cancelled")
        code, raw, _ = execute([
            "fio", "--readonly", "--output-format=json", "--max-jobs=2",
            "--name=randread_4k_qd1", "--filename=sample", "--allow_file_create=0",
            "--size=256M", "--ioengine=libaio", "--direct=1", "--invalidate=0",
            "--rw=randread", "--bs=4k", "--iodepth=1", "--numjobs=1",
            "--time_based", "--ramp_time=2", "--runtime=10"],
            timeout=22, env=env, cwd=root)
        if code:
            raise RuntimeError("fio")
        try:
            report = json.loads(raw)
            job, = report["jobs"]
            read = job["read"]
            iops = float(read["iops"])
            if (report["fio version"] != version or job["error"] != 0 or
                    read["runtime"] < 10000 or job["write"]["io_bytes"] or
                    not math.isfinite(iops) or iops <= 0):
                raise ValueError("fio")
        except (KeyError, TypeError, ValueError) as err:
            raise RuntimeError("fio") from err
        return iops, version


def _geekbench(values):
    # Only locally installed Pro with offline execution. Do not use trial mode.
    code, out, err = execute(["geekbench6", "--version"], timeout=4)
    if code or not re.search(r"Geekbench 6\.7\.1 Pro\b", out + err):
        raise ValueError("version")
    code, out, _ = execute(["geekbench6", "--no-upload"], timeout=100)
    single = re.search(r"Single-Core Score\s+(\d+)", out)
    multi = re.search(r"Multi-Core Score\s+(\d+)", out)
    if code or not single or not multi:
        raise RuntimeError("geek")
    values.update(geek6=int(single[1]), geekMulti=int(multi[1]))


def _standards(options, directory, values, skipped, light, threads, cpus, metadata):
    modules = options.get("modules", [])
    tests = []
    if "cpu" in modules and options.get("standardCpu") is True:
        tests.append(("gzip", 96, lambda: values.update(gzip1=_gzip_rate(directory))))
    if options.get("extended") is True:
        if "cpu" in modules and light:
            skipped.append("stress:light")
        elif "cpu" in modules:
            tests.append(("stress", 256, lambda: _score_cpu(values, threads, cpus)))
    if options.get("standardMemory", options.get("extended")) is True:
        if "ram" in modules and (light or threads != cpus):
            skipped.append("bw:light" if light else "bw:cores")
        elif "ram" in modules:
            tests.append(("bw", 192 + threads * 64, lambda: _bw64(values, threads)))
    if "disk" in modules and options.get("standardDisk") is True and options.get("diskAccepted") is True:
        if light:
            skipped.append("fio:light")
        else:
            def run_fio():
                values["fio4k"], metadata["fioVersion"] = _fio_read(directory)
            tests.append(("fio", 512, run_fio))
    if "cpu" in modules and options.get("geekbench") is True:
        if light or cpus > 4:
            skipped.append("geek:light" if light else "geek:cores")
        else:
            tests.append(("geek", 3072, lambda: _geekbench(values)))
    for name, threshold, run in tests:
        if cancelled():
            return
        try:
            if performance_capacity()[1] < threshold:
                skipped.append(name + ":memory")
            else:
                run()
        except BufferError:
            skipped.append(name + ":space")
        except (OSError, RuntimeError, ValueError, MemoryError, subprocess.SubprocessError) as err:
            reason = str(err) if str(err) in ("version", "input") else "unavailable"
            skipped.append(name + ":" + reason)


def performance(options, directory, link):
    total, available, cpus = performance_capacity()
    light = options.get("profile") != "standard" or total < 768 or available < 256 or cpus < 2
    threads = 1 if light else min(4, cpus)
    values, skipped = {}, []
    modules = options.get("modules", [])
    for name in ("cpu", "ram", "disk", "net"):
        if name not in modules or cancelled():
            continue
        try:
            if values or skipped:
                available = min(available, performance_capacity()[1])
            if available < 48:
                skipped.append(name + ":memory")
                continue
            if name == "cpu":
                _pressure(values, "cpu")
                _cpu_rates(values, threads, light)
            elif name == "ram":
                _pressure(values, "memory")
                swap = _proc_fields("/proc/vmstat")
                _memory_rates(values, light)
                end = _proc_fields("/proc/vmstat")
                if all(k in swap and k in end for k in ("pswpin", "pswpout")):
                    values["swapPages"] = sum(end[k] - swap[k] for k in ("pswpin", "pswpout"))
            elif name == "disk" and options.get("diskAccepted") is True:
                _disk_rates(values, directory, light)
                _pressure(values, "io")
            elif name == "net" and options.get("linkAccepted") is True:
                link(values)
            else:
                skipped.append(name + ":disabled")
        except BufferError:
            skipped.append(name + ":space")
        except (OSError, ValueError, RuntimeError, MemoryError, AttributeError, TimeoutError):
            skipped.append(name + ":unavailable")
    metadata = {}
    _standards(options, directory, values, skipped, light, threads, cpus, metadata)
    return {**metadata, "kind": "performance", "state": "partial" if skipped and values else "ok" if values else "failed",
            "profile": "light" if light else "standard", "threads": threads, "cores": cpus, "memory": total,
            "arch": os.uname().machine, "skipped": skipped,
            "values": {k: round(v, 5) for k, v in values.items() if math.isfinite(v) and v >= 0}}
