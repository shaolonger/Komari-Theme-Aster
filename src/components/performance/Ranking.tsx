import { useWorkspaceState } from "@/components/shell/WorkspaceMemory";
import { HomeLink } from "@/components/shell/HomeLink";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { useAllNodeMeta } from "@/hooks/useNode";
import { api, usePerformance } from "./api";
import { fmt, type Entry } from "./metrics";
import "./workspace.css";

import {
  fraction,
  incomplete,
  hqKeys,
  hqLabels,
  hqPath,
  score as hardwareScore,
} from "./hardware";
export default function Ranking() {
  const [params, setParams] = useSearchParams();
  const hqKey =
    hqKeys.find((k) => "hq-" + k === params.get("metric")) ?? "total";
  const hardware = params.get("metric") !== "model";
  const admin = useAuth().data?.logged_in === true;
  const meta = useAllNodeMeta(),
    overview = usePerformance();
  const board = useQuery({
    queryKey: ["performance", admin, "model"],
    enabled: !hardware,
    queryFn: ({ signal }) =>
      api<{ items: Entry[]; date: string }>(
        (admin ? "" : "public/") + "performance/ladder?metric=model",
        "GET",
        undefined,
        signal,
      ),
    staleTime: 300000,
    retry: false,
  });
  const [search, filter] = useWorkspaceState("search", "");
  const needle = search.trim().toLowerCase();
  const nodes = overview.data?.nodes;
  const options = meta.filter((n) => nodes?.[n.uuid]);
  function choose(key: string, value: string) {
    const next = new URLSearchParams(params);
    next.set(key, value);
    setParams(next);
    filter("");
  }
  const hardwareRows = options
    .flatMap((n) => {
      const h = nodes?.[n.uuid].hq;
      const value = h && hardwareScore(h, hqKey);
      return h &&
        (hqKey !== "total" || !incomplete(h)) &&
        value != null &&
        n.name.toLowerCase().includes(needle)
        ? [{ n, h, value }]
        : [];
    })
    .sort((a, b) => b.value - a.value);

  return (
    <main className="pf pf-board">
      <div className="pf-row">
        <div>
          <small>ASTER / {hardware ? "HARDWARE QUALITY" : "SPARE CORES"}</small>
          <h1>性能天梯</h1>
        </div>
        <div className="pf-tools">
          <HomeLink>首页</HomeLink>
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
          onClick={() => choose("metric", "model")}
        >
          Spare Cores 型号参考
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
              按各节点最近一次有效成绩排序。分位来自{" "}
              <a
                href="https://github.com/xykt/HardwareQuality"
                target="_blank"
                rel="noreferrer"
              >
                https://github.com/xykt/HardwareQuality
              </a>
              ，综合榜仅收录 CPU、内存与磁盘均完整的成绩，GPU 会影响总分。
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
          <div className="pf-row">
            <h2>Spare Cores · CPU 型号单核参考</h2>
            <input
              type="search"
              aria-label="搜索 CPU 型号"
              placeholder="搜索 CPU 型号"
              value={search}
              onChange={(e) => filter(e.target.value)}
            />
          </div>
          <p>
            按公开云实例的单核 Gzip 中位数排序，与 HQ 成绩分开显示。
            {board.data?.date}
          </p>
          {board.data ? (
            <div className="pf-scroll">
              <table>
                <thead>
                  <tr>
                    <th>名次</th>
                    <th>处理器</th>
                    <th>单核 MB/s</th>
                  </tr>
                </thead>
                <tbody>
                  {board.data.items
                    .filter((item) => item.name.toLowerCase().includes(needle))
                    .map((item) => (
                      <tr key={item.name}>
                        <td>{item.rank}</td>
                        <td>{item.name}</td>
                        <td>{fmt(item.score)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p>{board.error?.message || "正在读取型号…"}</p>
          )}
        </section>
      )}
    </main>
  );
}
