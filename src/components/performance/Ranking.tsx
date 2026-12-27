import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useAllNodeMeta } from "@/hooks/useNode";
import { useThemeSettings } from "@/hooks/useThemeSettings";
import { useAuth } from "@/hooks/useAuth";
import { calculateCostSummary, getExchangeRates } from "@/utils/cost";
import { usePerformance } from "./api";
import {
  channel,
  change,
  compare,
  details,
  fmt,
  groups,
  keys,
  lower,
  measures,
  primary,
  type Metric,
  type Sort,
} from "./metrics";
import "./workspace.css";
const uses = [
  ["建站", "single"],
  ["数据库", "randReadP99"],
  ["Docker", "copy"],
  ["下载", "down"],
  ["游戏", "rtt"],
  ["备份", "seqWrite"],
] as const;
const sorts = {
  mid: "实测中位数",
  peak: "高峰表现",
  stability: "高峰波动",
  value: "每元性能",
};
export default function Ranking() {
  const [params] = useSearchParams();
  const [metric, set] = useState<Metric>(
    keys.find((m) => m === params.get("metric")) ?? "multi",
  );
  const [days, range] = useState(params.get("days") === "30" ? 30 : 7);
  const [sort, order] = useState<Sort>("mid");
  const [search, filter] = useState("");
  const [cohort, group] = useState("");
  const meta = useAllNodeMeta(),
    admin = useAuth().data?.logged_in === true;
  const { costRateApiUrl, costIgnoredNodes } = useThemeSettings();
  const rates = useQuery({
    queryKey: ["cost-rates", costRateApiUrl],
    queryFn: () => getExchangeRates(costRateApiUrl),
    staleTime: 3600000,
    enabled: sort === "value",
    retry: 1,
  });
  const { data, error, isPending, refetch } = usePerformance(days);
  const byId = new Map(meta.map((n) => [n.uuid, n]));
  const prices = new Map<string, number>();
  if (rates.data && sort === "value") {
    for (const row of calculateCostSummary(
      meta,
      costIgnoredNodes,
      rates.data.rates,
    ).details)
      if (row.counted && row.monthlyCny > 0)
        prices.set(row.uuid, row.monthlyCny);
  }
  const ranked = data ? compare(data, metric, sort, prices) : [];
  const cohorts = [...new Set(ranked.map((r) => r.stats.cohort))];
  const target = params.get("node");
  const visible = ranked.filter(
    (r) =>
      (!cohort || cohort === r.stats.cohort) &&
      [r.id, byId.get(r.id)?.name, byId.get(r.id)?.group]
        .join(" ")
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  );
  const [kind, label, unit] = measures[metric];
  const asc = sort === "stability" || lower(metric);
  function choose(m: Metric) {
    set(m);
    group("");
    if (lower(m) && sort === "value") order("mid");
  }
  return (
    <main className="pf pf-board">
      <div className="pf-row">
        <div>
          <small>ASTER / PERFORMANCE</small>
          <h1>性能排行榜</h1>
        </div>
        <div className="pf-tools">
          <Link to="/">首页</Link>
          {admin && (
            <Link to="/?view=theme-manage&section=performance">
              性能观测设置
            </Link>
          )}
          {[7, 30].map((n) => (
            <button
              key={n}
              aria-pressed={days === n}
              onClick={() => {
                range(n);
                group("");
              }}
            >
              {n} 天
            </button>
          ))}
          <button onClick={() => void refetch()}>刷新</button>
        </div>
      </div>
      <section>
        <div className="pf-row">
          <div className="pf-tools">
            {primary.map((m) => (
              <button
                key={m}
                aria-pressed={kind === measures[m][0]}
                onClick={() => choose(m)}
              >
                {groups[measures[m][0]]}
              </button>
            ))}
          </div>
          <div className="pf-tools">
            <small>按场景选指标</small>
            {uses.map(([name, m]) => (
              <button
                key={name}
                onClick={() => choose(m)}
                title={measures[m][1]}
              >
                {name}
              </button>
            ))}
          </div>
        </div>
        <div className="pf-tools">
          <select
            aria-label="排名指标"
            value={metric}
            onChange={(e) => choose(e.target.value as Metric)}
          >
            {keys
              .filter((m) => measures[m][0] === kind)
              .map((m) => (
                <option key={m} value={m}>
                  {measures[m][1]}
                </option>
              ))}
          </select>
          <select
            aria-label="排名方式"
            value={sort}
            onChange={(e) => {
              order(e.target.value as Sort);
              group("");
            }}
          >
            {(Object.keys(sorts) as Sort[]).map((s) => (
              <option
                key={s}
                value={s}
                disabled={s === "value" && lower(metric)}
              >
                {sorts[s]}
              </option>
            ))}
          </select>
          <select
            aria-label="对比组"
            value={cohort}
            onChange={(e) => group(e.target.value)}
          >
            <option value="">全部组 · 分组排名</option>
            {cohorts.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
          <input
            type="search"
            placeholder="搜索节点、分组"
            value={search}
            onChange={(e) => filter(e.target.value)}
          />
        </div>
        <div className="pf-row">
          <h3>
            {label} · {sorts[sort]} {asc ? "↑ 越低越好" : "↓ 越高越好"}
          </h3>
          {data && (
            <small>
              {kind === "net" ? channel(data) + " · " : ""}
              {data.timezone} · 高峰 {data.peakStart}:00–{data.peakEnd}:00 ·{" "}
              {visible.length} 台
            </small>
          )}
        </div>
        <small>
          仅同组比较，搜索保留原名次。
          {sort === "value"
            ? "实测中位数除以折合人民币月费，仅含计费有效节点。"
            : sort === "stability"
              ? "按高峰相对平峰的变化绝对值升序，两个时段各需至少两次且基准非零。"
              : "分数相同并列。单台样本不标名次。"}
          {kind === "net" &&
            data?.network === "panel" &&
            "面板短传包含 HTTP 连接耗时，不能代表端口峰值。"}
        </small>
        {sort === "value" && rates.isError && (
          <p>汇率不可用，暂无法计算每元性能。</p>
        )}
        {!visible.length ? (
          <p className="pf-empty">
            {error?.message ||
              (isPending || (sort === "value" && rates.isPending)
                ? "正在计算排名…"
                : "暂无符合条件的实测样本。请检查观测范围、检测项目与时间窗口。")}
          </p>
        ) : (
          <div className="pf-scroll">
            <table>
              <thead>
                <tr>
                  <th>名次</th>
                  <th>节点 / 分组</th>
                  <th>{sorts[sort]}</th>
                  <th>平峰</th>
                  <th>高峰</th>
                  <th>变化</th>
                  {sort === "value" && <th>月费</th>}
                  <th>样本</th>
                  <th>最近实测</th>
                </tr>
              </thead>
              {cohorts.map((c) => {
                const list = visible.filter((r) => r.stats.cohort === c);
                if (!list.length) return null;
                const max = Math.max(...list.map((r) => r.value));
                return (
                  <tbody key={c}>
                    <tr>
                      <th colSpan={sort === "value" ? 9 : 8}>
                        {c} · {list[0].total} 台
                      </th>
                    </tr>
                    {list.map((r) => {
                      const node = byId.get(r.id);
                      return (
                        <tr key={r.id} data-selected={r.id === target}>
                          <td>
                            <b>{r.total === 1 ? "—" : "#" + r.rank}</b>
                          </td>
                          <td>
                            <Link to={details(r.id, metric)}>
                              {node?.name || r.id}
                            </Link>{" "}
                            <small>{node?.group}</small>
                          </td>
                          <td>
                            <div className="pf-score">
                              <i
                                style={{
                                  width:
                                    (max ? (100 * r.value) / max : 0) + "%",
                                }}
                              />
                              <b>
                                {fmt(r.value)}{" "}
                                {sort === "stability"
                                  ? "%"
                                  : unit + (sort === "value" ? "/元" : "")}
                              </b>
                            </div>
                          </td>
                          <td>{fmt(r.stats.day)}</td>
                          <td>{fmt(r.stats.peak)}</td>
                          <td>{change(r.stats)}</td>
                          {sort === "value" && (
                            <td>¥{fmt(prices.get(r.id))}</td>
                          )}
                          <td>{r.stats.count}</td>
                          <td>{new Date(r.stats.at).toLocaleString()}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                );
              })}
            </table>
          </div>
        )}
      </section>
    </main>
  );
}
