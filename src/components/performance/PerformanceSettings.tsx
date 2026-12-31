import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useStudioNavigation } from "../settings/SettingsStudio";
import {
  FullScheduleEditor,
  todayInShanghai,
} from "../network/FullScheduleEditor";
import type { ReportTiming } from "@/services/reportObservatory";
import { hqPath } from "./hardware";
import { api } from "./api";
import "@/styles/network-reports.css";
import "./workspace.css";

type Plan = {
  id?: string;
  name: string;
  enabled: boolean;
  scheduled: boolean;
  mode: "standard" | "deep";
  timeoutMinutes: number;
  timing: ReportTiming;
  clients: string[];
  groups: string[];
};
type Config = {
  enabled: boolean;
  display: boolean;
  expanded: boolean;
  publish: boolean;
  autoUpdate: boolean;
  plans: Plan[];
};
type Node = {
  uuid: string;
  name: string;
  group: string;
  ready: boolean;
  online: boolean;
  publicVisible: boolean;
  phase: "running" | "queued" | "idle";
  nextAt?: number;
  last?: {
    id: string;
    archived?: boolean;
    at: number;
    diagnostic: string;
    state: string;
  };
};
type Settings = {
  nativeHQ?: boolean;
  source: string;
  config: Config;
  revision: number;
  zones: string[];
  nodes: Node[];
};
const cacheKey = ["performance-settings"];
const path = "performance/settings";
const fresh = (): Plan => ({
  name: "HQ 硬件质量检测",
  enabled: true,
  scheduled: true,
  mode: "standard",
  timeoutMinutes: 120,
  clients: [],
  groups: [],
  timing: {
    type: "rules",
    rules: [
      {
        type: "every-days",
        days: 30,
        time: "04:00",
        timezone: "Asia/Shanghai",
        startDate: todayInShanghai(),
      },
    ],
  },
});
const contains = (p: Plan, n: Node) =>
  p.clients.includes(n.uuid) || p.groups.includes(n.group);
const toggle = (list: string[], k: string) =>
  list.includes(k) ? list.filter((v) => v !== k) : [...list, k];
