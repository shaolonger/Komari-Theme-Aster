export const hqLabels = {
  total: "综合",
  single: "CPU 单核",
  multi: "CPU 多核",
  cpu: "CPU",
  memory: "内存",
  disk: "磁盘",
  gpu: "GPU",
};
export type HardwareKey = keyof typeof hqLabels;
export type ScoreKey = Exclude<HardwareKey, "single" | "multi">;
export type Hardware = {
  at: number;
  partial?: boolean;
  version?: string;
  mode: "standard" | "deep";
  scores: Partial<Record<ScoreKey, number>>;
  pct: Partial<Record<ScoreKey, number>>;
  sysbench?: number;
  single?: number;
  multi?: number;
  cores?: number;
  latency?: number;
  iops?: number;
  compute?: number;
};
export type HardwareDetails = Hardware & {
  io?: (number | null)[][];
  threads?: number;
  mhz?: number;
  read?: number;
  write?: number;
  balloon?: boolean;
  ksm?: boolean;
  bytes?: number;
  gpuCount?: number;
  driver?: boolean;
  features?: string[];
  model?: string;
  l3?: string;
  memory?: string;
  gpu?: string;
  os?: string;
  vm?: string;
  url?: string;
};
export const hqKeys = Object.keys(hqLabels) as HardwareKey[];
export const components = (h: Hardware): ScoreKey[] =>
  h.scores.gpu == null
    ? ["cpu", "memory", "disk"]
    : ["cpu", "gpu", "memory", "disk"];
export const score = (h: Hardware, k: HardwareKey) =>
  k === "single" || k === "multi" ? h[k] : h.scores[k];
export const incomplete = (h: Hardware) =>
  !!h.partial || components(h).some((k) => h.scores[k] == null);
export function fraction(h: Hardware, k: HardwareKey) {
  if (k === "single" || k === "multi") return "GB5";
  if (k === "total" && incomplete(h)) return "部分实测";
  const p = h.pct[k];
  return p == null ? "暂无分位" : "分位 " + p + "%";
}
export const hqPath = (id: string, k: HardwareKey = "total") =>
  "/instance/" + encodeURIComponent(id) + "?focus=performance&metric=hq-" + k;
export function comparable(a: Hardware, b: Hardware, k: HardwareKey) {
  return (
    a.version === b.version &&
    a.mode === b.mode &&
    (k !== "total" ||
      (incomplete(a) === incomplete(b) &&
        components(a).join() === components(b).join() &&
        components(a).every(
          (key) => (a.scores[key] != null) === (b.scores[key] != null),
        )))
  );
}
