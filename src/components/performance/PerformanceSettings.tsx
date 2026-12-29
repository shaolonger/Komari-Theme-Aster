import { useState, lazy, Suspense } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useStudioNavigation } from "../settings/SettingsStudio";
import { api } from "./api";
import {
  groups,
  lastState,
  type Result,
  type Group,
  type Bandwidth,
  type Reference,
} from "./metrics";
import "./workspace.css";

const Plans = lazy(() =>
  import("../network/ReportPlanPanel").then((m) => ({
    default: m.ReportPlanPanel,
  })),
);
type Config = {
  hq?: boolean;
  enabled: boolean;
  autoUpdate: boolean;
  standardCpu: boolean;
  extended: boolean;
  standardMemory?: boolean;
  standardDisk?: boolean;
  bandwidth?: Record<string, Bandwidth>;
  geekbench: boolean;
  display: boolean;
  expanded: boolean;
  publish: boolean;
  nodes: string[];
  light: string[];
  modules: Group[];
  diskAccepted: boolean;
  linkAccepted: boolean;
  network: "panel" | "speed";
  city: string;
  carrier: string;
  family: string;
  scheduled: boolean;
  times: string[];
  timezone: string;
  peakStart: number;
  peakEnd: number;
};
type Settings = {
  revision: number;
  config: Config;
  zones: string[];
  nodes: {
    uuid: string;
    name: string;
    group: string;
    ready: boolean;
    industry?: boolean;
    benchmarks?: string[] | null;
    publicVisible: boolean;
    phase: "running" | "idle" | "queued";
    last?: Result;
  }[];
  reference?: Reference;
};
const swap = <T,>(items: T[], key: T) =>
  items.includes(key) ? items.filter((x) => x !== key) : [...items, key];
