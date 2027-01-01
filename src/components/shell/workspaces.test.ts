import { describe, expect, it } from "vitest";
import { inspectionOrder, pinTab, visitTab, workspaceRoute, type WorkspaceTab } from "./workspaces";

const node = (n: number) => workspaceRoute("/instance/node-" + n, "?focus=ping")!;
describe("resident workspace session", () => {
  it("keeps URL, identity and view preferences per resource", () => {
    const tabs = visitTab([], node(1));
    tabs[0].memory.set("pingHours", 24);
    const updated = visitTab(tabs, workspaceRoute("/instance/node-1", "?focus=traffic")!);
    expect(updated).toHaveLength(1);
    expect(updated[0].href).toBe("/instance/node-1?focus=traffic");
    expect(updated[0].memory.get("pingHours")).toBe(24);
    expect(visitTab(updated, node(2))[1].memory.size).toBe(0);
    expect(workspaceRoute("/instance/node-1/report", "")?.id).not.toBe(updated[0].id);
    expect(workspaceRoute("/", "?view=theme-manage&panel=plans")?.id).toBe("plans");
    expect(workspaceRoute("/", "?view=theme-manage")?.id).toBe("settings");
    expect(workspaceRoute("/", "?view=alerts")).toBeNull();
    expect(workspaceRoute("/", "?status=online")).toBeNull();
  });
  it("retains pins and evicts the least recently used unpinned tab", () => {
    let tabs: WorkspaceTab[] = [];
    for (let i=0; i<6; i++) tabs = pinTab(visitTab(tabs, node(i)), node(i).id);
    expect(tabs.filter(t => t.pinned)).toHaveLength(4);
    tabs = visitTab(visitTab(tabs, node(4)), node(6));
    expect(tabs.map(t => t.id)).toEqual([0,1,2,3,4,6].map(i => node(i).id));
  });
  it("steps through one tab unless the previous node was pinned", () => {
    const tabs = visitTab([], node(1));
    expect(visitTab(tabs, node(2), node(1).id).map(t => t.id)).toEqual([node(2).id]);
    const two = visitTab(pinTab(tabs, node(1).id), node(2), node(1).id);
    expect(two).toHaveLength(2);
    expect(visitTab(two, node(1), node(2).id)).toHaveLength(2);
  });
  it("respects filtered order and live node visibility", () => {
    expect(inspectionOrder(["b","c","a"], ["a","b","d"], "b")).toEqual(["b","a"]);
    expect(inspectionOrder(["a"], ["a","b"], "b")).toEqual(["a","b"]);
  });
});
