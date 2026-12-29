// Project one NodeQuality measurement at a time. Never forward raw JSON, URLs,
// IPs, device serials, or logs through the public performance endpoints.
const path = require("path");
const { UUID } = require("./model.js");
const { jsonState } = require("./json-state.js");
const retention = 90 * 86400000;
const numeric = (n, max = 1e15) =>
  typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= max
    ? n
    : undefined;
const label = (s) =>
  typeof s === "string" ? s.trim().slice(0, 96) : undefined;
const flag = (v) => (typeof v === "boolean" ? v : undefined);
function project(result) {
  const { data, options, completedAt, id } = result;
  if (
    data?.kind !== "nodequality-full" ||
    !["partial", "ok"].includes(data.state) ||
    options?.hardwareMode === "fast" ||
    (options?.checks && !options.checks.includes("hardware_quality"))
  )
    return;
  const at = Date.parse(completedAt);
  if (!Number.isFinite(at) || at < Date.now() - retention) return;
  let raw;
  try {
    raw = JSON.parse(data.sections["hardware_quality.json"]);
  } catch {
    return;
  }
  const b = raw?.Benchmark;
  if (!b || !numeric(b.total)) return;
  const scores = {},
    pct = {};
  for (const key of ["cpu", "memory", "disk", "gpu", "total"]) {
    const value = numeric(b[key]);
    if (value == null) continue;
    scores[key] = value;
    pct[key] = numeric(b[key + "_pct"], 100);
  }
  if (Object.keys(scores).length < 2) return;
  const cpu = raw.CPU || {},
    gb = cpu.benchmarks?.geekbench5 ?? cpu.geekbench5;
  const gpu = raw.GPU,
    ram = raw.Memory,
    disk = raw.Disk;
  const fio = disk?.benchmarks?.fio;
  const io = ["4K_q1", "4K_q32", "1M_q1", "1M_q8"].map((key, i) => {
    const read = fio?.[i < 2 ? "randread" : "read"]?.[key];
    const write = fio?.[i < 2 ? "randwrite" : "write"]?.[key];
    return [
      numeric(read?.bw),
      numeric(write?.bw),
      numeric(read?.iops),
      numeric(write?.iops),
    ];
  });
  const summary = {
    at,
    scores,
    pct,
    single: numeric(gb?.single),
    multi: numeric(gb?.multi),
    latency: numeric(ram?.benchmarks?.latency_ns),
    iops: io[0][2],
    compute: numeric(gpu?.benchmarks?.geekbench5?.score),
    cores: numeric(cpu.topology?.cores),
    mode: options?.hardwareMode === "deep" ? "deep" : "standard",
    version: /^v?[0-9.-]{1,24}$/.test(raw.Head?.Version)
      ? raw.Head.Version
      : undefined,
  };
  const detail = {
    io,
    threads: numeric(cpu.topology?.threads),
    mhz: numeric(cpu.frequency_mhz?.current),
    sysbench: numeric(cpu.benchmarks?.sysbench?.single),
    read: numeric(ram?.benchmarks?.read_MBps),
    write: numeric(ram?.benchmarks?.write_MBps),
    balloon: flag(ram?.virtualization?.balloon),
    ksm: flag(ram?.virtualization?.ksm),
    bytes: numeric(disk?.summary?.total_bytes, 1e18),
    gpuCount: numeric(gpu?.summary?.count),
    driver: flag(gpu?.summary?.driver_loaded),
    features: [
      "aes",
      "avx2",
      "bmi",
      "neon",
      "sve",
      "virtualization",
      "ept",
    ].filter((k) => cpu.features?.[k] === true),
  };
  const info = {
    model: label(cpu.model),
    l3: label(cpu.cache?.l3),
    memory: label(ram?.summary?.total),
    gpu: label(gpu?.devices?.[0]?.name),
    os: label(raw.OS?.name),
    vm: label(raw.OS?.virtualization),
    url: /^https:\/\/browser\.geekbench\.com\/v5\/cpu\/\d+$/.test(gb?.url)
      ? gb.url
      : undefined,
  };
  return { id, roundId: result.roundId, summary, detail, info };
}
function hardwareStore(directory, missing) {
  const files = new Map();
  function file(uuid) {
    if (!UUID.test(uuid)) throw new Error("节点无效");
    if (!files.has(uuid)) {
      files.set(
        uuid,
        jsonState(path.join(directory, uuid + ".hq.json"), missing, () => []),
      );
      if (files.size > 256) files.delete(files.keys().next().value);
    }
    return files.get(uuid);
  }
  function record(result) {
    const row = project(result);
    if (!row) return;
    const target = file(result.nodeUuid),
      rows = target.read();
    if (rows.some((v) => v.id === row.id)) return;
    target.write(
      [row, ...rows.filter((v) => v.summary.at >= Date.now() - retention)]
        .sort((a, b) => b.summary.at - a.summary.at)
        .slice(0, 256),
    );
    return true;
  }
  function history(uuid, admin) {
    return file(uuid)
      .read()
      .filter((v) => v.summary.at >= Date.now() - retention)
      .map((v, i) =>
        i ? v.summary : { ...v.summary, ...v.detail, ...(admin ? v.info : {}) },
      );
  }
  return {
    record,
    history,
    remove(uuid, roundId) {
      const target = file(uuid);
      const rows = target.read();
      const keep = rows.filter((v) => v.roundId !== roundId);
      if (keep.length < rows.length) target.write(keep);
    },
    latest(uuid) {
      const s = file(uuid).read()[0]?.summary;
      if (s && s.at >= Date.now() - retention) return s;
    },
  };
}
module.exports = { hardwareStore, project };
