import { useState } from "react";
import {
  nativeCatalog,
  setWorkerUpdatePolicy,
} from "@/services/nativeObservatory";
import { NetworkDrawer } from "./NetworkDrawer";

type Catalog = Awaited<ReturnType<typeof nativeCatalog>>;
type Node = Catalog["inventory"][number];

export function AgentFleet({
  data,
  current,
  busy,
  onSelect,
  act,
}: {
  data: Catalog;
  current: string;
  busy: boolean;
  onSelect: (uuid: string) => void;
  act: (fn: () => Promise<unknown>, success: string) => Promise<void>;
}) {
  const [query, search] = useState("");
  const [checked, select] = useState<string[]>([]);
  const [pending, confirm] = useState<{ enabled: boolean; nodes: Node[] }>();
  const [result, report] = useState("");
  const registered = new Set(data.registeredNodes);
  const selected = data.inventory.filter(
    (n) => registered.has(n.uuid) && checked.includes(n.uuid),
  );
  const words = query.trim().toLowerCase().split(/\s+/);
  const rows = data.inventory.map((n) => {
    const w = data.workers["node:" + n.uuid];
    const online = !!w && Date.now() - w.seenAt < 90000;
    const status = online
      ? "在线"
      : w
        ? "离线"
        : registered.has(n.uuid)
          ? "等待连接"
          : "未接入";
    const features = w?.features || [];
    const network = w?.missingDiagnosticTools?.length
      ? "缺少 " + w.missingDiagnosticTools.join("、")
      : features.includes("stance-ip")
        ? "网络 + IP 能力"
        : features.includes("report-v3")
          ? "网络报告"
          : "—";
    const performance = features.includes("performance-v3")
      ? "分项基准"
      : features.includes("performance-v2")
        ? "单核与内存"
        : features.includes("performance-v1")
          ? "基础实测"
          : "—";
    const tools = w?.tools
      .filter((t) => t === "bw_mem" || t === "fio")
      .join(" · ");
    return { n, w, status, network, performance, tools, online };
  });
  const visible = rows.filter(
    ({ n, w, status, network, performance, tools }) => {
      const text = [
        n.name,
        n.uuid,
        n.group,
        status,
        w?.version,
        network,
        performance,
        tools,
      ]
        .join(" ")
        .toLowerCase();
      return words.every((word) => text.includes(word));
    },
  );
  const eligible = visible
    .filter(({ n }) => registered.has(n.uuid))
    .map(({ n }) => n.uuid);
  async function apply(batch: NonNullable<typeof pending>) {
    report("");
    await act(async () => {
      const failed: string[] = [];
      // The controller persists each change. Keep writes sequential.
      for (const n of batch.nodes) {
        try {
          await setWorkerUpdatePolicy("node", n.uuid, batch.enabled);
        } catch {
          failed.push(n.uuid);
        }
      }
      select(failed);
      report(
        "已更新 " +
          (batch.nodes.length - failed.length) +
          " 台" +
          (failed.length
            ? "，失败的节点已保留勾选 · " +
              batch.nodes
                .filter((n) => failed.includes(n.uuid))
                .map((n) => n.name)
                .join("、")
            : ""),
      );
    }, "");
    confirm(undefined);
  }
  return (
    <div className="agent-fleet">
      <div className="network-actions">
        <strong>
          在线 {rows.filter((row) => row.online).length} / {rows.length}
        </strong>
        <span>
          已接入 {rows.filter(({ n }) => registered.has(n.uuid)).length} 台
        </span>
        {data.runnerRelease && (
          <span>建议版本 {data.runnerRelease.version}</span>
        )}
      </div>
      <input
        type="search"
        placeholder="搜索名称、分组、状态、版本或检测工具"
        aria-label="筛选探测器"
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      <div className="agent-list">
        <table>
          <thead>
            <tr>
              <th>选择</th>
              <th>VPS / 分组</th>
              <th>状态</th>
              <th>版本</th>
              <th>网络观测</th>
              <th>性能观测 / 已发现工具</th>
              <th>自动更新</th>
            </tr>
          </thead>
          <tbody>
            {visible.map(
              ({ n, w, status, network, performance, tools, online }) => {
                const id = n.uuid;
                return (
                  <tr key={id} aria-selected={id === current}>
                    <td>
                      <input
                        type="checkbox"
                        disabled={busy || !registered.has(id)}
                        aria-label={"选择探测器 " + n.name}
                        checked={registered.has(id) && checked.includes(id)}
                        onChange={(e) =>
                          select(
                            e.target.checked
                              ? [...checked, id]
                              : checked.filter((x) => x !== id),
                          )
                        }
                      />
                    </td>
                    <td>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          onSelect(id);
                          document
                            .getElementById("agent-detail")
                            ?.scrollIntoView({ block: "start" });
                        }}
                      >
                        {n.name}
                      </button>
                      <small>{n.group}</small>
                    </td>
                    <td data-online={online}>{status}</td>
                    <td>{w?.version || "—"}</td>
                    <td>{network}</td>
                    <td>
                      {performance}
                      <small>{tools}</small>
                    </td>
                    <td>
                      {registered.has(id)
                        ? data.updatePolicies["node:" + id]?.enabled
                          ? "开启"
                          : "关闭"
                        : "—"}
                    </td>
                  </tr>
                );
              },
            )}
          </tbody>
        </table>
        {!visible.length && <p>没有匹配的 VPS</p>}
      </div>
      {data.runnerRelease && (
        <div className="network-actions">
          <button
            type="button"
            disabled={busy || !eligible.length}
            onClick={() => select([...new Set([...checked, ...eligible])])}
          >
            全选可见已接入节点
          </button>
          <button
            type="button"
            disabled={busy || !selected.length}
            onClick={() => select([])}
          >
            清空选择
          </button>
          <span>已选 {selected.length} 台</span>
          {[true, false].map((enabled) => (
            <button
              type="button"
              key={String(enabled)}
              disabled={busy || !selected.length}
              onClick={() => confirm({ enabled, nodes: selected })}
            >
              {enabled ? "开启" : "关闭"}自动更新
            </button>
          ))}
        </div>
      )}
      {result && <p role="status">{result}</p>}
      <p>
        点击节点名称管理安装、升级和凭证。检测能力来自最近一次上报，实际执行还受工具版本与可用资源限制。
      </p>
      {pending && (
        <NetworkDrawer
          title={
            "为 " +
            pending.nodes.length +
            " 台 VPS " +
            (pending.enabled ? "开启" : "关闭") +
            "自动更新"
          }
          onClose={() => !busy && confirm(undefined)}
        >
          <div className="network-form">
            <p>
              将修改以下节点的更新偏好，包含筛选范围外仍勾选的节点。维护服务在空闲时按偏好检查更新，凭证保持不变。
            </p>
            <p>{pending.nodes.map((n) => n.name).join("、")}</p>
            <div className="network-actions">
              <button
                type="button"
                disabled={busy}
                onClick={() => confirm(undefined)}
              >
                取消
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void apply(pending)}
              >
                {busy ? "正在保存…" : "确认修改"}
              </button>
            </div>
          </div>
        </NetworkDrawer>
      )}
    </div>
  );
}
