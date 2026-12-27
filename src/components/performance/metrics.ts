export const groups = {
  cpu: "CPU",
  ram: "内存",
  disk: "磁盘",
  net: "网络",
} as const;
export type Group = keyof typeof groups;
export const measures = {
  single: ["cpu", "单线程压缩", "MB/s"],
  multi: ["cpu", "并发压缩", "MB/s"],
  sustained: ["cpu", "连续三轮", "MB/s"],
  steal: ["cpu", "CPU 被抢占", "%"],
  cpuPressure: ["cpu", "CPU 等待压力", "%"],
  copy: ["ram", "内存复制", "GB/s"],
  readMem: ["ram", "顺序扫描", "GB/s"],
  writeMem: ["ram", "顺序填充", "GB/s"],
  access: ["ram", "随机索引耗时", "ns"],
  memoryPressure: ["ram", "内存压力", "%"],
  swapPages: ["ram", "交换页数", "页"],
  randRead: ["disk", "4K 随机读", "IOPS"],
  randWrite: ["disk", "4K 随机写", "IOPS"],
  seqRead: ["disk", "顺序读", "MB/s"],
  seqWrite: ["disk", "顺序写", "MB/s"],
  randReadAvg: ["disk", "随机读均时", "ms"],
  randWriteAvg: ["disk", "随机写均时", "ms"],
  randReadP99: ["disk", "随机读 P99", "ms"],
  randWriteP99: ["disk", "随机写 P99", "ms"],
  ioPressure: ["disk", "I/O 压力", "%"],
  down: ["net", "下行", "Mbps"],
  up: ["net", "上行", "Mbps"],
  down4: ["net", "下行 · 4 流", "Mbps"],
  up4: ["net", "上行 · 4 流", "Mbps"],
  down8: ["net", "下行 · 8 流", "Mbps"],
  up8: ["net", "上行 · 8 流", "Mbps"],
  rtt: ["net", "往返耗时", "ms"],
  jitter: ["net", "往返极差", "ms"],
  retransmits: ["net", "重传", "次"],
} as const;
export type Metric = keyof typeof measures;
export const keys = Object.keys(measures) as Metric[];
export const primary: Metric[] = ["multi", "copy", "randRead", "down"];
export type Stats = {
  at: number;
  cohort: string;
  mid: number;
  day: number | null;
  peak: number | null;
  count: number;
  dayCount: number;
  peakCount: number;
};
export type NodeSummary = {
  metrics: Partial<Record<Metric, Stats>>;
  profile?: "light" | "standard";
  threads?: number;
  reference?: { rank: number; total: number; source: string; date: string };
};
export type Overview = {
  nodes: Record<string, NodeSummary>;
  peakStart: number;
  peakEnd: number;
  timezone: string;
  network: "panel" | "speed";
  city: string;
  carrier: string;
  family: string;
};
export type Point = { at: number; v: number; day: string; peak: boolean };
export type Result = {
  state: string;
  at: number;
  skipped: string[];
  profile?: string;
};
export type History = {
  neighbors?: {
    model: string;
    rank: number;
    score: number;
    current: boolean;
  }[];
  series: Partial<Record<Metric, { cohort: string; points: Point[] }>>;
  last?: Result;
};
export const lower = (m: Metric) =>
  ["ms", "ns", "%", "页", "次"].includes(measures[m][2]);
export function fmt(v?: number | null) {
  if (v == null) return "—";
  return v.toLocaleString("zh-CN", {
    maximumFractionDigits:
      v >= 1000 ? 0 : v >= 100 ? 1 : v > 0 && v < 0.1 ? 4 : 2,
  });
}
export function delta(s?: Stats) {
  return s?.day && s.peak != null ? (s.peak / s.day - 1) * 100 : null;
}
export const change = (s?: Stats) => {
  const d = delta(s);
  return d == null ? "—" : (d > 0 ? "+" : "") + fmt(d) + "%";
};
export function channel(d: Overview) {
  return d.network === "speed"
    ? [d.city, d.carrier, "IPv" + d.family].join(" ")
    : "面板短传";
}
export type Sort = "mid" | "peak" | "stability" | "value";
export function compare(
  d: Overview,
  m: Metric,
  sort: Sort = "mid",
  prices?: Map<string, number>,
) {
  const rows: {
    id: string;
    value: number;
    stats: Stats;
    rank: number;
    total: number;
  }[] = [];
  for (const [id, node] of Object.entries(d.nodes)) {
    const stats = node.metrics[m];
    if (!stats) continue;
    const price = prices?.get(id),
      diff = delta(stats);
    const value =
      sort === "value"
        ? price && price > 0 && !lower(m)
          ? stats.mid / price
          : null
        : sort === "stability"
          ? diff == null || stats.dayCount < 2 || stats.peakCount < 2
            ? null
            : Math.abs(diff)
          : stats[sort];
    if (value != null) rows.push({ id, value, stats, rank: 0, total: 0 });
  }
  const asc = lower(m) || sort === "stability";
  rows.sort(
    (a, b) =>
      a.stats.cohort.localeCompare(b.stats.cohort) ||
      (asc ? a.value - b.value : b.value - a.value) ||
      a.id.localeCompare(b.id),
  );
  for (let start = 0; start < rows.length; ) {
    let end = start + 1;
    while (
      end < rows.length &&
      rows[end].stats.cohort === rows[start].stats.cohort
    )
      end++;
    for (let i = start; i < end; i++) {
      rows[i].total = end - start;
      rows[i].rank =
        i > start && rows[i - 1].value === rows[i].value
          ? rows[i - 1].rank
          : i - start + 1;
    }
    start = end;
  }
  return rows;
}
const ranks = new WeakMap<Overview, Map<Metric, Map<string, string>>>();
export function position(d: Overview, m: Metric, id: string) {
  let index = ranks.get(d);
  if (!index) {
    index = new Map();
    ranks.set(d, index);
  }
  if (!index.has(m))
    index.set(
      m,
      new Map(
        compare(d, m).map((r) => [
          r.id,
          r.total > 1 ? "第 " + r.rank + " / " + r.total : "待对比",
        ]),
      ),
    );
  return index.get(m)?.get(id) ?? "—";
}
export const details = (uuid: string, m: Metric) =>
  "/instance/" + encodeURIComponent(uuid) + "?focus=performance&metric=" + m;
export function lastState(r?: Result) {
  if (!r) return "暂无实测";
  const reasons: Record<string, string> = {
    space: "磁盘余量不足",
    memory: "内存余量不足",
    disabled: "未授权",
    unavailable: "环境不支持或执行失败",
  };
  return [
    new Date(r.at).toLocaleString(),
    r.state === "ok" ? "完成" : r.state === "partial" ? "部分完成" : "失败",
    ...r.skipped.map((v) => {
      const [m, reason] = v.split(":");
      return groups[m as Group] + " · " + reasons[reason];
    }),
  ].join(" · ");
}
