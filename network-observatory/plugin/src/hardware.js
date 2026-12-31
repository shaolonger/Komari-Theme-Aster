// Project one HardwareQuality measurement at a time. Never forward raw JSON, URLs,
// IPs, device serials, or logs through the public performance endpoints.
const fs = require("fs");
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
  const { data, mode, completedAt, id } = result;
  if (
    data?.kind !== "hardware-quality" ||
    !["partial", "ok"].includes(data.state)
  )
    return;
  const at = Date.parse(completedAt);
  if (!Number.isFinite(at) || at < Date.now() - retention) return;
  const raw = data.report;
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
    partial:
      data.state === "partial" ||
      ["cpu", "memory", "disk"].some((k) => scores[k] == null),
    scores,
    pct,
    sysbench: numeric(cpu.benchmarks?.sysbench?.single),
    single: numeric(gb?.single),
    multi: numeric(gb?.multi),
    latency: numeric(ram?.benchmarks?.latency_ns),
    iops: io[0][2],
    compute: numeric(gpu?.benchmarks?.geekbench5?.score),
    cores: numeric(cpu.topology?.cores),
    mode,
    source: "https://github.com/xykt/HardwareQuality",
    version: /^v?[0-9.-]{1,24}$/.test(raw.Head?.Version)
      ? raw.Head.Version
      : undefined,
  };
  const detail = {
    io,
    threads: numeric(cpu.topology?.threads),
    mhz: numeric(cpu.frequency_mhz?.current),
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
  return {
    id,
    summary,
    detail,
    info,
    archived: !!(data.rawJson || data.cleanLog || data.reportUrl),
  };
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
  // Keep private artifacts out of the cached projections and public APIs.
  function archive(uuid, id) {
    if (!UUID.test(uuid) || (id && !UUID.test(id)))
      throw new Error("无效报告标识");
    return jsonState(
      path.join(directory, uuid + "." + (id || "reports") + ".json"),
      missing,
      () => (id ? null : []),
    );
  }
  function reports(uuid) {
    return archive(uuid)
      .read()
      .filter((v) => v.at >= Date.now() - retention);
  }
  function report(uuid, id) {
    if (reports(uuid).some((v) => v.id === id)) return archive(uuid, id).read();
  }
  function storeReport({ nodeUuid: uuid, id, data, mode, completedAt }) {
    const at = Date.parse(completedAt);
    if (!UUID.test(id) || !Number.isFinite(at) || at < Date.now() - retention)
      return;
    const index = archive(uuid),
      previous = index.read();
    if (previous.some((v) => v.id === id)) return;
    const meta = {
      id,
      at,
      mode,
      state: ["partial", "ok"].includes(data.state) ? data.state : "failed",
    };
    const text = (s, n) => (typeof s === "string" ? s.slice(0, n) : "");
    const url = text(data.reportUrl, 256);
    archive(uuid, id).write({
      ...meta,
      diagnostic: text(data.diagnostic, 500),
      cleanLog: text(data.cleanLog, 32000),
      rawJson: text(data.rawJson, 131072),
      snapshot:
        typeof data.snapshot === "string" &&
        data.snapshot.length <= 262144 &&
        /^[a-z0-9+/]+=*$/i.test(data.snapshot)
          ? data.snapshot
          : "",
      reportUrl:
        /^https:\/\/report\.check\.place\/hardware\/[a-z0-9_-]{1,100}\.svg$/i.test(
          url,
        )
          ? url
          : "",
    });
    const kept = [
      meta,
      ...previous.filter((v) => v.at >= Date.now() - retention),
    ].slice(0, 32);
    index.write(kept);
    for (const v of previous) {
      if (!UUID.test(v.id) || kept.some((k) => k.id === v.id)) continue;
      const old = path.join(directory, uuid + "." + v.id + ".json");
      try {
        fs.unlinkSync(old);
      } catch (e) {
        if (!missing(e, old)) throw e;
      }
    }
  }
  function record(result) {
    if (result.data?.kind === "hardware-quality") storeReport(result);
    const row = project(result);
    if (!row) return;
    const target = file(result.nodeUuid),
      rows = target.read();
    if (rows.some((v) => v.id === row.id)) return true;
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
    reports,
    report,
    history,
    reportId(uuid) {
      const row = file(uuid).read()[0];
      if (row?.archived && row.summary.at >= Date.now() - retention)
        return row.id;
    },
    latest(uuid) {
      const s = file(uuid).read()[0]?.summary;
      if (s && s.at >= Date.now() - retention) return s;
    },
  };
}
module.exports = { hardwareStore, project };
