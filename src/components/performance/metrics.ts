export const groups = {
  cpu: "CPU",
  ram: "内存",
  disk: "磁盘",
  net: "网络",
} as const;
export type Group = keyof typeof groups;
export const measures = {
  gzip1: ["cpu", "单核 Gzip", "MB/s"],
  div20: ["cpu", "单核 div16 · 0.20.01", "ops/s"],
  div17: ["cpu", "单核 div16 · 0.17.08", "ops/s"],
  geek6: ["cpu", "单核 Geekbench 6.7.1", "分"],
  full20: ["cpu", "多核 div16 · 0.20.01", "ops/s"],
  full17: ["cpu", "多核 div16 · 0.17.08", "ops/s"],
  geekMulti: ["cpu", "多核 Geekbench 6.7.1", "分"],
  single: ["cpu", "单核 zlib", "MB/s"],
  multi: ["cpu", "并发压缩", "MB/s"],
  sustained: ["cpu", "连续三轮", "MB/s"],
  steal: ["cpu", "CPU 被抢占", "%"],
  cpuPressure: ["cpu", "CPU 等待压力", "%"],
  bw64: ["ram", "64 MiB 读取", "GB/s"],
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
export const primary: Metric[] = ["gzip1", "bw64", "randRead", "down"];
export type Stats = {
  at: number;
  basis: string;
  mid: number;
  day: number | null;
  peak: number | null;
  count: number;
  dayCount: number;
  peakCount: number;
};
export type Rank = { ahead: number; total: number; top: number };
export type Reference = {
  date: string;
  source: string;
  commit: string;
  count: number;
  instances: number;
  counts: Record<string, number>;
  checkedAt?: number;
  error?: string;
};
export type Entry = {
  name: string;
  model?: string;
  rank: number;
  score: number;
  count?: number;
};
export type NodeSummary = {
  ranks?: Partial<Record<Metric, Rank>>;
  metrics: Partial<Record<Metric, Stats>>;
  profile?: "light" | "standard";
  threads?: number;
  reference?: Entry & { total: number; source: string; date: string };
};
export type Overview = {
  reference?: Reference;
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
  commit?: string;
  distributions?: Partial<Record<Metric, { max: number; bins: number[] }>>;
  neighbors?: {
    model: string;
    rank: number;
    score: number;
    current: boolean;
  }[];
  series: Partial<Record<Metric, { basis: string; points: Point[] }>>;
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
export function headline(node: NodeSummary): Metric[] {
  const first = (list: Metric[]) =>
    list.find((k) => node.metrics[k]) ?? list[0];
  return [
    first(["gzip1", "div20", "div17", "geek6", "single"]),
    first(["bw64", "copy"]),
    "randRead",
    "down",
  ];
}
export function percentile(r?: Rank) {
  return r ? "前 " + r.top + "%" : "—";
}
export function rankTone(r?: Rank) {
  if (!r) return "none";
  return r.top <= 5
    ? "best"
    : r.top <= 15
      ? "great"
      : r.top <= 30
        ? "good"
        : r.top <= 50
          ? "mid"
          : r.top <= 75
            ? "fair"
            : "low";
}
export const ladderMetrics = [
  "gzip1",
  "model",
  "div20",
  "div17",
  "full20",
  "full17",
  "geek6",
  "geekMulti",
  "bw64",
  "fio4k",
] as const;
export type LadderKey = (typeof ladderMetrics)[number];
export function ladderKey(metric?: string | null): LadderKey {
  return (
    ladderMetrics.find((key) => key === metric) ??
    (metric === "copy" ? "bw64" : metric === "randRead" ? "fio4k" : "gzip1")
  );
}
export const details = (uuid: string, m: Metric) =>
  "/instance/" + encodeURIComponent(uuid) + "?focus=performance&metric=" + m;
export function lastState(r?: Result) {
  if (!r) return "暂无实测";
  const reasons: Record<string, string> = {
    space: "磁盘余量不足",
    memory: "内存余量不足",
    disabled: "未授权",
    unavailable: "缺少测试工具或执行失败",
    version: "工具版本或测试条件不匹配",
    input: "测试文本下载或校验失败",
    light: "轻量模式跳过",
    cores: "超过 4 核并发上限",
  };
  return [
    new Date(r.at).toLocaleString(),
    r.state === "ok" ? "完成" : r.state === "partial" ? "部分完成" : "失败",
    ...r.skipped.map((v) => {
      const [m, reason] = v.split(":");
      const extra: Record<string, string> = {
        gzip: "Gzip",
        geek: "Geekbench",
        stress: "stress-ng",
        bw: "bw_mem",
      };
      return (groups[m as Group] || extra[m] || m) + " · " + reasons[reason];
    }),
  ].join(" · ");
}
