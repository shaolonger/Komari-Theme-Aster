import { describe, expect, it } from "vitest";
import {
  delta,
  lastState,
  headline,
  ladderKey,
  percentile,
  rankSummary,
  rankTone,
} from "./metrics";
const stats = {
  basis: "test",
  at: 1,
  mid: 30,
  peak: 50,
  day: 100,
  count: 6,
  dayCount: 3,
  peakCount: 3,
};
describe("external performance references", () => {
  it("prefers a standard single-thread sample and keeps historical throughput separate", () => {
    expect(
      headline({
        metrics: { single: stats, multi: stats, gzip1: stats, bw64: stats },
      }),
    ).toEqual(["gzip1", "bw64", "randRead"]);
    expect(headline({ metrics: { single: stats, multi: stats } })[0]).toBe(
      "single",
    );
    expect(headline({ metrics: { multi: stats } })[0]).toBe("gzip1");
    expect(ladderKey("randRead")).toBe("fio4k");
    expect(ladderKey("multi")).toBe("gzip1");
  });
  it("prefers fio and ignores historical link results", () => {
    const node = {
      metrics: { copy: stats, randRead: stats, fio4k: stats, down: stats },
    };
    expect(headline(node)).toEqual(["gzip1", "copy", "fio4k"]);
    expect(percentile({ total: 10, ahead: 2, below: 8, estimated: true })).toBe(
      "约超 80%",
    );
    expect(
      lastState({ at: 0, state: "partial", skipped: ["fio:light"] }),
    ).toContain("fio · 轻量模式");
  });
  it("uses only external ranks, never the local node count", () => {
    const r = { ahead: 28, below: 272, total: 300 };
    expect(percentile(r)).toBe("超 90%");
    expect(rankTone(r)).toBe("great");
    expect(percentile(undefined)).toBe("—");
    expect(delta(stats)).toBe(-50);
    expect(delta({ ...stats, day: 0 })).toBeNull();
  });
  it("counts strictly slower samples and distinguishes old approximate ranks", () => {
    const example = { ahead: 3933, below: 107, total: 4040 };
    expect(percentile(example)).toBe("超 2%");
    expect(rankSummary(example)).toContain("107 / 4040 条实测（2.65%）");
    const tie = { ahead: 0, below: 1, total: 4 };
    expect(percentile(tie)).toBe("超 25%");
    expect(rankTone(tie)).toBe("fair");
    expect(rankSummary(tie)).toContain("3 条同分");
    expect(percentile({ ahead: 0, below: 0, total: 5 })).toBe("超 0%");
    expect(percentile({ ahead: 0, below: 5, total: 5 })).toBe("超 100%");
    expect(percentile({ ahead: 999, below: 1, total: 1000 })).toBe("超 0.1%");
    expect(percentile({ ahead: 3933, total: 4040 })).toBe("约超 2%");
    expect(percentile({ ahead: 0, total: 0 })).toBe("—");
  });
});

import { comparable, components, fraction, type Hardware } from "./hardware";
describe("HQ reports", () => {
  it("shows only measured GPUs and separates incompatible trends", () => {
    const h: Hardware = {
      at: 1,
      version: "1",
      mode: "standard",
      scores: { cpu: 100, memory: 15, disk: 10, total: 125 },
      pct: { cpu: 0 },
    };
    const gpu = { ...h, scores: { ...h.scores, gpu: 30, total: 155 } };
    expect(components(h)).toEqual(["cpu", "memory", "disk"]);
    expect(components(gpu)).toEqual(["cpu", "gpu", "memory", "disk"]);
    expect(comparable(h, gpu, "total")).toBe(false);
    expect(comparable(h, gpu, "cpu")).toBe(true);
    expect(comparable(h, { ...h, version: "2" }, "cpu")).toBe(false);
    expect(comparable(h, { ...h, mode: "deep" }, "disk")).toBe(false);
    expect(fraction(h, "cpu")).toBe("分位 0%");
    expect(fraction(h, "disk")).toBe("暂无分位");
  });
});
