import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useStudioNavigation } from "../settings/SettingsStudio";
import {
  FullScheduleEditor,
  todayInShanghai,
} from "../network/FullScheduleEditor";
import type { ReportTiming } from "@/services/reportObservatory";
import { api } from "./api";
import "@/styles/network-reports.css";
import "./workspace.css";

type Plan = {
  id?: string;
  name: string;
  enabled: boolean;
  scheduled: boolean;
  prepare?: boolean;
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
  manualTools?: string[];
  plans: Plan[];
};
type Node = {
  uuid: string;
  name: string;
  group: string;
  ready: boolean;
  missing?: string[];
  autoUpdate?: boolean;
  canPrepare?: boolean;
  preparation?: { at: number; message: string };
  online: boolean;
  publicVisible: boolean;
  waitUntil?: number;
  fastPreparation?: boolean;
  maintenance?: string;
  phase: "installing" | "running" | "preparing" | "queued" | "idle";
  nextAt?: number;
  last?: { at: number; diagnostic: string; state: string };
};
type Settings = {
  source: string;
  supportsPreparation?: boolean;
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
  prepare: true,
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
  if (n.phase === "installing") return "正在检查并安装 HQ 依赖";
  if (!n.online && n.ready)
    return n.phase === "idle" ? "离线" : "离线 · 等待节点上线";
  if (n.phase === "running") return "检测中";
  if (n.phase === "preparing") {
    if (n.maintenance) return n.maintenance;
    if (n.preparation && Date.now() - n.preparation.at < 45000)
      return "等待探测器复核工具";
    return n.fastPreparation
      ? "等待节点启动依赖检查"
      : "等待每小时维护 · 建议升级探测器";
  }
  if (n.phase === "queued") return "排队中";
  if (!n.online) return "离线";
  if (!n.ready) return "请升级探测器";
  if (n.missing?.length)
    return n.missing.length === 1 && n.missing[0] === "geekbench5"
      ? "可运行 Sysbench 和 fio"
      : "不可用 " + n.missing.join("、");
  return "已就绪";
}
export default function PerformanceSettings({ visible }: { visible: boolean }) {
  const navigate = useStudioNavigation(),
    client = useQueryClient();
  const settings = useQuery({
    queryKey: cacheKey,
    queryFn: ({ signal }) => api<Settings>(path, "GET", undefined, signal),
    enabled: visible,
    refetchInterval: visible ? 30000 : false,
    retry: false,
  });
  const [draft, edit] = useState<Pick<Settings, "config" | "revision">>();
  const [index, select] = useState(0),
    [query, search] = useState(""),
    [message, say] = useState(""),
    [busy, work] = useState(false);
  const data = settings.data;
  if (!data) return <p>{settings.error?.message || "正在读取 HQ 设置…"}</p>;
  if (data.source !== "hardware-quality")
    return (
      <p>
        独立 HardwareQuality 检测需要网络观测插件 1.34.0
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
  const active = selected.filter((n) => n.phase !== "idle");
  const count = (phase: Node["phase"]) =>
    active.filter((n) => n.phase === phase).length;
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
            " 台，未升级、已有任务或冷却中的节点会跳过。缺少依赖的节点将按各自的维护策略准备工具。",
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
            HQ 会占用 CPU、内存和磁盘，并向第三方上传硬件报告和 Geekbench
            跑分。上游报告上传使用
            HTTP。仅在允许上传的节点启用。资源紧张时保留能完成的分项。部分实测不参与综合排行。
          </p>
          <details>
            <summary>探测器与依赖</summary>
            <p>
              自动准备需要插件 1.35.0 和探测器 1.25.0 或以上版本。以普通账户运行
              HQ。探测器 1.25.1 起按内存和现有 Swap 余量决定是否运行 Geekbench
              5，余量不足时改用 HQ 的 Sysbench 单核与内存测试。fio 需 160 MiB
              可用内存和 512 MiB 磁盘空间。精简系统建议同时安装 GNU
              coreutils、util-linux、pciutils、dmidecode、smartmontools 和
              lm-sensors。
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
                {data.supportsPreparation && (
                  <label>
                    <input
                      type="checkbox"
                      checked={!!current.prepare}
                      onChange={() => change({ prepare: !current.prepare })}
                    />
                    自动补齐 HQ 依赖
                  </label>
                )}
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
              {!data.supportsPreparation ? (
                <p>自动准备依赖需要插件 1.35.0 或以上版本。</p>
              ) : (
                current.prepare && (
                  <p>
                    已开启自动更新的节点可由管理员权限从系统软件源安装缺失工具，并按需下载校验
                    Geekbench 5。插件 1.35.1 和探测器 1.25.1
                    起，运行时可提前启动维护，最多等 5
                    分钟开始安装。旧版仍等待每小时维护。
                    下方勾选「仅手动」可对该节点的全部 HQ 方案禁用自动安装。
                  </p>
                )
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
              {!!active.length && (
                <p role="status">
                  准备中 {count("preparing")} 台 · 安装中 {count("installing")}{" "}
                  台 · 排队中 {count("queued")} 台 · 检测中 {count("running")}{" "}
                  台
                </p>
              )}
              <div className="pf-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>节点</th>
                      <th>状态</th>
                      {data.supportsPreparation && <th>依赖维护</th>}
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
                        <td>
                          {status(n)}
                          {n.phase === "preparing" && n.waitUntil && (
                            <div>
                              <small>
                                最晚等到{" "}
                                {new Date(n.waitUntil).toLocaleTimeString()}
                                ，之后使用已有工具
                              </small>
                            </div>
                          )}
                          {["preparing", "installing"].includes(n.phase) &&
                            !!n.missing?.length && (
                              <div>
                                <small>缺少 {n.missing.join("、")}</small>
                              </div>
                            )}
                          {!!n.missing?.length && n.preparation && (
                            <div>
                              <small>
                                {new Date(n.preparation.at).toLocaleString()} ·{" "}
                                {n.preparation.message}
                              </small>
                            </div>
                          )}
                        </td>
                        {data.supportsPreparation && (
                          <td>
                            <label>
                              <input
                                type="checkbox"
                                checked={
                                  c.manualTools?.includes(n.uuid) ?? false
                                }
                                onChange={() =>
                                  update({
                                    manualTools: toggle(
                                      c.manualTools ?? [],
                                      n.uuid,
                                    ),
                                  })
                                }
                              />
                              仅手动
                            </label>
                            {!c.manualTools?.includes(n.uuid) &&
                              c.enabled &&
                              c.plans.some(
                                (p) => p.enabled && p.prepare && contains(p, n),
                              ) && (
                                <small>
                                  {!n.autoUpdate
                                    ? "请开启自动更新"
                                    : !n.canPrepare
                                      ? "需探测器 1.25.0+"
                                      : "自动准备"}
                                </small>
                              )}
                          </td>
                        )}
                        <td>
                          {n.last
                            ? new Date(n.last.at).toLocaleString() +
                              " · " +
                              (n.last.diagnostic ||
                                (n.last.state === "ok" ? "已完成" : "部分完成"))
                            : "—"}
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
