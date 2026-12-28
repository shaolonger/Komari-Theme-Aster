"""Build a CC BY-SA 4.0 reference snapshot from a local sc-inspector-data Git tree.

Only read blobs. No checkout, imports or commands from the data repository.
"""
import collections
import json
import math
from pathlib import Path
import re
import statistics
import subprocess
import sys

# Match Inspector task definitions as well as tool versions. A changed workload
# must be reviewed before we include its scores in an existing ranking.
TASKS = {
    "compression_text": "29bacc7bf4bdbf93a6085edc26b7882af8dcce64",
    "stressngfull": "b25af993d7fbbcfd02529034e37785e65a1380c3",
    "bw_mem": "1d83d562246b8fbef143f974b78f8edfc7542d64",
    "storage": "34b7e2b158d7719ed99678de6d6309bfac706c06",
    "geekbench": "02ba7e3a942beca58580b2e6bcfc4378824bfcaf",
}
COLUMNS = ["gzip1", "div17", "div20", "full17", "full20", "bw64", "fio4k", "geek6", "geekMulti"]


def git(*args):
    return subprocess.check_output(["git", "-C", sys.argv[1], *args])


def records():
    files = collections.defaultdict(dict)
    for line in git("ls-tree", "-r", "HEAD", "data").decode().splitlines():
        info, path = line.split("\t", 1)
        parts = path.split("/")
        if len(parts) != 6:
            continue
        _, vendor, sku, variant, task, leaf = parts
        if not variant.isdigit() or (task not in TASKS and task != "lscpu"):
            continue
        if leaf in ("stdout", "meta.json") and info.startswith("100644 blob "):
            files[(vendor + "/" + sku, variant)][task, leaf] = info.split()[2]
    with subprocess.Popen(["git", "-C", sys.argv[1], "cat-file", "--batch"],
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE) as proc:
        for (sku, _), blobs in sorted(files.items()):
            if not re.fullmatch(r"[ -~]{3,160}", sku):
                continue
            data = {}
            for key, oid in blobs.items():
                proc.stdin.write((oid + "\n").encode())
                proc.stdin.flush()
                size = int(proc.stdout.readline().split()[2])
                if size > 4_000_000:
                    raise ValueError("oversize benchmark record")
                data[key] = proc.stdout.read(size).decode(errors="replace")
                proc.stdout.read(1)
            yield sku, data
        proc.stdin.close()
        if proc.wait():
            raise RuntimeError("could not read inspector data")


def model_name(name):
    name = re.sub(r"\((?:R|TM)\)|[®™]", "", name, flags=re.I)
    name = re.sub(r"\s+(?:CPU\s+)?(?:@|T)\s*[0-9.]+\s*GHz$|\s+(?:\d+-Core )?Processor$|\s+CPU$", "", name.strip(), flags=re.I)
    name = " ".join(name.split())
    if not re.search(r"\d", name) or re.search(r"qemu|virtual|common kvm|generic|unknown|genuine intel 0000|^Cortex-|^Ampere-1|^Neoverse-|^ARMv", name, re.I):
        return ""
    return name if re.fullmatch("[ -~]{3,140}", name) else ""


def measurements(task, output, version, cores):
    if task == "compression_text":
        for item in json.loads(output)["gzip"]["1"]:
            if (item["threads"] == 1 and item["extra_args"] == {}
                    and abs(item["ratio"] - 44.99047628) < 0.001):
                yield "gzip1", item["compress"] / 1e6
                break
    elif task == "stressngfull" and version in ("0.17.08", "0.20.01"):
        suffix = version[2:4]
        for line in output.splitlines():
            n, speed = line.split(",")
            if int(n) == 1:
                yield "div" + suffix, float(speed)
            elif int(n) == cores:
                yield "full" + suffix, float(speed)
    elif task == "bw_mem":
        for line in output.splitlines():
            mode, size, rate = line.split()
            if mode == "rd" and float(size) == 64:
                yield "bw64", float(rate) / 1000
    elif task == "storage" and version == "fio-3.43":
        for item in json.loads(output)["benchmarks"]:
            if (item["test"] == "randread_4k_qd1" and item["scope"] == "single" and not item["error"]
                    and item["bs"] == 4096 and item["iodepth"] == item["numjobs"] == 1):
                yield "fio4k", item["read"]["iops"]
    elif task == "geekbench" and version == "6.7.1":
        for name, score in re.findall(r"^\s*(Single|Multi)-Core Score\s+(\d+)\s*$", output, re.M):
            yield ("geek6" if name == "Single" else "geekMulti"), int(score)


def generate():
    samples = collections.defaultdict(lambda: collections.defaultdict(list))
    names = {}
    for sku, blobs in records():
        try:
            if json.loads(blobs["lscpu", "meta.json"])["exit_code"] != 0:
                continue
            cpu = {r["field"]: r["data"] for r in json.loads(blobs["lscpu", "stdout"])["lscpu"]}
            model = model_name(cpu.get("Model name:") or "")
            cores = int(cpu["CPU(s):"])
        except (KeyError, ValueError, TypeError):
            continue
        names.setdefault(model.lower(), model)
        for task, digest in TASKS.items():
            try:
                meta = json.loads(blobs[task, "meta.json"])
                if meta["exit_code"] != 0 or meta["task_hash"] != digest:
                    continue
                scores = list(measurements(task, blobs[task, "stdout"], meta["version"], cores))
                for key, score in scores:
                    if math.isfinite(score) and 0 < score < 1e10:
                        samples[sku, model.lower()][key].append(score)
            except (KeyError, TypeError, ValueError):
                continue
    # Each distinct instance type and reported CPU contributes once per metric.
    models = sorted({model for _, model in samples if model})
    labels = [names[m] for m in models]
    ids = {model: i for i, model in enumerate(models)}
    rows = [[sku, ids.get(model, -1), *[round(statistics.median(values[k]), 3) if k in values else 0
                                      for k in COLUMNS]]
            for (sku, model), values in sorted(samples.items())]
    counts = {k: sum(row[i] > 0 for row in rows) for i, k in enumerate(COLUMNS, 2)}
    print(len(rows), "instance variants,", len(labels), "CPU labels", counts)
    if counts["gzip1"] < 2500 or len(labels) < 40 or min(counts.values()) < 100:
        raise ValueError("insufficient coverage, check upstream schema and task definitions")
    return {"schema": 1, "commit": git("rev-parse", "HEAD").decode().strip(),
            "date": git("show", "-s", "--format=%cs", "HEAD").decode().strip(),
            "source": "https://github.com/SpareCores/sc-inspector-data",
            "license": "CC BY-SA 4.0", "credit": "Spare Cores, filtered and aggregated by Aster",
            "columns": COLUMNS, "models": labels, "rows": rows}


if __name__ == "__main__":
    Path(sys.argv[2]).write_text(json.dumps(generate(), separators=(",", ":"), allow_nan=False) + "\n")
