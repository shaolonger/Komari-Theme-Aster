// One live route. Other tabs hold only navigation and small UI selections.
export const TAB_LIMIT = 6;
export const PIN_LIMIT = 4;

export interface WorkspaceRoute {
  id: string;
  title: string;
  href: string;
  node?: string;
  detail?: boolean;
}

export interface WorkspaceTab extends WorkspaceRoute {
  pinned: boolean;
  lastVisit: number;
  memory: Map<string, unknown>;
}

export function workspaceRoute(path: string, search: string, hash = ""): WorkspaceRoute | null {
  const params = new URLSearchParams(search);
  const href = path + search + hash;
  const match = path.match(/^\/instance\/([^/]+)(\/report)?\/?$/);
  if (match) {
    let node = match[1];
    try { node = decodeURIComponent(node); } catch { return null; }
    return { id: (match[2] ? "report:" : "node:") + node, node, href, detail: !match[2],
      title: match[2] ? "节点报告" : "服务器详情" };
  }
  if (path === "/performance") return { id: "performance", href, title: "性能天梯" };
  if (path === "/compare") return { id: "compare", href, title: "数据统计" };
  if (path === "/" && params.get("view") === "theme-manage") {
    return params.get("panel") === "plans"
      ? { id: "plans", href, title: "计划任务" }
      : { id: "settings", href, title: "设置中心" };
  }
  return null;
}

export function visitTab(tabs: WorkspaceTab[], route: WorkspaceRoute, replaceId?: string) {
  const lastVisit = Math.max(0, ...tabs.map(t => t.lastVisit)) + 1;
  const existing = tabs.find(t => t.id === route.id);
  if (existing) {
    // Explicit settings deep links take precedence over previous sections.
    const memory = route.id === "settings" && existing.href !== route.href
      ? new Map<string, unknown>() : existing.memory;
    return tabs.map(t => t === existing ? { ...t, ...route, lastVisit, memory } : t);
  }
  const next = { ...route, pinned: false, lastVisit, memory: new Map<string, unknown>() };
  // Sequential inspection reuses one slot without evicting pinned nodes.
  const replace = tabs.find(t => t.id === replaceId && t.detail && !t.pinned);
  if (replace && route.detail) return tabs.map(t => t === replace ? next : t);
  if (tabs.length < TAB_LIMIT) return [...tabs, next];
  const oldest = tabs.filter(t => !t.pinned).sort((a, b) => a.lastVisit - b.lastVisit)[0];
  return [...tabs.filter(t => t !== oldest), next];
}

export function pinTab(tabs: WorkspaceTab[], id: string) {
  const tab = tabs.find(t => t.id === id);
  if (!tab || (!tab.pinned && tabs.filter(t => t.pinned).length >= PIN_LIMIT)) return tabs;
  return tabs.map(t => t === tab ? { ...t, pinned: !t.pinned } : t)
    .sort((a, b) => Number(b.pinned) - Number(a.pinned));
}

export function inspectionOrder(order: string[], allowed: string[], current: string) {
  if (!order.includes(current)) return allowed;
  const visible = new Set(allowed);
  return order.filter(id => visible.has(id));
}
