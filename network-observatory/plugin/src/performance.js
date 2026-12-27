// Bounded, opt-in node measurements. Keep histories out of the hot native
// queue. Public requests never receive worker metadata or unpublished samples.
const fs = require("fs"),
  path = require("path"),
  crypto = require("crypto");
const { UUID } = require("./model.js");
const { jsonState } = require("./json-state.js");
const M = require("./native-model.js");
const DAY = 86400000;
const modules = {
  cpu: ["single", "multi", "sustained", "steal", "cpuPressure"],
  ram: ["copy", "readMem", "writeMem", "access", "memoryPressure", "swapPages"],
  disk: [
    "randRead",
    "randWrite",
    "seqRead",
    "seqWrite",
    "randReadAvg",
    "randWriteAvg",
    "randReadP99",
    "randWriteP99",
    "ioPressure",
  ],
  net: ["down", "up", "rtt", "jitter"],
};
const defaults = {
  enabled: false,
  display: false,
  expanded: false,
  publish: false,
  nodes: [],
  light: [],
  modules: ["cpu", "ram"],
  diskAccepted: false,
  linkAccepted: false,
  network: "panel",
  city: "北京",
  carrier: "电信",
  family: "4",
  scheduled: false,
  times: ["10:00", "21:00"],
  timezone: "Asia/Shanghai",
  peakStart: 19,
  peakEnd: 24,
};
function config(input, inventory) {
  const c = {};
  for (const key of [
    "enabled",
    "display",
    "expanded",
    "publish",
    "scheduled",
    "diskAccepted",
    "linkAccepted",
  ])
    c[key] = input[key] === true;
  const ids = new Set(inventory.map((n) => n.uuid));
  for (const key of ["nodes", "light", "modules"]) {
    if (
      !Array.isArray(input[key]) ||
      input[key].length > 2048 ||
      input[key].some((item) =>
        key === "modules"
          ? !Object.keys(modules).includes(item)
          : !ids.has(item),
      )
    )
      throw new Error("检测范围无效，请刷新清单");
    c[key] = [...new Set(input[key])];
  }
  c.light = c.light.filter((id) => c.nodes.includes(id));
  if (c.enabled && (!c.nodes.length || !c.modules.length))
    throw new Error("请选择检测节点和项目");
  if (
    !["panel", "speed"].includes(input.network) ||
    !["北京", "上海", "广州"].includes(input.city) ||
    !["电信", "移动", "联通"].includes(input.carrier) ||
    !["4", "6"].includes(input.family)
  )
    throw new Error("测速范围无效");
  for (const k of [
    "network",
    "city",
    "carrier",
    "family",
    "peakStart",
    "peakEnd",
  ])
    c[k] = input[k];
  if (c.enabled && c.modules.includes("disk") && !c.diskAccepted)
    throw new Error("磁盘测试需要允许临时写入");
  if (
    c.enabled &&
    c.modules.includes("net") &&
    c.network === "panel" &&
    !c.linkAccepted
  )
    throw new Error("面板链路测试需要允许小流量传输");
  if (
    !Number.isInteger(c.peakStart) ||
    !Number.isInteger(c.peakEnd) ||
    c.peakStart < 0 ||
    c.peakEnd > 24 ||
    c.peakStart >= c.peakEnd ||
    c.peakEnd - c.peakStart === 24
  )
    throw new Error("高峰时间范围无效");
  if (!Array.isArray(input.times)) throw new Error("每日检测时刻无效");
  const t = M.timing(
    { type: "daily", times: input.times, timezone: input.timezone },
    "performance",
  );
  c.times = t.times;
  c.timezone = t.timezone;
  return c;
}
function validateSample(data, lease) {
  if (
    !data ||
    data.kind !== "performance" ||
    !["ok", "partial", "failed"].includes(data.state)
  )
    throw new Error("性能结果无效");
  const values = {},
    allowed = lease.modules.flatMap((m) => modules[m]);
  if (data.state !== "failed") {
    if (
      !["light", "standard"].includes(data.profile) ||
      !Number.isInteger(data.threads) ||
      data.threads < 1 ||
      data.threads > 4 ||
      !Number.isInteger(data.cores) ||
      data.cores < 1 ||
      data.cores > 65536 ||
      data.threads > data.cores ||
      !Number.isInteger(data.memory) ||
      data.memory < 0 ||
      data.memory > 1e9 ||
      typeof data.arch !== "string" ||
      !/^[\w-]{1,32}$/.test(data.arch)
    )
      throw new Error("性能环境无效");
    for (const [key, v] of Object.entries(data.values || {})) {
      if (
        !allowed.includes(key) ||
        !Number.isFinite(v) ||
        v < 0 ||
        v > 1e12 ||
        ((key === "steal" || key.endsWith("Pressure")) && v > 100)
      )
        throw new Error("性能指标无效");
      values[key] = v;
    }
    if (!Object.keys(values).length) throw new Error("性能结果为空");
  }
  const skipped = Array.isArray(data.skipped)
    ? data.skipped
        .filter(
          (v) =>
            typeof v === "string" &&
            /^(cpu|ram|disk|net):(space|disabled|memory|unavailable)$/.test(v),
        )
        .slice(0, 4)
    : [];
  return {
    at: lease.at,
    id: lease.id,
    values,
    state: data.state,
    skipped,
    ...(data.state === "failed"
      ? {}
      : {
          profile: data.profile,
          cores: data.cores,
          threads: data.threads,
          memory: data.memory,
          arch: data.arch,
        }),
  };
}
function median(values) {
  if (!values.length) return null;
  values.sort((a, b) => a - b);
  return (
    (values[Math.floor(values.length / 2)] +
      values[Math.floor((values.length - 1) / 2)]) /
    2
  );
}
function summarize(rows, c, now, days) {
  const series = {},
    summary = {};
  const available = rows.filter((row) => row.at >= now - days * DAY);
  for (const row of available) {
    const local = new Date(row.at + M.offset(c.timezone, row.at) * 60000);
    const hour = local.getUTCHours(),
      peak = hour >= c.peakStart && hour < c.peakEnd;
    for (const [k, v] of Object.entries(row.values)) {
      const mod =
        Object.keys(modules).find((m) => modules[m].includes(k)) || "net";
      if (
        !c.modules.includes(mod) ||
        (mod === "net" &&
          (c.network === "speed"
            ? row.channel !== [c.city, c.carrier, c.family].join("/")
            : row.channel))
      )
        continue;
      const cohort =
        mod === "net"
          ? row.channel
            ? row.channel + "/" + row.basis
            : "panel-v1"
          : [
              row.arch,
              row.profile,
              mod === "cpu"
                ? row.cores + "c-" + row.threads + "t"
                : mod === "ram"
                  ? Math.max(1, Math.round(row.memory / 256)) + "x256M"
                  : "direct-qd1",
            ].join("/");
      const item = (series[k] ||= { cohort, points: [] });
      // Newest first. Don't pool across upgrades, profiles or endpoints.
      if (item.cohort === cohort)
        item.points.push({
          at: row.at,
          day: local.toISOString().slice(0, 10),
          peak,
          v,
        });
    }
  }
  for (const [k, { cohort, points }] of Object.entries(series)) {
    const values = points.map((p) => p.v);
    const slots = [false, true].map((peak) =>
      points.filter((p) => p.peak === peak).map((p) => p.v),
    );
    summary[k] = {
      cohort,
      at: points[0].at,
      mid: median(values),
      day: median(slots[0]),
      peak: median(slots[1]),
      count: points.length,
      dayCount: slots[0].length,
      peakCount: slots[1].length,
    };
  }
  return { summary, series };
}
function createPerformance(ctx, { route, auth, save }) {
  const directory = path.join(ctx.storageDir, "performance");
  fs.mkdirSync(directory, { recursive: true });
  const files = new Map(),
    cache = new Map(),
    transfers = new Map();
  function file(id) {
    if (!UUID.test(id)) throw new Error("节点无效");
    if (!files.has(id)) {
      files.set(
        id,
        jsonState(
          path.join(directory, id + ".json"),
          ctx.isMissingFile,
          () => [],
        ),
      );
      if (files.size > 512) files.delete(files.keys().next().value);
    }
    return files.get(id);
  }
  function append(uuid, row) {
    const store = file(uuid),
      after = Date.now() - 30 * DAY;
    const rows = store.read().filter((v) => v.id !== row.id && v.at >= after);
    rows.push(row);
    store.write(rows.sort((a, b) => b.at - a.at).slice(0, 1024));
    cache.delete(uuid);
  }
  function observe(s, result) {
    const c = s.perf?.config,
      o = result.options || {};
    if (
      !c?.enabled ||
      !["ok", "partial"].includes(result.data.state) ||
      c.network !== "speed" ||
      !c.modules.includes("net") ||
      !c.nodes.includes(result.nodeUuid) ||
      o.city !== c.city ||
      o.carrier !== c.carrier ||
      o.family !== c.family
    )
      return;
    const values = {};
    for (const r of result.data.runs || []) {
      if (
        !["ok", "partial"].includes(r.state) ||
        !["download", "upload"].includes(r.vpsDirection) ||
        !Number.isFinite(r.bitsPerSecond) ||
        r.bitsPerSecond < 0
      )
        continue;
      const name = r.vpsDirection === "download" ? "down" : "up";
      if (r.streams === 1) {
        values[name] = r.bitsPerSecond / 1e6;
        if (name === "down" && Number.isFinite(r.tcpRttMs))
          values.rtt = r.tcpRttMs;
        if (name === "up" && Number.isFinite(r.retransmits))
          values.retransmits = r.retransmits;
      } else if ([4, 8].includes(r.streams))
        values[name + r.streams] = r.bitsPerSecond / 1e6;
    }
    if (!Object.keys(values).length) return;
    const basis = crypto
      .createHash("sha256")
      .update(
        JSON.stringify([
          result.operation,
          result.source?.id,
          o.endpoint?.id,
          o.endpoint?.address,
          o.seconds,
          o.port,
          o.warmupSeconds,
          o.maxTrafficMiB,
        ]),
      )
      .digest("hex")
      .slice(0, 12);
    append(result.nodeUuid, {
      id: result.id,
      at: Date.parse(result.completedAt),
      channel: [c.city, c.carrier, c.family].join("/"),
      basis,
      values,
    });
  }
  function scope(s, admin) {
    const c = s.perf?.config;
    if (!c?.enabled || (!admin && !c.publish)) return [];
    const ids = new Set(c.nodes);
    return s.inventory
      .filter((n) => ids.has(n.uuid) && (admin || n.publicVisible === true))
      .map((n) => n.uuid);
  }
  function home(s, admin) {
    if (!s.perf?.config.display) return;
    const nodes = scope(s, admin);
    if (nodes.length) return { nodes, expanded: s.perf.config.expanded };
  }
  // Independent, admin-supplied single-thread reference. Only expose a matched
  // rank, never the source table. Do not guess virtual or similar SKU names.
  const reference = jsonState(
    path.join(directory, "reference.json"),
    ctx.isMissingFile,
    () => null,
  );
  const normalize = (name) => name.trim().toLowerCase().replace(/\s+/g, " ");
  route("PUT", "/performance/reference", true, (req, res) => {
    const { source, date, rows } = ctx.readBody(req);
    if (rows === null) {
      reference.write(null);
      return ctx.respond(res, 200, {});
    }
    if (
      typeof source !== "string" ||
      !source.trim() ||
      source.length > 80 ||
      !/^20\d\d-\d\d-\d\d$/.test(date) ||
      !Array.isArray(rows) ||
      rows.length < 2 ||
      rows.length > 10000
    )
      throw new Error("请填写来源、日期及 2 至 10000 个型号");
    const seen = new Set(),
      scores = [];
    for (const row of rows) {
      const model = typeof row.model === "string" && normalize(row.model);
      if (
        !model ||
        model.length > 200 ||
        seen.has(model) ||
        !Number.isFinite(row.score) ||
        row.score <= 0
      )
        throw new Error("型号重复或分数无效");
      seen.add(model);
      scores.push({ model, score: row.score });
    }
    scores.sort((a, b) => b.score - a.score);
    let rank = 1;
    const ranks = scores.map((r, i) => {
      if (i && r.score !== scores[i - 1].score) rank = i + 1;
      return [r.model, rank];
    });
    reference.write({ source, date, ranks, scores });
    ctx.respond(res, 200, { source, date, count: ranks.length });
  });
  function settings(s) {
    const ref = reference.read();
    return {
      zones: M.TIMEZONES,
      reference: ref
        ? { source: ref.source, date: ref.date, count: ref.ranks.length }
        : null,
      revision: s.perf?.revision || 0,
      config: s.perf?.config || defaults,
      nodes: s.inventory.map((n) => {
        const worker = s.workers["node:" + n.uuid],
          task = s.perf?.tasks[n.uuid];
        return {
          uuid: n.uuid,
          name: n.name,
          group: n.group,
          publicVisible: n.publicVisible === true,
          ready:
            !!worker &&
            Date.now() - worker.seenAt < 90000 &&
            worker.features?.includes("performance-v1") === true,
          phase:
            task?.lease?.until > Date.now()
              ? "running"
              : task?.manual > Date.now()
                ? "queued"
                : "idle",
          last: task?.last,
        };
      }),
    };
  }
  route("GET", "/performance/settings", true, (_req, res, s) =>
    ctx.respond(res, 200, settings(s)),
  );
  route("PUT", "/performance/settings", true, (req, res, s) => {
    const body = ctx.readBody(req);
    if (body.revision !== (s.perf?.revision || 0))
      throw new Error("设置已变更，请刷新后重试");
    const c = config(body.config, s.inventory),
      tasks = {};
    const due =
      c.scheduled && activeModules(c).length
        ? M.next({ type: "daily", ...c })
        : 0;
    for (const id of c.nodes) {
      const previous = s.perf?.tasks[id];
      tasks[id] = {
        due,
        last: previous?.last,
        cooldown: previous?.cooldown,
        lease:
          c.enabled && previous?.lease?.until > Date.now()
            ? previous.lease
            : undefined,
      };
    }
    s.perf = { config: c, revision: body.revision + 1, tasks };
    cache.clear();
    save(s);
    ctx.respond(res, 200, settings(s));
  });
  route("POST", "/performance/run", true, (req, res, s) => {
    const { nodes } = ctx.readBody(req),
      valid = new Set(scope(s, true)),
      now = Date.now();
    if (
      !Array.isArray(nodes) ||
      !nodes.length ||
      nodes.some((id) => !valid.has(id))
    )
      throw new Error("请先保存检测范围");
    const c = s.perf.config;
    if (!activeModules(c).length)
      throw new Error("已选择复用三网测速，请在网络检测中运行相应方案");
    let queued = 0;
    for (const id of new Set(nodes)) {
      const task = s.perf.tasks[id];
      if (task.lease?.until > now || task.manual > now || task.cooldown > now)
        continue;
      task.manual = now + 600000;
      queued++;
    }
    save(s);
    ctx.respond(res, 200, { queued });
  });
  function activeModules(c) {
    return c.modules.filter((m) => m !== "net" || c.network === "panel");
  }
  function claim(s, w) {
    const p = s.perf,
      t = p?.tasks[w.id],
      now = Date.now();
    if (
      w.role !== "node" ||
      !p?.config.enabled ||
      !t ||
      t.lease?.until > now ||
      t.cooldown > now ||
      !(t.manual > now || (t.due && t.due <= now)) ||
      !s.workers[w.key]?.features?.includes("performance-v1")
    )
      return null;
    const c = p.config,
      modules = activeModules(c);
    if (!modules.length || !s.inventory.some((n) => n.uuid === w.id))
      return null;
    const due = t.due;
    if (due && due <= now) t.due = M.next({ type: "daily", ...c }, now);
    if (!(t.manual > now) && now - due > 600000) {
      save(s);
      return null;
    }
    delete t.manual;
    t.cooldown = now + 60000;
    t.lease = {
      id: crypto.randomUUID(),
      at: now,
      until: now + 180000,
      modules,
    };
    save(s);
    return {
      id: t.lease.id,
      operation: "performance",
      options: {
        modules,
        profile: c.light.includes(w.id) ? "light" : "standard",
        linkAccepted: c.linkAccepted,
        diskAccepted: c.diskAccepted,
      },
    };
  }
  function active(s, w) {
    const lease =
      w.role === "node" && s.perf?.config.enabled && s.perf.tasks[w.id]?.lease;
    return lease?.until > Date.now() ? lease : null;
  }
  route("POST", "/workers/node/:id/performance-link", false, (req, res, s) => {
    const w = auth(req, res, s);
    if (!w) return;
    const lease = active(s, w),
      body = ctx.readBody(req);
    if (
      !lease ||
      body.id !== lease.id ||
      !lease.modules.includes("net") ||
      !["rtt", "up", "down"].includes(body.mode)
    )
      return ctx.respond(res, 409, { error: "无有效链路任务" });
    const count = transfers.get(lease.id) || 0;
    if (count >= 5)
      return ctx.respond(res, 429, { error: "本轮传输次数已用完" });
    transfers.set(lease.id, count + 1);
    if (transfers.size > 2048) transfers.delete(transfers.keys().next().value);
    ctx.respond(
      res,
      200,
      body.mode === "down"
        ? { payload: crypto.randomBytes(49152).toString("base64") }
        : { bytes: body.payload?.length || 0 },
    );
  });
  function complete(s, w, body, res) {
    const lease = active(s, w);
    if (s.perf?.tasks[w.id]?.last?.id === body.id && UUID.test(body.id))
      return ctx.respond(res, 200, { ok: true, replay: true });
    if (!lease || lease.id !== body.id)
      return ctx.respond(res, 409, { error: "性能任务已结束" });
    const row = validateSample(body.data, lease);
    append(w.id, row);
    const t = s.perf.tasks[w.id];
    t.last = {
      id: row.id,
      at: row.at,
      state: row.state,
      skipped: row.skipped,
      profile: row.profile,
    };
    delete t.lease;
    transfers.delete(body.id);
    save(s);
    ctx.respond(res, 200, { ok: true });
  }
  for (const admin of [true, false]) {
    const base = admin ? "/performance" : "/public/performance";
    route("GET", base, admin, (req, res, s) => {
      const c = s.perf?.config || defaults,
        days = /[?&]days=30(?:&|$)/.test(req.url) ? 30 : 7;
      const now = Date.now(),
        nodes = {};
      const ref = reference.read(),
        ranks = new Map(ref?.ranks || []);
      const models = new Map(
        s.inventory.map((n) => [n.uuid, normalize(n.cpuModel || "")]),
      );
      for (const id of scope(s, admin)) {
        let entry = cache.get(id);
        if (!entry || entry.days !== days || now - entry.at >= 60000) {
          const rows = file(id).read();
          const info = rows.find((v) => v.profile && v.at >= now - days * DAY);
          entry = {
            days,
            at: now,
            summary: summarize(rows, c, now, days).summary,
            profile: info?.profile,
            threads: info?.threads,
          };
          cache.set(id, entry);
        }
        const model = models.get(id);
        const rank = /^(qemu|virtual|common kvm|kvm |unknown|generic)/i.test(
          model,
        )
          ? undefined
          : ranks.get(model);
        nodes[id] = {
          metrics: entry.summary,
          profile: entry.profile,
          threads: entry.threads,
          reference: rank
            ? { rank, total: ranks.size, source: ref.source, date: ref.date }
            : undefined,
        };
      }
      const { timezone, peakStart, peakEnd, network, city, carrier, family } =
        c;
      ctx.respond(res, 200, {
        nodes,
        timezone,
        peakStart,
        peakEnd,
        network,
        city,
        carrier,
        family,
      });
    });
    route("GET", base + "/:id/history", admin, (req, res, s) => {
      const id = String(req.url).split("?")[0].split("/").slice(-2)[0];
      if (!scope(s, admin).includes(id))
        return ctx.respond(res, 404, { error: "未启用性能观测或未公开此节点" });
      const rows = file(id).read();
      const { series } = summarize(rows, s.perf.config, Date.now(), 30);
      const ref = admin ? reference.read() : null,
        model = normalize(
          s.inventory.find((n) => n.uuid === id)?.cpuModel || "",
        );
      const index = ref?.scores?.findIndex((r) => r.model === model) ?? -1;
      const neighbors =
        index < 0
          ? undefined
          : ref.scores
              .slice(Math.max(0, index - 2), index + 3)
              .map((row, i) => ({
                ...row,
                rank: ref.ranks[Math.max(0, index - 2) + i][1],
                current: row.model === model,
              }));
      ctx.respond(res, 200, {
        series,
        neighbors,
        last: admin ? s.perf.tasks[id]?.last : undefined,
      });
    });
  }
  return { claim, active, complete, observe, home };
}
module.exports = {
  createPerformance,
  summarize,
  validateSample,
  config,
  defaults,
};
