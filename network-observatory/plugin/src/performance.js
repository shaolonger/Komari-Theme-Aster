// Dedicated HQ scheduler. Only explicitly saved hardware plans can start a run.
// Prior releases' lightweight plans, queued requests and reports are inert.
const fs = require("fs"),
  path = require("path"),
  crypto = require("crypto");
const { UUID } = require("./model.js");
const M = require("./native-model.js");
const { createReference } = require("./spare-cores.js");
const { hardwareStore } = require("./hardware.js");
const OP = "hardware-quality";
const HQ_TOOLS = ["bash", "curl", "jq", "bc", "sysbench", "fio", "geekbench5"];
const defaults = {
  enabled: false,
  display: false,
  expanded: false,
  publish: false,
  autoUpdate: true,
  manualTools: [],
  plans: [],
};
function state(s) {
  return s.perf?.source === OP
    ? s.perf
    : { config: defaults, tasks: {}, revision: s.perf?.revision || 0 };
}
function config(input, inventory, previous = []) {
  const c = { ...defaults, plans: [] };
  for (const k of ["enabled", "display", "expanded", "publish", "autoUpdate"])
    c[k] = input[k] === true;
  if (!Array.isArray(input.plans) || input.plans.length > 64)
    throw new Error("请在新版性能观测中配置 HQ 方案，最多 64 个");
  if (input.manualTools !== undefined) {
    if (
      !Array.isArray(input.manualTools) ||
      input.manualTools.some((id) => typeof id !== "string" || !UUID.test(id))
    )
      throw new Error("无效的手动维护节点");
    c.manualTools = [...new Set(input.manualTools)];
  }
  const ids = new Set();
  for (const plan of input.plans) {
    const { name, mode, timing, clients, groups, timeoutMinutes } = plan;
    if (
      typeof name !== "string" ||
      !name.trim() ||
      name.length > 80 ||
      !["standard", "deep"].includes(mode) ||
      ![30, 60, 90, 120, 150, 180].includes(timeoutMinutes) ||
      timing?.type !== "rules"
    )
      throw new Error("请填写有效的 HQ 方案名称、档位、超时和定时规则");
    // A temporarily empty group or removed VPS must not prevent pausing
    // an existing plan. Only a current inventory entry may be added.
    const saved = previous.find((p) => p.id === plan.id);
    if (
      !Array.isArray(clients) ||
      !Array.isArray(groups) ||
      clients.some(
        (id) =>
          !saved?.clients.includes(id) && !inventory.some((n) => n.uuid === id),
      ) ||
      groups.some(
        (g) =>
          !g ||
          (!saved?.groups.includes(g) && !inventory.some((n) => n.group === g)),
      ) ||
      (!clients.length && !groups.length)
    )
      throw new Error("请为每个 HQ 方案选择有效的 VPS 或分组");
    const id = plan.id || crypto.randomUUID();
    if (!UUID.test(id) || ids.has(id))
      throw new Error("无效或重复的 HQ 方案标识");
    ids.add(id);
    c.plans.push({
      id,
      name: name.trim(),
      mode,
      timeoutMinutes,
      enabled: plan.enabled === true,
      prepare: plan.prepare === true,
      scheduled: plan.scheduled === true,
      clients: [...new Set(clients)],
      groups: [...new Set(groups)],
      timing: M.timing(timing, OP),
    });
  }
  return c;
}
const applies = (plan, n) =>
  plan.clients.includes(n.uuid) || plan.groups.includes(n.group);
