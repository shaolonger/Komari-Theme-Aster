import type { Hardware, HardwareDetails } from "./hardware";
export type Entry = {
  name: string;
  rank: number;
  score: number;
  count?: number;
};
export type Overview = {
  nodes: Record<string, { hq?: Hardware; reportId?: string }>;
};
export type ReportMeta = {
  id: string;
  at: number;
  mode: string;
  state: string;
};
export type History = {
  reports?: ReportMeta[];
  hq: HardwareDetails[];
  reference?: Entry & { total: number; date: string };
};
export function fmt(v?: number | null) {
  if (v == null) return "—";
  return v.toLocaleString("zh-CN", {
    maximumFractionDigits:
      v >= 1000 ? 0 : v >= 100 ? 1 : v > 0 && v < 0.1 ? 4 : 2,
  });
}
