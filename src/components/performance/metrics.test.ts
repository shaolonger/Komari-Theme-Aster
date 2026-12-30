import { describe, expect, it } from "vitest";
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
    const partial = { ...h, partial: true };
    expect(fraction(partial, "total")).toBe("部分实测");
    expect(comparable(h, partial, "total")).toBe(false);
    expect(comparable(h, partial, "memory")).toBe(true);
    expect(fraction({ ...h, scores: { memory: 15, total: 15 } }, "total")).toBe(
      "部分实测",
    );
  });
});
