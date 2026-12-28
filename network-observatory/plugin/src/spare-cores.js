// Data only. No URLs, executable code or test options are taken from snapshots.
const path = require("path");
const crypto = require("crypto");
const { jsonState } = require("./json-state.js");
const repo = "shaolonger/Komari-Theme-Aster";
const source = "https://github.com/SpareCores/sc-inspector-data";
const columns = [
  "gzip1",
  "div17",
  "div20",
  "full17",
  "full20",
  "bw64",
  "fio4k",
  "geek6",
  "geekMulti",
];
const DAY = 86400000;
function normalize(name) {
  return String(name || "")
    .replace(/\((?:R|TM)\)|[®™]/gi, "")
    .trim()
    .replace(
      /\s+(?:CPU\s+)?(?:@|T)\s*[0-9.]+\s*GHz$|\s+(?:\d+-Core )?Processor$|\s+CPU$/i,
      "",
    )
    .replace(/\s+cpu\s+/gi, " ")
    .replace(/\s+/g, " ")
    .toLowerCase();
}
function check(data) {
  const { rows, models, date, commit } = data;
  if (
    data.schema !== 1 ||
    data.source !== source ||
    data.license !== "CC BY-SA 4.0" ||
    !/^20\d\d-\d\d-\d\d$/.test(date) ||
    !Number.isFinite(Date.parse(date)) ||
    Date.parse(date) > Date.now() + DAY ||
    !/^[0-9a-f]{40}$/.test(commit) ||
    JSON.stringify(data.columns) !== JSON.stringify(columns) ||
    !Array.isArray(models) ||
    models.length < 40 ||
    models.length > 4000 ||
    models.some(
      (m) =>
        typeof m !== "string" ||
        !/^[ -~]{3,140}$/.test(m) ||
        !/\d/.test(m) ||
        /qemu|kvm|virtual|unknown|generic/i.test(m),
    ) ||
    new Set(models.map(normalize)).size !== models.length ||
    !Array.isArray(rows) ||
    rows.length < 2500 ||
    rows.length > 20000
  )
    throw new Error("参考库格式或覆盖范围异常");
  const seen = new Set();
  let valid = 0;
  for (const row of rows) {
    if (
      !Array.isArray(row) ||
      row.length !== columns.length + 2 ||
      typeof row[0] !== "string" ||
      !/^[ -~]{3,160}$/.test(row[0]) ||
      !Number.isInteger(row[1]) ||
      row[1] < -1 ||
      row[1] >= models.length ||
      row.some((v, i) => i >= 2 && (!Number.isFinite(v) || v < 0 || v >= 1e10))
    )
      throw new Error("参考库记录无效");
    const key = row[0] + "\n" + row[1];
    if (seen.has(key)) throw new Error("参考库记录重复");
    seen.add(key);
    if (row[2] > 0) valid++;
  }
  if (valid < 2500) throw new Error("缺少单核有效样本");
  return data;
}
function ranked(items) {
  items.sort((a, b) => b.score - a.score);
  let rank = 1;
  items.forEach((v, i) => {
    if (i && v.score !== items[i - 1].score) rank = i + 1;
    v.rank = rank;
  });
  return items;
}
// Scores are sorted descending. Keep both bounds so ties count neither as
// faster instances nor as instances strictly outperformed by this VPS.
function placement(list, score) {
  if (!list.length || !Number.isFinite(score) || score <= 0) return;
  let lo = 0,
    hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (list[mid].score > score) lo = mid + 1;
    else hi = mid;
  }
  const ahead = lo;
  hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (list[mid].score >= score) lo = mid + 1;
    else hi = mid;
  }
  return {
    ahead,
    below: list.length - lo,
    total: list.length,
    // Retain top for themes up to 1.51.0.
    top: Math.min(100, Math.max(1, Math.ceil((100 * ahead) / list.length))),
  };
}
function indexData(data) {
  const { rows, models, date, commit } = data;
  const counts = {},
    buckets = models.map(() => []);
  for (const row of rows) {
    if (row[1] >= 0 && row[2]) buckets[row[1]].push(row[2]);
  }
  const modelList = ranked(
    buckets.flatMap((values, i) => {
      if (!values.length) return [];
      values.sort((a, b) => a - b);
      const n = values.length;
      return [
        {
          name: models[i],
          score: (values[n >> 1] + values[(n - 1) >> 1]) / 2,
          count: n,
        },
      ];
    }),
  );
  const lookup = new Map(modelList.map((r, i) => [normalize(r.name), i]));
  const info = {
    source: "Spare Cores",
    date,
    commit,
    count: modelList.length,
    instances: rows.length,
    counts,
  };
  const boards = new Map([["model", modelList]]);
  function list(key) {
    const col = columns.indexOf(key) + 2;
    if (!boards.has(key) && col >= 2) {
      boards.set(
        key,
        ranked(
          rows
            .filter((r) => r[col] > 0)
            .map((r) => ({ name: r[0], model: models[r[1]], score: r[col] })),
        ),
      );
    }
    return boards.get(key);
  }
  function model(name) {
    const i = lookup.get(normalize(name));
    if (i == null) return;
    const item = modelList[i];
    return { ...item, source: info.source, date, total: modelList.length };
  }
  function neighbors(name) {
    const i = lookup.get(normalize(name));
    if (i == null) return;
    return modelList
      .slice(Math.max(0, i - 2), i + 3)
      .map((v) => ({ ...v, model: v.name, current: v === modelList[i] }));
  }
  function compare(metrics) {
    const ranks = {};
    for (const key of columns) {
      if (metrics[key]) {
        const rank = placement(list(key), metrics[key].mid);
        if (rank)
          ranks[key] = key === "fio4k" ? { ...rank, estimated: true } : rank;
      }
    }
    return ranks;
  }
  function distribution(key) {
    const all = list(key);
    if (!all?.length) return;
    const max = all[0].score,
      bins = Array(32).fill(0);
    for (const { score } of all)
      bins[Math.min(31, Math.floor((score / max) * 32))]++;
    return { max, bins };
  }
  function stats() {
    if (!counts.gzip1)
      columns.forEach((k, i) => {
        counts[k] = rows.reduce((n, r) => n + (r[i + 2] > 0 ? 1 : 0), 0);
      });
    return info;
  }
  return { data, model, neighbors, compare, distribution, stats, list };
}
async function download(fetcher, previous) {
  const controller = new AbortController(),
    timer = setTimeout(() => controller.abort(), 11000);
  async function read(url, limit) {
    const r = await fetcher(url, {
      redirect: "error",
      signal: controller.signal,
      headers: { "User-Agent": "Aster-Spare-Cores" },
    });
    if (!r.ok) throw new Error("GitHub HTTP " + r.status);
    const text = await r.text();
    if (text.length > limit) throw new Error("参考库超出大小限制");
    return text;
  }
  try {
    // GitHub verifies the bot signature. Bind both the immutable file path and
    // the expected SHA-256 to that verified commit, never to a mutable URL.
    const [head] = JSON.parse(
      await read(
        "https://api.github.com/repos/" +
          repo +
          "/commits?sha=performance-data&per_page=1",
        64000,
      ),
    );
    const hash = /^Spare Cores SHA256 ([a-f0-9]{64})$/.exec(
      head?.commit?.message || "",
    )?.[1];
    if (
      !hash ||
      head.author?.login !== "github-actions[bot]" ||
      head.commit.verification?.verified !== true ||
      !/^[0-9a-f]{40}$/.test(head.sha)
    )
      throw new Error("未通过 GitHub 发布签名检查");
    if (previous === hash) return null;
    const raw = await read(
      "https://raw.githubusercontent.com/" +
        repo +
        "/" +
        head.sha +
        "/spare-cores.json",
      1500000,
    );
    if (crypto.createHash("sha256").update(raw).digest("hex") !== hash)
      throw new Error("参考库 SHA-256 不匹配");
    return { data: check(JSON.parse(raw)), hash };
  } finally {
    clearTimeout(timer);
  }
}
function createReference(directory, ctx) {
  const local = jsonState(
    path.join(directory, "spare-cores-v1.json"),
    ctx.isMissingFile,
    () => null,
  );
  const status = jsonState(
    path.join(directory, "reference-status.json"),
    ctx.isMissingFile,
    () => ({}),
  );
  let live, inFlight, report;
  function current() {
    if (!live) {
      const seed = require("./spare-cores.json");
      let data = seed;
      try {
        const cached = local.read();
        if (
          cached &&
          cached.data.date >= seed.date &&
          crypto
            .createHash("sha256")
            .update(JSON.stringify(cached.data))
            .digest("hex") === cached.checksum
        )
          data = check(cached.data);
      } catch {
        /* A damaged cache must not prevent local measurements. */
      }
      live = indexData(data);
    }
    return live;
  }
  function state() {
    if (!report) {
      try {
        report = status.read();
      } catch {
        report = {};
      }
    }
    return report;
  }
  async function sync(force = false) {
    if (inFlight) return inFlight;
    const now = Date.now(),
      last = state();
    if (
      !force &&
      last.checkedAt &&
      now - last.checkedAt < (last.error ? 3600000 : DAY)
    )
      return;
    if (force && last.checkedAt && now - last.checkedAt < 30000) return last;
    inFlight = (async () => {
      try {
        const old = current().data;
        const next = await download(
          ctx.referenceFetch || ((...args) => fetch(...args)),
          last.commit === old.commit ? last.hash : null,
        );
        if (next) {
          if (
            next.data.date < old.date ||
            next.data.rows.length < old.rows.length * 0.8
          )
            throw new Error("上游快照回退或样本骤减");
          const candidate = indexData(next.data);
          local.write({
            data: next.data,
            checksum: crypto
              .createHash("sha256")
              .update(JSON.stringify(next.data))
              .digest("hex"),
          });
          live = candidate;
        }
        report = {
          checkedAt: now,
          commit: current().data.commit,
          hash: next?.hash || last.hash,
        };
      } catch (e) {
        report = {
          ...last,
          checkedAt: now,
          error: String(e.message || e).slice(0, 120),
        };
      }
      status.write(report);
      return report;
    })();
    try {
      return await inFlight;
    } finally {
      inFlight = null;
    }
  }
  return {
    current,
    sync,
    info: () => ({
      ...current().stats(),
      checkedAt: state().checkedAt,
      error: state().error,
    }),
  };
}
module.exports = {
  columns,
  createReference,
  normalize,
  check,
  placement,
  indexData,
  download,
};
