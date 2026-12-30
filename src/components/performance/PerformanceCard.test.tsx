import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import PerformanceCard from "./PerformanceCard";
import { fmt } from "./metrics";

const sample = vi.hoisted(() => ({
  at: 1,
  scores: { memory: 15, disk: 10, total: 25 } as Record<string, number>,
  sysbench: 5831.2,
  pct: {},
}));
vi.mock("@/hooks/useNode", () => ({ useNodeMeta: () => undefined }));
vi.mock("./api", () => ({
  usePerformance: () => ({ data: { nodes: { test: { hq: sample } } } }),
}));

it("labels Sysbench throughput separately and prefers HQ scores when available", () => {
  const render = () =>
    renderToStaticMarkup(
      <MemoryRouter>
        <PerformanceCard uuid="test" />
      </MemoryRouter>,
    );
  const partial = render();
  expect(partial).toContain("部分实测");
  expect(partial).toContain("Sysbench 单核");
  expect(partial).toContain(fmt(sample.sysbench));
  expect(partial).toContain("事件/秒");
  expect(partial).not.toContain("GB5 单核");
  sample.scores = { cpu: 85, memory: 15, disk: 10, total: 110 };
  const full = render();
  expect(full).toContain("<strong>85</strong>");
  expect(full).not.toContain("事件/秒");
  expect(full).not.toContain("部分实测");
});
