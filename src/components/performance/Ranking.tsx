import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { useAllNodeMeta } from "@/hooks/useNode";
import { api, usePerformance } from "./api";
import {
  details,
  fmt,
  ladderKey,
  ladderMetrics,
  measures,
  diskNote,
  percentile,
  rankSummary,
  type Entry,
  type LadderKey,
  type Reference,
} from "./metrics";
import "./workspace.css";

import {
  fraction,
  hqKeys,
  hqLabels,
  hqPath,
  score as hardwareScore,
} from "./hardware";
const size = 50;
const labels: Record<LadderKey, string> = {
  gzip1: "单核 · Gzip",
  model: "CPU 型号",
  div17: "单核 · div16 0.17",
  div20: "单核 · div16 0.20",
  full17: "多核 · div16 0.17",
  full20: "多核 · div16 0.20",
  bw64: "内存带宽",
  fio4k: "磁盘 4K 读",
  geek6: "单核 · GB6",
  geekMulti: "多核 · GB6",
};
type Board = Reference & { items: Entry[]; metric: LadderKey };
export default function Ranking() {
  const [params, setParams] = useSearchParams();
  const hqKey =
    hqKeys.find((k) => "hq-" + k === params.get("metric")) ?? "total";
  const hardware =
    !params.has("metric") || params.get("metric")?.startsWith("hq-");
  const metric = ladderKey(params.get("metric"));
  const days = params.get("days") === "30" ? 30 : 7;
  const admin = useAuth().data?.logged_in === true;
  const meta = useAllNodeMeta();
  const overview = usePerformance(days);
  const board = useQuery({
    queryKey: [
      "performance",
      admin,
      "ladder",
      metric,
      overview.data?.reference?.commit,
    ],
    enabled: !hardware && !!overview.data?.reference?.commit,
    queryFn: ({ signal }) =>
      api<Board>(
        (admin ? "" : "public/") + "performance/ladder?metric=" + metric,
        "GET",
        undefined,
        signal,
      ),
    staleTime: 3600000,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const [search, filter] = useState("");
  const [page, go] = useState<number>();
  const nodes = overview.data?.nodes;
  const options = meta.filter((n) => nodes?.[n.uuid]);
  const selected =
    options.find((n) => n.uuid === params.get("node")) ?? options[0];
  const node = selected ? nodes?.[selected.uuid] : undefined;
  const list = board.data?.items ?? [];
  const isModel = metric === "model",
    isDisk = metric === "fio4k";
  const unit = isModel ? "MB/s" : isDisk ? "IOPS" : measures[metric][2];
  const current = board.data?.commit === overview.data?.reference?.commit;
  const ref = current ? node?.reference : undefined;
  const rank = current && !isModel ? node?.ranks?.[metric] : undefined;
  const score = isModel ? ref?.score : node?.metrics[metric]?.mid;
  const index = isModel
    ? list.findIndex((row) => row.name === ref?.name)
    : rank
      ? Math.min(list.length - 1, rank.ahead)
      : -1;
  const needle = search.trim().toLowerCase();
  const rows = needle
    ? list.filter((row) =>
        (row.name + " " + (row.model ?? "")).toLowerCase().includes(needle),
      )
    : list;
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const pos = Math.min(
    pages - 1,
    page ?? Math.max(0, Math.floor(index / size)),
  );
  const target = list[index];
  function choose(key: string, value: string) {
    const next = new URLSearchParams(params);
    next.set(key, value);
    setParams(next, { replace: true });
    filter("");
    go(undefined);
  }
  const visible = new Map<string, typeof options>();
  for (const n of options) {
    const name = nodes?.[n.uuid].reference?.name;
    if (name) visible.set(name, [...(visible.get(name) ?? []), n]);
  }
  const hardwareRows = options
    .flatMap((n) => {
      const h = nodes?.[n.uuid].hq;
      const value = h && hardwareScore(h, hqKey);
      return h && value != null && n.name.toLowerCase().includes(needle)
        ? [{ n, h, value }]
        : [];
    })
    .sort((a, b) => b.value - a.value);
  const error = overview.error ?? board.error;
  return (
    <main className="pf pf-board">
      <div className="pf-row">
        <div>
          <small>ASTER / {hardware ? "HARDWARE QUALITY" : "SPARE CORES"}</small>
          <h1>性能天梯</h1>
        </div>
        <div className="pf-tools">
          <Link to="/">首页</Link>
          {admin && (
            <Link to="/?view=theme-manage&section=performance">
              性能观测设置
            </Link>
          )}
        </div>
      </div>
      <div className="pf-tools">
        <button
          aria-pressed={hardware}
          onClick={() => choose("metric", "hq-total")}
        >
          HQ 硬件排行榜
        </button>
        <button
          aria-pressed={!hardware}
          onClick={() => choose("metric", "gzip1")}
        >
          Spare Cores 行业参考
        </button>
      </div>
      {hardware ? (
        <section>
          <div className="pf-tools">
            {hqKeys.map((k) => (
              <button
                key={k}
                aria-pressed={k === hqKey}
                onClick={() => choose("metric", "hq-" + k)}
              >
                {hqLabels[k]}
                {k === "single" || k === "multi" ? " · GB5" : ""}
              </button>
            ))}
          </div>
          <div className="pf-row">
            <p>
              按各节点最近一次有效成绩排序。分位由 HQ 返回，综合分受已测项目与
              GPU 影响。
            </p>
            <input
              type="search"
              aria-label="搜索节点"
              placeholder="搜索节点"
              value={search}
              onChange={(e) => filter(e.target.value)}
            />
          </div>
          {!hardwareRows.length ? (
            <p className="pf-empty">
              {overview.error?.message ||
                (overview.isPending ? "正在读取成绩…" : "暂无此项成绩")}
            </p>
          ) : (
            <div className="pf-scroll">
              <table>
                <thead>
                  <tr>
                    <th>节点</th>
                    <th>{hqLabels[hqKey]}得分</th>
                    <th>HQ 分位 / 基准</th>
                    <th>计分项目</th>
                    <th>检测时间</th>
                  </tr>
                </thead>
                <tbody>
                  {hardwareRows.map(({ n, h, value }) => (
                    <tr
                      key={n.uuid}
                      data-selected={params.get("node") === n.uuid}
                    >
                      <td>
                        <Link to={hqPath(n.uuid, hqKey)}>{n.name}</Link>
                      </td>
                      <td>
                        <div className="pf-score">
                          <i
                            style={{
                              width:
                                (100 * value) / (hardwareRows[0].value || 1) +
                                "%",
                            }}
                          />
                          <b>{fmt(value)}</b>
                        </div>
                      </td>
                      <td>{fraction(h, hqKey)}</td>
                      <td>
                        {(["cpu", "memory", "disk", "gpu"] as const)
                          .filter((k) => h.scores[k] != null)
                          .map((k) => hqLabels[k])
                          .join(" · ")}
                      </td>
                      <td>{new Date(h.at).toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : (
        <section>
          <div className="pf-tools">
            {ladderMetrics.map((m) => (
              <button
                key={m}
                aria-pressed={m === metric}
                onClick={() => choose("metric", m)}
              >
                {labels[m]}
              </button>
            ))}
          </div>
          {error ? (
            <p role="alert">{error.message}</p>
          ) : !overview.isPending && !overview.data?.reference?.commit ? (
            <p className="pf-empty">
              暂无公开的性能参考。请确认已启用性能观测并更新插件至 1.31.0。
            </p>
          ) : !board.data ? (
            <p>正在读取本地参考库…</p>
          ) : (
            <>
              <div className="pf-row">
                <h3>
                  {labels[metric]} · {list.length}{" "}
                  {isModel ? "款处理器" : "条云实例记录"}
                </h3>
                <small>
                  <a
                    href={
                      "https://github.com/SpareCores/sc-inspector-data/tree/" +
                      board.data.commit
                    }
                    target="_blank"
                    rel="noreferrer"
                  >
                    Spare Cores ↗
                  </a>{" "}
                  · {board.data.date} · Aster 筛选汇总 ·{" "}
                  <a
                    href="https://creativecommons.org/licenses/by-sa/4.0/"
                    target="_blank"
                    rel="noreferrer"
                  >
                    CC BY-SA 4.0
                  </a>
                </small>
              </div>
              <p>
                {isModel
                  ? "按各型号单线程 Gzip 实测中位数排序。同型号 VPS 的配额与调度表现可能不同。"
                  : isDisk
                    ? diskNote
                    : metric === "gzip1"
                      ? "单线程 Gzip 级别 1，固定 Dickens 文本。排名仅覆盖收录的云实例，反映压缩吞吐。"
                      : metric === "bw64"
                        ? "LMbench · bw_mem 64M rd，按实例全部逻辑 CPU 的总读取带宽排序。"
                        : metric.startsWith("geek")
                          ? "Geekbench 6.7.1 · 仅收录相同版本的测试结果。"
                          : "stress-ng " +
                            (metric.endsWith("17") ? "0.17.08" : "0.20.01") +
                            " · div16 · 10 秒，" +
                            (metric.startsWith("full")
                              ? "使用实例全部逻辑 CPU。"
                              : "使用单个工作线程。")}
              </p>
              {selected && (
                <div className="pf-row pf-location">
                  <select
                    aria-label="定位节点"
                    value={selected.uuid}
                    onChange={(e) => choose("node", e.target.value)}
                  >
                    {options.map((n) => (
                      <option key={n.uuid} value={n.uuid}>
                        {n.name}
                      </option>
                    ))}
                  </select>
                  <strong title={rank && rankSummary(rank)}>
                    {isModel
                      ? ref
                        ? ref.name + " · #" + ref.rank + " / " + ref.total
                        : "型号未收录"
                      : rank
                        ? days +
                          " 天中位数 " +
                          fmt(score) +
                          " " +
                          unit +
                          " · " +
                          percentile(rank)
                        : "暂无对应的标准实测"}
                  </strong>
                  <div className="pf-tools">
                    <button
                      disabled={index < 0}
                      onClick={() => {
                        filter("");
                        go(undefined);
                        requestAnimationFrame(() =>
                          document
                            .querySelector(".pf-board tr[data-selected=true]")
                            ?.scrollIntoView({ block: "center" }),
                        );
                      }}
                    >
                      定位参考位置
                    </button>
                    <Link
                      to={details(selected.uuid, isModel ? "gzip1" : metric)}
                    >
                      节点实测 ↗
                    </Link>
                  </div>
                </div>
              )}
              <div className="pf-row">
                <input
                  type="search"
                  placeholder="搜索 CPU 型号或云实例"
                  aria-label="搜索性能天梯"
                  value={search}
                  onChange={(e) => {
                    filter(e.target.value);
                    go(0);
                  }}
                />
                <div className="pf-tools">
                  <button disabled={!pos} onClick={() => go(pos - 1)}>
                    上一页
                  </button>
                  <span>
                    {pos + 1} / {pages}
                  </span>
                  <button
                    disabled={pos + 1 >= pages}
                    onClick={() => go(pos + 1)}
                  >
                    下一页
                  </button>
                </div>
              </div>
              {rows.length ? (
                <div className="pf-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>名次</th>
                        <th>{isModel ? "CPU 型号" : "云实例"}</th>
                        <th>{isModel ? "样本数" : "CPU 型号"}</th>
                        <th>实测 · {unit}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.slice(pos * size, (pos + 1) * size).map((row) => (
                        <tr
                          key={row.name + " " + row.model}
                          data-selected={row === target}
                        >
                          <td>#{row.rank}</td>
                          <td>
                            <b>{row.name}</b>
                            {row === target && !isModel && (
                              <small className="pf-marker">本机附近</small>
                            )}
                            {isModel &&
                              visible.get(row.name)?.map((n) => (
                                <Link
                                  key={n.uuid}
                                  className="pf-marker"
                                  to={details(n.uuid, "gzip1")}
                                >
                                  {n.name}
                                </Link>
                              ))}
                          </td>
                          <td>{isModel ? row.count : row.model || "—"}</td>
                          <td>
                            <div className="pf-score">
                              <i
                                style={{
                                  width:
                                    (100 * row.score) / list[0].score + "%",
                                }}
                              />
                              <b>{fmt(row.score)}</b>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="pf-empty">没有匹配的记录</p>
              )}
            </>
          )}
        </section>
      )}
    </main>
  );
}
