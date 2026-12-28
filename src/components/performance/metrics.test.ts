import { describe, expect, it } from "vitest";
import {
  delta,
  utilization,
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
    ).toEqual(["gzip1", "bw64", "randRead", "down"]);
    expect(headline({ metrics: { single: stats, multi: stats } })[0]).toBe(
      "single",
    );
    expect(headline({ metrics: { multi: stats } })[0]).toBe("gzip1");
    expect(ladderKey("randRead")).toBe("fio4k");
    expect(ladderKey("multi")).toBe("gzip1");
  });
  it("shows measured fio separately and selects the rated direction without inventing a link speed", () => {
    const node = {
      metrics: { randRead: stats, fio4k: stats, down4: stats, up: stats },
      bandwidth: { up: 20 },
    };
    expect(headline(node).slice(2)).toEqual(["fio4k", "up"]);
    expect(utilization(node, "down4")).toBeUndefined();
    expect(utilization(node, "up")?.text).toBe("150%");
    expect(
      utilization({ ...node, bandwidth: { down: 120 } }, "down4")?.text,
    ).toBe("25%");
    expect(
      utilization({ ...node, bandwidth: { down: 0 } }, "down4"),
    ).toBeUndefined();
    expect(utilization(node, "up8")).toBeUndefined();
    expect(utilization(node, "rtt")).toBeUndefined();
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
