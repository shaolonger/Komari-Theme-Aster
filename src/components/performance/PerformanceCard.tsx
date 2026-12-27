import { useState } from "react";
import { Link } from "react-router-dom";
import {
  Cpu,
  MemoryStick,
  HardDrive,
  Network,
  ArrowUpRight,
} from "lucide-react";
import { useNodeMeta } from "@/hooks/useNode";
import { usePerformance } from "./api";
import {
  channel,
  change,
  delta,
  details,
  fmt,
  groups,
  measures,
  position,
  primary,
} from "./metrics";
import "./card.css";

const icons = [Cpu, MemoryStick, HardDrive, Network];
export default function PerformanceCard({ uuid }: { uuid: string }) {
  const { data, isError } = usePerformance();
  const [peak, showPeak] = useState(false);
  const node = data?.nodes[uuid];
  const model = useNodeMeta(uuid)?.cpu_name;
  if (!node || !data)
    return (
      <small>
        {isError ? "性能摘要不可用" : data ? "未公开实测" : "正在读取性能摘要…"}
      </small>
    );
  const ref = node.reference;
  const drop = primary
    .map((m) => ({ m, d: delta(node.metrics[m]) }))
    .filter((v) => v.d != null && v.d < 0)
    .sort((a, b) => Number(a.d) - Number(b.d))[0];
  return (
    <div className="crystal-panel perf-card">
      <header>
        <strong>性能 · 7 天</strong>

        <div className="crystal-family-tabs">
          <button
            type="button"
            aria-pressed={!peak}
            onClick={() => showPeak(false)}
          >
            同组排名
          </button>
          <button
            type="button"
            aria-pressed={peak}
            onClick={() => showPeak(true)}
          >
            高峰变化
          </button>
        </div>
      </header>
      <div className="perf-tiles">
        {primary.map((m, i) => {
          const s = node.metrics[m],
            Icon = icons[i],
            group = measures[m][0];
          return (
            <Link
              key={m}
              data-perf={group}
              to={details(uuid, m)}
              title={
                (m === "down" ? channel(data) + " · " : "") +
                measures[m][1] +
                " · " +
                (s
                  ? s.count + " 次，最近 " + new Date(s.at).toLocaleString()
                  : "暂无结果")
              }
            >
              <b>
                <Icon aria-hidden />
                {groups[group]}
              </b>
              <strong>{fmt(s?.mid)}</strong>
              <small>
                {m === "down" && data.network === "panel"
                  ? "短传"
                  : m === "randRead"
                    ? "4K 读"
                    : m === "multi"
                      ? node.threads
                        ? node.threads + "T"
                        : "压缩"
                      : "复制"}{" "}
                {measures[m][2]}
              </small>
              <span>
                {!s ? "待实测" : peak ? change(s) : position(data, m, uuid)}
              </span>
            </Link>
          );
        })}
      </div>
      {model && (
        <Link
          className="pf-model"
          to={details(uuid, "single")}
          title={ref ? ref.source + " · " + ref.date : model}
        >
          <span>{model}</span>
          <b>
            {ref
              ? "型号单核 #" + ref.rank + "/" + ref.total
              : "单线程 " +
                fmt(node.metrics.single?.mid) +
                (node.metrics.single ? " MB/s" : "")}
          </b>
        </Link>
      )}
      <footer>
        <span>
          {node.profile === "light" ? "轻量 · " : ""}
          {drop
            ? "高峰降幅最大 · " +
              groups[measures[drop.m][0]] +
              " " +
              change(node.metrics[drop.m])
            : "全时段中位数"}
        </span>
        <Link to="/performance">
          性能排行
          <ArrowUpRight aria-hidden />
        </Link>
      </footer>
    </div>
  );
}