function scope(s, admin) {
  const c = state(s).config;
  if (!c.enabled || (!admin && !c.publish)) return [];
  return s.inventory.filter(
    (n) =>
      (admin || n.publicVisible === true) && c.plans.some((p) => applies(p, n)),
  );
}
function createPerformance(ctx, { route, save }) {
  const directory = path.join(ctx.storageDir, "performance");
  fs.mkdirSync(directory, { recursive: true });
  fs.mkdirSync(path.join(directory, "hardware-quality"), { recursive: true });
  const hardware = hardwareStore(
    path.join(directory, "hardware-quality"),
    ctx.isMissingFile,
  );
  const reference = createReference(directory, ctx);
  function refresh(s) {
    const c = state(s).config;
    if (c.enabled && c.autoUpdate)
      void reference
        .sync()
        .catch((e) => console.error("Aster reference:", String(e)));
  }
  function home(s, admin) {
    const c = state(s).config;
    if (!c.display) return;
    const nodes = scope(s, admin).map((n) => n.uuid);
    if (nodes.length) return { nodes, expanded: c.expanded };
  }
  function active(s, w) {
    const lease = w.role === "node" && state(s).tasks[w.id]?.lease;
    return lease?.until > Date.now() ? lease : null;
  }
  function checkHQ(s, w) {
    const c = state(s).config;
    if (w.role !== "node" || !c.enabled) return false;
    const n = s.inventory.find((v) => v.uuid === w.id);
    return !!n && c.plans.some((plan) => plan.enabled && applies(plan, n));
  }
  function prepareHQ(s, w) {
    if (w.role !== "node" || !s.updatePolicies?.[w.key]?.enabled) return false;
    const { config: c } = state(s),
      worker = s.workers[w.key];
    if (
      !c.enabled ||
      c.manualTools?.includes(w.id) ||
      !worker?.features?.includes("hq-prepare") ||
      !HQ_TOOLS.some((t) => !worker.tools?.includes(t))
    )
      return false;
    const n = s.inventory.find((v) => v.uuid === w.id);
    return !!n && c.plans.some((p) => p.enabled && p.prepare && applies(p, n));
  }
  function prepared(s, w, message) {
    const t = state(s).tasks[w.id];
    if (t && w.role === "node")
      t.preparation = { at: Date.now(), message: M.text(message, 200) };
  }
  // Pre-1.35.1 queued tasks persisted only their 75-minute deadline.
  const requestedAt = (q) => q.requestedAt ?? q.waitUntil - 75 * 60000;
  function waiting(s, id, now) {
    const t = state(s).tasks[id],
      at = t?.preparation?.at;
    // A previous attempt (including an old runner's refusal) cannot satisfy
    // a fresh request. Give the worker a heartbeat to verify new tools.
    if (s.workers["node:" + id]?.features?.includes("hq-wakeup"))
      return (
        prepareHQ(s, { key: "node:" + id, id, role: "node" }) &&
        (!at ||
          !t.manual ||
          t.manual.until <= now ||
          at < requestedAt(t.manual) ||
          now - at < 45000)
      );
    return (
      prepareHQ(s, { key: "node:" + id, id, role: "node" }) &&
      (!at || now - at > 3600000 || now - at < 45000)
    );
  }
  function enqueue(s, id, planId, now) {
    const fast = s.workers["node:" + id]?.features?.includes("hq-wakeup");
    const waitUntil = waiting(s, id, now) ? now + (fast ? 5 : 75) * 60000 : now;
    return { planId, requestedAt: now, waitUntil, until: waitUntil + 600000 };
  }
  function wakeHQ(s, w) {
    if (w.role !== "node") return false;
    const t = state(s).tasks[w.id],
      now = Date.now();
    return (
      t?.manual?.waitUntil > now &&
      (!t.preparation || t.preparation.at < requestedAt(t.manual)) &&
      !(s.maintenance?.[w.key]?.until > now) &&
      prepareHQ(s, w)
    );
  }
  function settings(s) {
    const { config, tasks, revision } = state(s),
      now = Date.now();
    return {
      source: OP,
      revision,
      supportsPreparation: true,
      config,
      zones: M.TIMEZONES,
      reference: reference.info(),
      nodes: s.inventory.map((n) => {
        const w = s.workers["node:" + n.uuid],
          t = tasks[n.uuid],
          maintenance = s.maintenance?.["node:" + n.uuid],
          preparing = maintenance?.prepareHQ && maintenance.until > now,
          queued = t?.manual?.until > now,
          pending =
            queued && now < t.manual.waitUntil && waiting(s, n.uuid, now);
        return {
          uuid: n.uuid,
          name: n.name,
          group: n.group,
          publicVisible: n.publicVisible,
          ready: w?.features?.includes(OP) === true,
          autoUpdate: s.updatePolicies?.["node:" + n.uuid]?.enabled === true,
          canPrepare: w?.features?.includes("hq-prepare") === true,
          preparation: t?.preparation,
          waitUntil: pending ? t.manual.waitUntil : undefined,
          fastPreparation: w?.features?.includes("hq-wakeup") === true,
          maintenance:
            queued &&
            s.updates?.["node:" + n.uuid]?.state === "waiting" &&
            Date.parse(s.updates["node:" + n.uuid].at) >= requestedAt(t.manual)
              ? s.updates["node:" + n.uuid].message
              : undefined,
          missing: HQ_TOOLS.filter((tool) => !w?.tools?.includes(tool)),
          online: !!w && now - w.seenAt < 90000,
          phase:
            t?.lease?.until > now
              ? "running"
              : preparing
                ? "installing"
                : pending
                  ? "preparing"
                  : queued
                    ? "queued"
                    : "idle",
          last:
            t?.manual && !queued && !preparing
              ? {
                  at: t.manual.until,
                  state: "failed",
                  diagnostic:
                    "队列已超时，探测器未领取任务，请检查在线状态及占用情况",
                }
              : t?.last,
          nextAt:
            t?.due && Object.keys(t.due).length
              ? Math.min(...Object.values(t.due))
              : undefined,
        };
      }),
    };
  }
  route("GET", "/performance/settings", true, (_req, res, s) =>
    ctx.respond(res, 200, settings(s)),
  );
  route("PUT", "/performance/settings", true, (req, res, s) => {
    const b = ctx.readBody(req),
      old = state(s);
    if (b.revision !== old.revision)
      throw new Error("设置已变更，请刷新后重试");
    const c = config(b.config, s.inventory, old.config.plans),
      tasks = {};
    const unchanged = new Set(
      c.plans
        .filter((plan) =>
          old.config.plans.some(
            (p) =>
              p.id === plan.id &&
              JSON.stringify(p.timing) === JSON.stringify(plan.timing),
          ),
        )
        .map((p) => p.id),
    );
    const now = Date.now();
    for (const n of s.inventory) {
      const plans = c.plans.filter((p) => applies(p, n));
      if (!plans.length) continue;
      const t = old.tasks[n.uuid],
        due = {};
      const enabled = (p) => c.enabled && p.enabled;
      for (const p of plans)
        if (enabled(p) && p.scheduled)
          due[p.id] =
            (unchanged.has(p.id) && t?.due[p.id]) || M.next(p.timing, now);
      tasks[n.uuid] = {
        due,
        last: t?.last,
        cooldown: t?.cooldown,
        preparation: t?.preparation,
        manual: plans.some((p) => enabled(p) && p.id === t?.manual?.planId)
          ? t.manual
          : undefined,
        lease: plans.some((p) => enabled(p) && p.id === t?.lease?.planId)
          ? t.lease
          : undefined,
      };
    }
    s.perf = { source: OP, config: c, revision: old.revision + 1, tasks };
    save(s);
    ctx.respond(res, 200, settings(s));
  });
  route("POST", "/performance/run", true, (req, res, s) => {
    const { planId, nodes, revision } = ctx.readBody(req),
      p = state(s);
    const plan = p.config.plans.find((v) => v.id === planId);
    if (!p.config.enabled || !plan?.enabled || revision !== p.revision)
      throw new Error("请先保存并启用 HQ 方案");
    const targets = M.members(plan, s.inventory);
    if (
      !Array.isArray(nodes) ||
      !nodes.length ||
      nodes.some((id) => !targets.includes(id))
    )
      throw new Error("请选择方案中的 VPS");
    const now = Date.now();
    let queued = 0;
    for (const id of new Set(nodes)) {
      if (!s.workers["node:" + id]?.features?.includes(OP)) continue;
      const t = (p.tasks[id] ||= { due: {} });
      if (t.lease?.until > now || t.manual?.until > now || t.cooldown > now)
        continue;
      t.manual = enqueue(s, id, planId, now);
      queued++;
    }
    if (queued) save(s);
    ctx.respond(res, 200, { queued });
  });
  function claim(s, w) {
    const p = state(s),
      c = p.config,
      now = Date.now();
    if (
      w.role !== "node" ||
      !c.enabled ||
      !s.workers[w.key]?.features?.includes(OP) ||
      active(s, w)
    )
      return null;
    const n = s.inventory.find((v) => v.uuid === w.id);
    if (!n) return null;
    const plans = c.plans.filter((plan) => plan.enabled && applies(plan, n));
    if (!plans.length) return null;
    const t = (p.tasks[w.id] ||= { due: {} });
    if (t.cooldown > now) return null;
    let chosen = plans.find(
      (v) => t.manual?.until > now && v.id === t.manual.planId,
    );
    let changed = false;
    for (const plan of plans) {
      if (!plan.scheduled) continue;
      const due = t.due[plan.id];
      if (!due || due <= now) {
        t.due[plan.id] = M.next(plan.timing, now);
        changed = true;
        if (!chosen && due && now - due <= 600000) chosen = plan;
      }
    }
    if (!chosen) {
      if (changed) save(s);
      return null;
    }
    // Keep the due run while the updater is preparing this node.
    // Bound the wait even if another identity blocks host maintenance.
    if (
      waiting(s, w.id, now) &&
      (!t.manual || t.manual.until <= now || now < t.manual.waitUntil)
    ) {
      if (!t.manual || t.manual.until <= now) {
        t.manual = enqueue(s, w.id, chosen.id, now);
        changed = true;
      }
      if (changed) save(s);
      return null;
    }
    delete t.manual;
    t.cooldown = now + 60000;
    t.lease = {
      id: crypto.randomUUID(),
      planId: chosen.id,
      mode: chosen.mode,
      until: now + (chosen.timeoutMinutes + 2) * 60000,
    };
    save(s);
    return {
      id: t.lease.id,
      operation: OP,
      options: { mode: chosen.mode, timeoutMinutes: chosen.timeoutMinutes },
    };
  }
  function complete(s, w, body, res) {
    const t = state(s).tasks[w.id],
      lease = active(s, w);
    if (w.role === "node" && t?.last?.id === body.id && UUID.test(body.id))
      return ctx.respond(res, 200, { ok: true, replay: true });
    if (!lease || lease.id !== body.id)
      return ctx.respond(res, 409, { error: "HQ 任务已结束" });
    const data = body.data;
    const ok = hardware.record({
      id: lease.id,
      nodeUuid: w.id,
      completedAt: new Date().toISOString(),
      mode: lease.mode,
      data,
    });
    t.last = {
      id: lease.id,
      at: Date.now(),
      state: ok ? data.state : "failed",
      diagnostic:
        typeof data.diagnostic === "string"
          ? data.diagnostic.slice(0, 300)
          : ok
            ? ""
            : "未取得有效的 HQ 加权成绩",
    };
    delete t.lease;
    save(s);
    return ctx.respond(res, 200, { ok: true });
  }
  for (const admin of [true, false]) {
    const base = admin ? "/performance" : "/public/performance";
    route("GET", base, admin, (_req, res, s) => {
      const nodes = {};
      for (const n of scope(s, admin))
        nodes[n.uuid] = { hq: hardware.latest(n.uuid) };
      ctx.respond(res, 200, { source: OP, nodes });
    });
    route("GET", base + "/:id/history", admin, (req, res, s) => {
      const id = String(req.url).split("?")[0].split("/").slice(-2)[0];
      const n = scope(s, admin).find((v) => v.uuid === id);
      if (!n) return ctx.respond(res, 404, { error: "未启用或未公开此节点" });
      ctx.respond(res, 200, {
        source: OP,
        hq: hardware.history(id, admin),
        reference: reference.current().model(n.cpuModel),
      });
    });
    route("GET", base + "/ladder", admin, (_req, res, s) => {
      if (!scope(s, admin).length)
        return ctx.respond(res, 404, { error: "暂无公开榜单" });
      const ref = reference.current();
      ctx.respond(res, 200, { ...ref.stats(), items: ref.models });
    });
  }
  return {
    claim,
    active,
    complete,
    home,
    refresh,
    checkHQ,
    wakeHQ,
    prepareHQ,
    prepared,
  };
}
module.exports = { createPerformance, config, defaults };
