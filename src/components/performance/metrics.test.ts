import { describe, expect, it } from "vitest";
import { delta, headline, ladderKey, percentile, rankTone } from "./metrics";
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
  it("uses only external ranks, never the local node count", () => {
    const r = { ahead: 28, total: 300, top: 10 };
    expect(percentile(r)).toBe("前 10%");
    expect(rankTone(r)).toBe("great");
    expect(percentile(undefined)).toBe("—");
    expect(delta(stats)).toBe(-50);
    expect(delta({ ...stats, day: 0 })).toBeNull();
  });
});
