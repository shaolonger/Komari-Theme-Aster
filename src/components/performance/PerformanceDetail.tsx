import { useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { usePingMini } from "@/hooks/usePingMini";
import { useNodeMeta } from "@/hooks/useNode";
import { api, useHistory, usePerformance } from "./api";
import {
  change,
  channel,
  fmt,
  groups,
  keys,
  lastState,
  lower,
  measures,
  headline,
  measurementHint,
  utilization,
  diskNote,
  percentile,
  rankSummary,
  ladderKey,
  primary,
  type Metric,
  type Point,
} from "./metrics";
import "./workspace.css";

function Trend({
  points,
  metric,
  zone,
}: {
  points: Point[];
  metric: Metric;
  zone: string;
}) {
  const [hover, select] = useState<Point>();
  if (!points.length) return <p className="pf-empty">此时段暂无可比样本</p>;
  const first = points[0],
    last = points[points.length - 1],
    current = hover && points.includes(hover) ? hover : last;
  const max = Math.max(...points.map((p) => p.v)),
    min = Math.min(...points.map((p) => p.v));
  const x = (p: Point) =>
    last.at === first.at
      ? 350
      : 10 + (680 * (p.at - first.at)) / (last.at - first.at);
  const y = (p: Point) =>
    max === min ? 100 : 180 - (160 * (p.v - min)) / (max - min);
  const path = points
    .map(
      (p, i) =>
        (!i || p.at - points[i - 1].at > 36 * 3600000 ? "M" : "L") +
        x(p) +
        "," +
        y(p),
    )
    .join(" ");
  return (
    <>
      <div className="pf-row">
        <strong>
          {new Date(current.at).toLocaleString("zh-CN", { timeZone: zone })} ·{" "}
          {current.peak ? "高峰" : "平峰"}
        </strong>
        <b>
          {fmt(current.v)} {measures[metric][2]}
        </b>
      </div>
      <svg
        className="pf-plot"
        viewBox="0 0 700 200"
        role="img"
        aria-label={measures[metric][1] + "实测趋势"}
        onMouseLeave={() => select(undefined)}
        onPointerMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect(),
            px = ((e.clientX - rect.left) / rect.width) * 700;
          select(
            points.reduce((a, b) =>
              Math.abs(x(b) - px) < Math.abs(x(a) - px) ? b : a,
            ),
          );
        }}
      >
        {[20, 60, 100, 140, 180].map((h) => (
          <path
            key={h}
            d={"M10," + h + "h680"}
            stroke="currentColor"
            opacity=".11"
          />
        ))}
        <path
          d={path}
          stroke="var(--pf-blue)"
          strokeWidth="2"
          strokeLinejoin="round"
          fill="none"
        />
        {points.map((p, i) => (
          <circle
            key={i}
            cx={x(p)}
            cy={y(p)}
            r={p === current ? 5 : 3}
            fill={p.peak ? "var(--pf-gold)" : "var(--pf-blue)"}
          />
        ))}
      </svg>
      <div className="pf-row">
        <small>{first.day}</small>
        <span>
          最低 {fmt(min)}　最高 {fmt(max)}　共 {points.length} 次
        </span>
        <small>{last.day}</small>
      </div>
      <input
        aria-label="逐次查看样本"
        type="range"
        min={0}
        max={points.length - 1}
        value={points.indexOf(current)}
        onChange={(e) => select(points[+e.target.value])}
      />
    </>
  );
}
export default function PerformanceDetail({
  uuid,
  initial,
}: {
  uuid: string;
  initial: string | null;
}) {
  const [days, setDays] = useState(7);
  const [selected, select] = useState<Metric | undefined>(
    keys.find((k) => k === initial),
  );
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const admin = useAuth().data?.logged_in === true;
  const overview = usePerformance(days),
    history = useHistory(uuid),
    data = overview.data;
  const model = useNodeMeta(uuid)?.cpu_name;
  const ping = usePingMini(uuid);
  const node = data?.nodes[uuid];
  if (!data || !node)
    return (
      <div className="pf">
        <section>
          <h3>性能观测</h3>
          <p>
            {overview.error?.message ||
              (data
                ? "此节点尚未启用性能观测，或管理员未公开测量结果。"
                : "正在获取实测数据…")}
          </p>
          {admin && (
            <Link to="/?view=theme-manage&section=performance">
              配置性能观测 →
            </Link>
          )}
        </section>
      </div>
    );
  const active =
      selected ??
      headline(node).find((m) => node.metrics[m]) ??
      keys.find((m) => node.metrics[m]) ??
      "gzip1",
    stats = node.metrics[active],
    ref = node.reference;
  const series = history.data?.series[active];
  const points =
    series?.basis === stats?.basis
      ? (series?.points.slice(0, stats?.count).reverse() ?? [])
      : [];
  const rank = node.ranks?.[active];
  const usage = utilization(node, active);
  const distribution =
    history.data?.commit === data.reference?.commit
      ? history.data?.distributions?.[active]
      : undefined;
  const cpu = headline(node)[0],
    cpuStat = node.metrics[cpu];
  async function run() {
    setBusy(true);
    try {
      const r = await api<{ queued: number }>("performance/run", "POST", {
        nodes: [uuid],
      });
      setNotice(
        r.queued
          ? "已排队，探测器空闲时执行。稍后刷新查看结果。"
          : "已在队列中或距上次检测不足 1 分钟",
      );
    } catch (e) {
      setNotice(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="pf">
      <div className="pf-row">
        <h2>性能实测</h2>
        <div className="pf-tools">
          {[7, 30].map((n) => (
            <button
              key={n}
              aria-pressed={days === n}
              onClick={() => setDays(n)}
            >
              {n} 天
            </button>
          ))}
          <button
            onClick={() => {
              void overview.refetch();
              void history.refetch();
              setNotice("");
            }}
          >
            刷新
          </button>
          {admin && (
            <button disabled={busy} onClick={run}>
              立即实测
            </button>
          )}
          <Link
            to={
              "/performance?metric=" +
              ladderKey(active) +
              "&node=" +
              uuid +
              "&days=" +
              days
            }
          >
            性能天梯 ↗
          </Link>
        </div>
      </div>
      {notice && <p role="status">{notice}</p>}
      <section className="pf-overview">
        <div className="pf-row">
          <h3>{model || "CPU 型号未公开"}</h3>
          <small>
            {node.profile === "light" ? "轻量 · " : ""}
            {data.reference?.date
              ? "Spare Cores · " + data.reference.date
              : "本机实测"}
          </small>
        </div>
        <div className="pf-kpis">
          <button onClick={() => select(cpu)} aria-pressed={active === cpu}>
            <small>
              {measures[cpu][1]} · {days} 天中位数
            </small>
            <b>
              {fmt(cpuStat?.mid)} <small>{measures[cpu][2]}</small>
            </b>
          </button>
          <Link
            to={
              "/performance?metric=" +
              ladderKey(cpu) +
              "&node=" +
              uuid +
              "&days=" +
              days
            }
          >
            <small>单核实测 · 云实例</small>
            <b>
              {node.ranks?.[cpu] ? percentile(node.ranks[cpu]) : "暂无可比基准"}
            </b>
          </Link>
          <Link to={"/performance?metric=model&node=" + uuid}>
            <small>型号单核 · Gzip</small>
            <b>{ref ? "#" + ref.rank + " / " + ref.total : "型号未收录"}</b>
          </Link>
        </div>
        {usage && (
          <div className="pf-usage">
            <b>{usage.caption}</b>
            <progress
              max={100}
              value={Math.min(100, usage.percent)}
              aria-label={usage.caption}
            />
            <small>
              {channel(data)} ·{" "}
              {data.network === "panel"
                ? "短传包含建连时间，不能代表端口峰值。"
                : "反映当前线路的实测吞吐。"}
              {usage.percent > 100 &&
                " 实测超过额定值，请核对带宽设置或突发能力。"}
            </small>
          </div>
        )}
        {rank?.estimated && <p>{diskNote}</p>}
        {stats &&
          !usage &&
          !rank &&
          (headline(node).includes(active) ||
            active.startsWith("down") ||
            active.startsWith("up")) && (
            <p>
              {measurementHint(active, node.profile === "light", data.network)}
            </p>
          )}
        {stats && rank && distribution && (
          <div className="pf-distribution">
            <div className="pf-row">
              <b>
                {measures[active][1]} · {percentile(rank)}
              </b>
              <small>{rankSummary(rank)}</small>
            </div>
            <div className="pf-bars" aria-label="公开样本性能分布">
              {distribution.bins.map((count, i) => (
                <i
                  key={i}
                  title={count + " 条"}
                  style={{
                    height:
                      (100 * count) / Math.max(...distribution.bins) + "%",
                  }}
                />
              ))}
              <span
                title={"本机 " + fmt(stats.mid)}
                style={{
                  left: 100 * Math.min(1, stats.mid / distribution.max) + "%",
                }}
              />
            </div>
            <div className="pf-row">
              <small>0</small>
              <b>
                本机 {fmt(stats.mid)} {measures[active][2]}
              </b>
              <small>
                {fmt(distribution.max)} {measures[active][2]}
              </small>
            </div>
          </div>
        )}
      </section>
      {ref && history.data?.neighbors && (
        <details>
          <summary>查看相邻 CPU 型号 · {ref.source}</summary>
          <div className="pf-scroll">
            <table>
              <thead>
                <tr>
                  <th>型号排名</th>
                  <th>型号</th>
                  <th>单核 Gzip · MB/s</th>
                </tr>
              </thead>
              <tbody>
                {history.data.neighbors.map((r) => (
                  <tr key={r.model} data-selected={r.current}>
                    <td>#{r.rank}</td>
                    <td>{r.model}</td>
                    <td>{fmt(r.score)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>参考表按 CPU 型号比较，VPS 实测受共享资源与配额影响，单独排名。</p>
        </details>
      )}
      {history.data?.last && (
        <small>最近一次本机检测 · {lastState(history.data.last)}</small>
      )}
      <div className="pf-split">
        <section>
          <h3>分项中位数</h3>
          <small>点选任意指标查看趋势。↓ 表示越小越好</small>
          <div className="pf-scroll">
            <table>
              <thead>
                <tr>
                  <th>指标</th>
                  <th>全时段</th>
                  <th>平峰</th>
                  <th>高峰</th>
                  <th>变化</th>
                  <th>行业参考 / 利用率</th>
                </tr>
              </thead>
              {primary.map((m) => {
                const g = measures[m][0];
                return (
                  <tbody key={g}>
                    <tr>
                      <th colSpan={6}>
                        {groups[g]} ·{" "}
                        {g === "net"
                          ? channel(data)
                          : g === "cpu"
                            ? "单核优先"
                            : g === "ram"
                              ? "内存缓冲区"
                              : "直读写 QD1"}
                      </th>
                    </tr>
                    {keys
                      .filter(
                        (k) =>
                          measures[k][0] === g &&
                          (node.metrics[k] || k === m || k === active),
                      )
                      .map((k) => {
                        const s = node.metrics[k],
                          rate = utilization(node, k);
                        return (
                          <tr
                            key={k}
                            data-selected={active === k}
                            onClick={() => select(k)}
                          >
                            <td>
                              <button type="button" aria-pressed={active === k}>
                                {measures[k][1]} {lower(k) ? "↓" : ""}
                              </button>
                            </td>
                            <td>
                              <b>{fmt(s?.mid)}</b>{" "}
                              <small>{measures[k][2]}</small>
                            </td>
                            <td>{fmt(s?.day)}</td>
                            <td>{fmt(s?.peak)}</td>
                            <td>{change(s)}</td>
                            <td
                              title={
                                rate?.caption ??
                                (node.ranks?.[k] && rankSummary(node.ranks[k]))
                              }
                            >
                              {rate
                                ? "达 " + rate.text
                                : percentile(node.ranks?.[k])}
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                );
              })}
            </table>
          </div>
        </section>
        <section>
          <div className="pf-row">
            <h3>{measures[active][1]}趋势</h3>
            <span className="pf-key">
              ● 平峰　<b>● 高峰</b>
            </span>
          </div>
          <p>
            {data.timezone} · 高峰 {data.peakStart}:00–{data.peakEnd}:00
          </p>
          {history.error ? (
            <p>{history.error.message}</p>
          ) : history.isPending ? (
            <p>正在读取趋势…</p>
          ) : (
            <Trend points={points} metric={active} zone={data.timezone} />
          )}
          <p>
            平峰 {stats?.dayCount ?? 0} 次 · 高峰 {stats?.peakCount ?? 0}{" "}
            次。变化为高峰相对平峰的中位数变化，基准为零时留空。
          </p>
          {stats && !rank && !usage && (
            <small>此项仅展示本机实测，没有同口径的行业排名。</small>
          )}
          {measures[active][0] === "net" && (
            <p>
              主页 Ping · 最近一小时丢包{" "}
              {ping.loss == null ? "—" : fmt(ping.loss) + "%"}　
              <Link to={"/instance/" + uuid + "?focus=ping"}>
                查看各线路趋势 →
              </Link>
            </p>
          )}
          <details>
            <summary>如何解读这些数据</summary>
            <p>
              单核行业实测使用 Spare Cores 的 Dickens 文本，Gzip 级别
              1，两次取快。型号榜按公开实例的单核中位数排序，仅代表已收录的型号。旧版
              zlib 测试使用固定输入，最多 4
              线程。轻量模式并发与单线程共用一次测量。内存读写包含缓存效果，随机索引耗时包含
              Python 循环开销。磁盘仅测探测器所在文件系统，压力为系统最近 10
              秒的等待占比。
            </p>
            <p>
              {data.network === "panel"
                ? "面板短传为 64 KiB HTTP 请求的有效吞吐，含建连时间。极差取三次请求的最大耗时减最小耗时，不能代表端口峰值带宽。"
                : "网络使用已配置线路的新测速样本，只保留当前端点与参数的结果。请从网络检测运行对应测速方案。"}
            </p>
            <p>
              只统计当前测试条件下的有效结果。设备、探测模式、网络目标变化后，单独统计新条件下的记录。未启用或跳过的项目留空。
            </p>
          </details>
          {admin && (
            <Link to="/?view=theme-manage&section=performance">
              调整性能观测 →
            </Link>
          )}
        </section>
      </div>
    </div>
  );
}