const path = "performance/settings";
const cacheKey = ["performance-settings"];
export default function PerformanceSettings({ visible }: { visible: boolean }) {
  const navigate = useStudioNavigation();
  const [plans, showPlans] = useState(false);
  const client = useQueryClient();
  const settings = useQuery({
    queryKey: cacheKey,
    queryFn: ({ signal }) => api<Settings>(path, "GET", undefined, signal),
    enabled: visible,
    refetchInterval: visible ? 30000 : false,
    retry: false,
  });
  const [draft, edit] = useState<Pick<Settings, "revision" | "config">>();
  const [query, search] = useState("");
  const [busy, work] = useState(false);
  const [message, say] = useState("");
  const data = settings.data;
  if (!data) return <p>{settings.error?.message || "正在读取设置…"}</p>;
  const c = draft?.config ?? data.config;
  const modern = c.bandwidth != null;
  const matches = data.nodes.filter((n) =>
    [n.name, n.group, n.uuid]
      .join(" ")
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  const active = c.modules.some((m) => m in groups);
  const configured = data.nodes.filter((n) => c.nodes.includes(n.uuid));
  const update = (patch: Partial<Config>) =>
    edit({
      revision: draft?.revision ?? data.revision,
      config: { ...c, ...patch },
    });
  async function submit(type: "save" | "run" | "reference", body: unknown) {
    if (busy) return;
    work(true);
    say("");
    try {
      await client.cancelQueries({ queryKey: cacheKey });
      if (type === "save") {
        const result = await api<Settings>(path, "PUT", body);
        client.setQueryData(cacheKey, result);
        edit(undefined);
        say("已保存性能观测设置");
        await client.invalidateQueries({ queryKey: ["home-carrier-routes"] });
      } else if (type === "run") {
        const r = await api<{ queued: number }>(
          "performance/run",
          "POST",
          body,
        );
        say(
          "已排队 " +
            r.queued +
            " 台，运行中或冷却中的节点自动跳过。队列有效期 10 分钟。",
        );
      } else {
        const r = await api<Reference>("performance/reference", "POST", {});
        say(
          r.error
            ? "更新失败，继续使用本地快照 · " + r.error
            : "已检查最新快照 · " + r.date,
        );
      }
      await Promise.all([
        client.invalidateQueries({ queryKey: ["performance"] }),
        settings.refetch(),
      ]);
    } catch (e) {
      say(String(e));
    } finally {
      work(false);
    }
  }
  function toggle(
    k:
      | "hq"
      | "enabled"
      | "autoUpdate"
      | "standardCpu"
      | "extended"
      | "standardMemory"
      | "standardDisk"
      | "geekbench"
      | "display"
      | "expanded"
      | "publish"
      | "scheduled"
      | "diskAccepted"
      | "linkAccepted",
    label: string,
  ) {
    return (
      <label>
        <input
          type="checkbox"
          checked={!!c[k]}
          onChange={() => update({ [k]: !c[k] })}
        />
        {label}
      </label>
    );
  }
  function select(
    k: "timezone" | "city" | "carrier" | "family",
    options: string[],
  ) {
    return (
      <select
        aria-label={
          {
            timezone: "观测时区",
            city: "测速地区",
            carrier: "运营商",
            family: "地址族",
          }[k]
        }
        value={c[k]}
        onChange={(e) => update({ [k]: e.target.value })}
      >
        {options.map((t) => (
          <option key={t} value={t}>
            {k === "family" ? "IPv" : ""}
            {t}
          </option>
        ))}
      </select>
    );
  }
  return (
    <div className="pf pf-settings">
      <fieldset disabled={busy}>
        <div className="pf-tools">
          {toggle("enabled", "启用性能观测")}
          {toggle("display", "在首页卡片显示性能")}
          {toggle("expanded", "默认展开性能摘要")}
          {toggle("publish", "向访客公开所选公开节点的实测与排名")}
        </div>
        <div className="pf-row">
          <p>
            默认仅管理员可见。公开后访客可查看所选公开节点的成绩与趋势。HQ
            需要插件 1.33.0 及以上。
          </p>
          <button type="button" onClick={() => navigate("agents")}>
            管理探测器 →
          </button>
        </div>
        <section>
          <div className="pf-row">
            <h3>硬件质量检测 · HQ</h3>
            {c.hq != null && toggle("hq", "优先展示 NodeQuality 硬件报告")}
          </div>
          <p>
            自动复用参与节点的标准或深度硬件成绩。最近 90
            天内无有效评分时显示本机实测。可取消全部本机实测项目，仅展示 HQ。
          </p>
          <p>
            已有硬件检测方案的节点无需重复创建。下方方案与网络观测共用，单独保存并执行。新方案默认每
            30 天一次，需手动选择 VPS。
          </p>
          <p>
            完整检测以 root 运行，消耗 CPU 和磁盘并向 NodeQuality
            上传报告。探测器 1.23.0 在内存低于 768 MiB、可用内存不足 512
            MiB、工作目录不足 1.5 GiB 或负载过高时跳过标准与深度测试。低配置 VPS
            建议只用本机轻量实测。
          </p>
          <div className="pf-tools">
            <button
              type="button"
              aria-expanded={plans}
              onClick={() => showPlans(!plans)}
            >
              {plans ? "收起方案" : "管理 HQ 检测方案"}
            </button>
          </div>
          {plans && visible && (
            <Suspense fallback={<p>正在读取方案…</p>}>
              <Plans hardwareOnly />
            </Suspense>
          )}
        </section>
        <details>
          <summary>补充参考 · Spare Cores</summary>
          <div className="pf-row">
            <h3>性能参考库 · Spare Cores</h3>
            {data.reference?.commit && (
              <button type="button" onClick={() => submit("reference", {})}>
                立即检查更新
              </button>
            )}
          </div>
          {data.reference?.commit ? (
            <>
              <div className="pf-tools">
                <b>{data.reference.count} 款 CPU</b>
                <b>{data.reference.counts.gzip1} 条单核实测</b>
                <b>{data.reference.counts.bw64 ?? "—"} 条内存实测</b>
                <b>{data.reference.counts.fio4k ?? "—"} 条磁盘实测</b>
                <a
                  href={
                    "https://github.com/SpareCores/sc-inspector-data/tree/" +
                    data.reference.commit
                  }
                  target="_blank"
                  rel="noreferrer"
                >
                  快照 {data.reference.date} ↗
                </a>
              </div>
              {toggle(
                "autoUpdate",
                "启用性能观测后，面板每 24 小时自动检查参考库更新",
              )}
              <p>
                {data.reference.checkedAt
                  ? "上次检查 " +
                    new Date(data.reference.checkedAt).toLocaleString()
                  : "尚未检查更新，已载入本地参考库"}
                {data.reference.error
                  ? " · 更新失败，沿用本地快照 · " + data.reference.error
                  : ""}
              </p>
            </>
          ) : (
            <p>请更新网络观测插件至 1.31.0 或更高版本以使用行业参考库。</p>
          )}
        </details>
        <section>
          <h3>本机实测项目 · 支持轻量模式</h3>
          <div className="pf-tools">
            {(Object.keys(groups) as Group[]).map((m) => (
              <label key={m}>
                <input
                  type="checkbox"
                  checked={c.modules.includes(m)}
                  onChange={() => update({ modules: swap(c.modules, m) })}
                />
                {groups[m]}
              </label>
            ))}
          </div>
          <p>
            CPU 最多 4 线程，内存使用两块 16 MiB 缓冲区。单核、内存低于 768 MiB
            或可用内存低于 256 MiB 时自动轻量运行，使用单线程和两块 2 MiB
            缓冲区。可用不足 48 MiB 时跳过。
          </p>
          {data.reference?.commit && (
            <>
              {c.modules.includes("cpu") &&
                toggle(
                  "standardCpu",
                  "单核行业实测 · Gzip 1。首次下载并缓存 3.5 MiB 固定文本压缩包，可用内存低于 96 MiB 或首次下载磁盘余量不足 128 MiB 时跳过。",
                )}
              {(c.modules.includes("cpu") ||
                (!modern && c.modules.includes("ram"))) &&
                toggle(
                  "extended",
                  modern
                    ? "CPU 扩展实测 · stress-ng 0.17.08 / 0.20.01，每档约 10 秒，轻量模式跳过。"
                    : "扩展实测 · 使用本机 stress-ng 和 bw_mem，轻量模式跳过。",
                )}
              {modern &&
                c.modules.includes("ram") &&
                toggle(
                  "standardMemory",
                  "内存行业实测 · bw_mem 全核读取 64 MiB。仅限标准模式 2–4 核，每核需 64 MiB，另留 192 MiB。未测时保留复制速度。",
                )}
              {c.modules.includes("cpu") &&
                toggle(
                  "geekbench",
                  "深度实测 · 需本机 Geekbench 6.7.1 Pro 离线版，限 2–4 核、可用内存至少 3 GiB，最多 100 秒。",
                )}
            </>
          )}
          {c.modules.includes("disk") &&
            toggle(
              "diskAccepted",
              "允许基础磁盘测试临时写入，每轮最多 64 MiB，轻量模式最多 16 MiB。空间不足或不支持直读写时跳过。",
            )}
          {modern &&
            c.modules.includes("disk") &&
            toggle(
              "standardDisk",
              "磁盘行业实测 · 额外写入 256 MiB 临时文件，使用 fio 3.x 执行 4K QD1 直读约 12 秒。仅标准模式，需可用内存 512 MiB、磁盘余量 1 GiB。工作集与公开单盘样本不同，排名为估算。",
            )}
        </section>
        <section>
          <h3>本机实测时刻与高峰时段</h3>
          <div className="pf-tools">
            {active && toggle("scheduled", "每日定时实测")}
            {select("timezone", data.zones)}
            <label>
              高峰起始小时
              <input
                type="number"
                min="0"
                max="23"
                value={c.peakStart}
                onChange={(e) => update({ peakStart: +e.target.value })}
              />
            </label>
            <label>
              结束小时（不含）
              <input
                type="number"
                min="1"
                max="24"
                value={c.peakEnd}
                onChange={(e) => update({ peakEnd: +e.target.value })}
              />
            </label>
          </div>
          {active && c.scheduled && (
            <div className="pf-tools">
              {c.times.map((time, i) => (
                <div key={i}>
                  <input
                    aria-label={"检测时刻 " + (i + 1)}
                    type="time"
                    value={time}
                    onChange={(e) =>
                      update({
                        times: c.times.map((v, j) =>
                          i === j ? e.target.value : v,
                        ),
                      })
                    }
                  />
                  <button
                    type="button"
                    disabled={c.times.length === 1}
                    aria-label={"移除时刻 " + (i + 1)}
                    onClick={() =>
                      update({ times: c.times.filter((_, j) => j !== i) })
                    }
                  >
                    ×
                  </button>
                </div>
              ))}
              <button
                type="button"
                disabled={c.times.length >= 8}
                onClick={() => update({ times: [...c.times, ""] })}
              >
                ＋ 添加时刻
              </button>
              <small>建议平峰、高峰各一次，最多 8 次</small>
            </div>
          )}
        </section>
        <section>
          <div className="pf-row">
            <h3>参与节点 · 已选 {configured.length} 台</h3>
            <div className="pf-tools">
              <input
                type="search"
                placeholder="名称、分组、UUID"
                value={query}
                onChange={(e) => search(e.target.value)}
              />
              <button
                type="button"
                onClick={() =>
                  update({
                    nodes: [
                      ...new Set([...c.nodes, ...matches.map((n) => n.uuid)]),
                    ],
                  })
                }
              >
                选择全部可见节点
              </button>
              <button
                type="button"
                onClick={() => update({ nodes: [], light: [] })}
              >
                清空
              </button>
            </div>
          </div>
          <div className="pf-scroll">
            <table>
              <thead>
                <tr>
                  <th>节点</th>
                  <th>分组</th>
                  <th>探测器</th>
                  <th>本机强制轻量</th>
                  <th>最近本机检测</th>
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
                          checked={c.nodes.includes(n.uuid)}
                          onChange={() =>
                            update({ nodes: swap(c.nodes, n.uuid) })
                          }
                        />
                        {n.name}
                        {!n.publicVisible && " · 私有"}
                      </label>
                    </td>
                    <td>{n.group || "—"}</td>
                    <td>
                      {n.phase === "queued"
                        ? "排队中"
                        : n.phase === "running"
                          ? "检测中"
                          : n.ready
                            ? n.industry === false
                              ? "基础实测 · 需升级"
                              : "就绪"
                            : "离线或需升级"}
                      {modern &&
                        n.ready &&
                        !c.light.includes(n.uuid) &&
                        ((c.modules.includes("disk") && c.standardDisk) ||
                          (c.modules.includes("ram") && c.standardMemory)) && (
                          <small className="pf-tools-note">
                            {!n.benchmarks
                              ? "分项基准需升级"
                              : [
                                  c.modules.includes("disk") &&
                                    c.standardDisk &&
                                    !n.benchmarks.includes("fio") &&
                                    "未发现 fio",
                                  c.modules.includes("ram") &&
                                    c.standardMemory &&
                                    !n.benchmarks.includes("bw_mem") &&
                                    "未发现 bw_mem",
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                          </small>
                        )}
                    </td>
                    <td>
                      <input
                        aria-label={n.name + " 本机强制轻量"}
                        type="checkbox"
                        disabled={!c.nodes.includes(n.uuid)}
                        checked={
                          c.light.includes(n.uuid) && c.nodes.includes(n.uuid)
                        }
                        onChange={() =>
                          update({ light: swap(c.light, n.uuid) })
                        }
                      />
                    </td>
                    <td>{lastState(n.last)}</td>
                    <td>
                      <button
                        type="button"
                        disabled={
                          !active ||
                          !!draft ||
                          !n.ready ||
                          !c.enabled ||
                          !c.nodes.includes(n.uuid) ||
                          n.phase !== "idle"
                        }
                        onClick={() => submit("run", { nodes: [n.uuid] })}
                      >
                        立即实测
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        <div className="pf-tools">
          <button
            type="button"
            aria-pressed="true"
            disabled={!draft}
            onClick={() => submit("save", draft)}
          >
            保存性能设置
          </button>
          <button
            type="button"
            disabled={!draft}
            onClick={() => edit(undefined)}
          >
            放弃修改
          </button>
          <button
            type="button"
            disabled={!active || !!draft || !c.enabled || !configured.length}
            onClick={() => submit("run", { nodes: c.nodes })}
          >
            本机实测全部已选节点
          </button>
          <Link to="/performance">性能天梯 →</Link>
        </div>
      </fieldset>
      <div role="status">{busy ? "正在处理…" : message}</div>
    </div>
  );
}
