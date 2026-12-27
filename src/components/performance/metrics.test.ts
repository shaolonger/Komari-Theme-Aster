import { describe, expect, it } from "vitest";
import { compare, delta, position, type Overview } from "./metrics";
function sample(cohort: string, value: number, peak = value) {
  const stats = {
    cohort,
    at: 1,
    mid: value,
    peak,
    day: value,
    count: 6,
    dayCount: 3,
    peakCount: 3,
  };
  return { metrics: { multi: stats, rtt: stats } };
}
const data: Overview = {
  timezone: "Asia/Shanghai",
  peakStart: 19,
  peakEnd: 24,
  network: "panel",
  city: "北京",
  carrier: "电信",
  family: "4",
  nodes: {
    a: sample("x", 120, 60),
    b: sample("x", 120),
    c: sample("y", 999),
    d: sample("x", 50),
    e: { metrics: {} },
  },
};
describe("performance cohorts", () => {
  it("preserves ties, ignores missing values and different profiles", () => {
    expect(position(data, "multi", "a")).toBe("第 1 / 3");
    expect(position(data, "multi", "b")).toBe("第 1 / 3");
    expect(position(data, "multi", "d")).toBe("第 3 / 3");
    expect(position(data, "multi", "c")).toBe("待对比");
    expect(position(data, "multi", "e")).toBe("—");
  });
  it("orders lower-is-better metrics and separates price from peak change", () => {
    expect(compare(data, "rtt")[0].id).toBe("d");
    expect(compare(data, "multi", "peak")[0].id).toBe("b");
    expect(compare(data, "multi", "stability")[0].id).toBe("b");
    expect(
      compare(
        data,
        "multi",
        "value",
        new Map([
          ["a", 10],
          ["b", 0],
          ["d", 2],
        ]),
      ).map((r) => r.id),
    ).toEqual(["d", "a"]);
    expect(delta(data.nodes.a.metrics.multi)).toBe(-50);
    expect(delta(sample("x", 0).metrics.multi)).toBeNull();
  });
});