function status(n: Node) {
  if (n.phase === "running") return "检测中";
  if (n.phase === "queued") return "排队中";
  if (!n.online) return "离线";
  if (!n.ready) return "请升级探测器并启用完整执行器";
  return "已就绪";
}
export default function PerformanceSettings({ visible }: { visible: boolean }) {
  const navigate = useStudioNavigation(),
    client = useQueryClient();
  const settings = useQuery({
    queryKey: cacheKey,
    queryFn: ({ signal }) => api<Settings>(path, "GET", undefined, signal),
    enabled: visible,
    refetchInterval: ({ state }) =>
      !visible
        ? false
        : state.data?.nodes.some((n) => n.phase !== "idle")
          ? 6000
          : 30000,
    retry: false,
  });
  const [draft, edit] = useState<Pick<Settings, "config" | "revision">>();
  const [index, select] = useState(0),
    [query, search] = useState(""),
    [message, say] = useState(""),
    [busy, work] = useState(false);
  const data = settings.data;
  if (!data) return <p>{settings.error?.message || "正在读取 HQ 设置…"}</p>;
  if (data.source !== "hardware-quality" || !data.nativeHQ)
    return (
      <p>
        独立 HardwareQuality 检测需要网络观测插件 1.36.0
        或以上版本，请先更新插件和探测器。
      </p>
    );
  const c = draft?.config ?? data.config;
  const update = (patch: Partial<Config>) => {
    say("");
    edit({
      revision: draft?.revision ?? data.revision,
      config: { ...c, ...patch },
    });
  };
  const current = c.plans[index] ?? c.plans[0];
  const change = (patch: Partial<Plan>) =>
    update({
      plans: c.plans.map((p) => (current === p ? { ...p, ...patch } : p)),
    });
  const matches = data.nodes.filter((n) =>
    [n.name, n.group, n.uuid]
      .join(" ")
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  const groups = [...new Set(data.nodes.map((n) => n.group).filter(Boolean))];
  const selected = current
    ? data.nodes.filter((n) => contains(current, n))
    : [];
  const queued = selected.filter((n) => n.phase === "queued").length;
  const running = selected.filter((n) => n.phase === "running").length;
  async function submit(nodes?: string[]) {
    if (!data || busy) return;
    work(true);
    say("");
    try {
      await client.cancelQueries({ queryKey: cacheKey });
      if (nodes) {
        const r = await api<{ queued: number }>("performance/run", "POST", {
          planId: current.id,
          nodes,
          revision: data.revision,
        });
        say(
          "已排队 " +
            r.queued +
            " 台，未升级、已有任务或冷却中的节点会跳过。队列有效期 10 分钟。",
        );
        await settings.refetch();
      } else {
        const result = await api<Settings>(path, "PUT", draft);
        client.setQueryData(cacheKey, result);
        edit(undefined);
        say("HQ 设置与方案已保存。");
        await client.invalidateQueries({ queryKey: ["home-carrier-routes"] });
      }
      await client.invalidateQueries({ queryKey: ["performance"] });
    } catch (e) {
      say(String(e));
    } finally {
      work(false);
    }
  }
  const runnable = !draft && c.enabled && current?.enabled && current?.id;
  const flags = [
    ["enabled", "启用性能观测"],
    ["display", "在首页卡片显示性能"],
    ["expanded", "默认展开性能摘要"],
    ["publish", "向访客公开方案中可见节点的 HQ 成绩"],
  ] as const;
  return (
    <div className="pf pf-settings">
      <fieldset disabled={busy}>
        <div className="pf-row">
          <div className="pf-tools">
            {flags.map(([k, title]) => (
              <label key={k}>
                <input
                  type="checkbox"
                  checked={c[k]}
                  onChange={(e) => update({ [k]: e.target.checked })}
                />
                {title}
              </label>
            ))}
          </div>
          <button onClick={() => navigate("agents")}>管理探测器 →</button>
        </div>
        <section className="hq-plans">
          <div className="pf-row">
            <h3>HardwareQuality · HQ 检测方案</h3>
            <button
              onClick={() => {
                update({ plans: [...c.plans, fresh()] });
                select(c.plans.length);
                search("");
              }}
            >
              新建方案
            </button>
          </div>
          <p>
            仅运行独立的{" "}
            <a
              href="https://github.com/xykt/HardwareQuality"
              target="_blank"
              rel="noreferrer"
            >
              HardwareQuality
            </a>
            。新方案默认每 30
            天一次，保存后生效。升级后请检查网络观测中已有的完整检测，避免重复跑分。
          </p>
          <p>
            HQ 由完整执行器以 root 运行，会自动安装依赖，按需创建和清理临时
            Swap，并向第三方提交硬件报告和 Geekbench 成绩。HQ 上游报告使用 HTTP
            上传。请仅为允许这些操作的节点启用，避开业务高峰。
          </p>
          <details>
            <summary>探测器与报告</summary>
            <p>
              需要探测器 1.26.0
              或以上版本，并启用完整检测执行器（--enable-tcpquality-full）。请确保
              bash 和 curl 可用。测试会占用
              CPU、内存和磁盘。原始报告仅管理员可查看，公开设置只影响成绩和趋势。
            </p>
          </details>
          {!current ? (
            <p className="pf-empty">
              尚未选择方案。新建方案后可选择节点并设置执行时间。
            </p>
          ) : (
            <>
              <div className="pf-tools">
                {c.plans.map((p, i) => (
                  <button
                    key={p.id ?? i}
                    aria-pressed={p === current}
                    onClick={() => {
                      select(i);
                      search("");
                    }}
                  >
                    {p.name || "未命名"} ·{" "}
                    {data.nodes.filter((n) => contains(p, n)).length} 台
                    {!p.enabled ? " · 暂停" : ""}
                  </button>
                ))}
              </div>
              <div className="pf-tools">
                <label>
                  方案名称
                  <input
                    value={current.name}
                    maxLength={80}
                    onChange={(e) => change({ name: e.target.value })}
                  />
                </label>
                <label>
                  模式
                  <select
                    value={current.mode}
                    onChange={(e) =>
                      change({
                        mode: e.target.value === "deep" ? "deep" : "standard",
                      })
                    }
                  >
                    <option value="standard">标准</option>
                    <option value="deep">深度</option>
                  </select>
                </label>
                <label>
                  超时
                  <select
                    value={current.timeoutMinutes}
                    onChange={(e) =>
                      change({ timeoutMinutes: Number(e.target.value) })
                    }
                  >
                    {[30, 60, 90, 120, 150, 180].map((n) => (
                      <option key={n} value={n}>
                        {n} 分钟
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={current.enabled}
                    onChange={() => change({ enabled: !current.enabled })}
                  />
                  启用方案
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={current.scheduled}
                    onChange={() => change({ scheduled: !current.scheduled })}
                  />
                  定时检测
                </label>
                <button
                  onClick={() => {
                    update({ plans: c.plans.filter((p) => p !== current) });
                    select(0);
                  }}
                >
                  移除方案
                </button>
              </div>
              {current.scheduled && (
                <FullScheduleEditor
                  key={current.id ?? index}
                  timing={current.timing}
                  timezones={data.zones}
                  onChange={(timing) => change({ timing })}
                />
              )}
              <div className="pf-row">
                <h3>参与节点 · 已选 {selected.length} 台</h3>
                <div className="pf-tools">
                  <input
                    type="search"
                    placeholder="搜索名称、分组或 UUID"
                    value={query}
                    onChange={(e) => search(e.target.value)}
                  />
                  <button
                    onClick={() =>
                      change({
                        clients: [
                          ...new Set([
                            ...current.clients,
                            ...matches.map((n) => n.uuid),
                          ]),
                        ],
                      })
                    }
                  >
                    选择全部可见节点
                  </button>
                  <button onClick={() => change({ clients: [], groups: [] })}>
                    取消全部选择
                  </button>
                </div>
              </div>
              {!!groups.length && (
                <div className="pf-tools">
                  按分组继承
                  {groups.map((g) => (
                    <label key={g}>
                      <input
                        type="checkbox"
                        checked={current.groups.includes(g)}
                        onChange={() =>
                          change({ groups: toggle(current.groups, g) })
                        }
                      />
                      {g}
                    </label>
                  ))}
                </div>
              )}
              {queued + running > 0 && (
                <p role="status">
                  排队中 {queued} 台 · 检测中 {running} 台
                </p>
              )}
              <div className="pf-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>节点</th>
                      <th>状态</th>
                      <th>最近一次 HQ 检测</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {matches.map((n) => (
                      <tr key={n.uuid}>
                        <td>
                          <label>
                            <input
                              type="checkbox"
                              disabled={current.groups.includes(n.group)}
                              checked={contains(current, n)}
                              onChange={() =>
                                change({
                                  clients: toggle(current.clients, n.uuid),
                                })
                              }
                            />
                            {n.name} {n.publicVisible ? "" : " · 私有"}
                          </label>
                        </td>
                        <td>{status(n)}</td>
                        <td>
                          {n.last
                            ? new Date(n.last.at).toLocaleString() +
                              " · " +
                              (n.last.diagnostic ||
                                (n.last.state === "ok" ? "已完成" : "部分完成"))
                            : "—"}
                          {n.last?.archived && (
                            <Link to={hqPath(n.uuid) + "&report=" + n.last.id}>
                              {" "}
                              查看报告 ↗
                            </Link>
                          )}
                        </td>
                        <td>
                          <button
                            disabled={
                              !runnable ||
                              !contains(current, n) ||
                              !n.ready ||
                              n.phase !== "idle"
                            }
                            onClick={() => void submit([n.uuid])}
                          >
                            运行 HQ
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="pf-tools">
                <button
                  disabled={!runnable || !selected.length}
                  onClick={() => void submit(selected.map((n) => n.uuid))}
                >
                  运行本方案 · {selected.length} 台
                </button>
                <small>手动执行使用已保存的方案。请避开业务高峰。</small>
              </div>
            </>
          )}
        </section>
        <div className="pf-row">
          <label>
            <input
              type="checkbox"
              checked={c.autoUpdate}
              onChange={() => update({ autoUpdate: !c.autoUpdate })}
            />
            自动更新 Spare Cores 型号参考库
          </label>
          <Link to="/performance">性能天梯 →</Link>
        </div>
        <div className="pf-tools">
          <button disabled={!draft} onClick={() => void submit()}>
            保存 HQ 设置与方案
          </button>
          <button
            disabled={!draft}
            onClick={() => {
              select(0);
              edit(undefined);
              say("");
            }}
          >
            撤销修改
          </button>
          <span role="status">{message}</span>
        </div>
      </fieldset>
    </div>
  );
}
