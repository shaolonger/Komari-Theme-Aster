import { useState } from "react";
import { Link } from "react-router-dom";
import {
  Cpu,
  MemoryStick,
  HardDrive,
  Monitor,
  ArrowUpRight,
} from "lucide-react";
import { useNodeMeta } from "@/hooks/useNode";
import { usePerformance } from "./api";
import {
  diskNote,
  change,
  delta,
  details,
  fmt,
  groups,
  measures,
  headline,
  measurementHint,
  percentile,
  rankSummary,
  rankTone,
} from "./metrics";
import "./card.css";

import {
  components,
  fraction,
  hqLabels,
  hqPath,
  type Hardware,
} from "./hardware";
const icons = [Cpu, MemoryStick, HardDrive];
function HardwareCard({
  h,
  uuid,
  model,
}: {
  h: Hardware;
  uuid: string;
  model?: string;
}) {
  const readings = {
    cpu: "GB5 单核 " + fmt(h.single),
    memory: "延迟 " + fmt(h.latency) + " ns",
    disk: "4K 读 " + fmt(h.iops) + " IOPS",
    gpu: "GB5 " + fmt(h.compute),
    total: "",
  };
  const parts = components(h);
  const time = new Date(h.at);
  return (
    <div className="crystal-panel perf-card hq-card">
      <header>
        <strong>
          硬件性能 <small>HQ</small>
        </strong>
        <Link to={hqPath(uuid)}>
          综合 <b>{fmt(h.scores.total)}</b>{" "}
          <small>{fraction(h, "total")}</small>
        </Link>
      </header>
      <div
        className="perf-tiles"
        style={{
          gridTemplateColumns: "repeat(" + parts.length + ", minmax(0,1fr))",
        }}
      >
        {parts.map((k) => {
          const Icon = {
            cpu: Cpu,
            gpu: Monitor,
            memory: MemoryStick,
            disk: HardDrive,
            total: Cpu,
          }[k];
          return (
            <Link
              key={k}
              to={hqPath(uuid, k)}
              data-perf={k === "memory" ? "ram" : k}
              title={hqLabels[k] + " · " + readings[k] + " · " + fraction(h, k)}
            >
              <b>
                <Icon aria-hidden />
                {hqLabels[k]}
              </b>
              <strong>{fmt(h.scores[k])}</strong>
              <span>{fraction(h, k)}</span>
              <small>{readings[k]}</small>
            </Link>
          );
        })}
      </div>
      <footer>
        <span title={model}>{model || "NodeQuality"}</span>
        {h.cores != null && <small>{h.cores} 核</small>}
        <time title={time.toLocaleString()}>
          {time.toLocaleDateString("zh-CN", {
            month: "2-digit",
            day: "2-digit",
          })}{" "}
          {time.toLocaleTimeString("zh-CN", {
            hour: "2-digit",
            minute: "2-digit",
            hour12: false,
          })}
        </time>
        <Link to={hqPath(uuid)}>
          评分明细
          <ArrowUpRight aria-hidden />
        </Link>
      </footer>
    </div>
  );
}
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
  if (node.hq) return <HardwareCard h={node.hq} uuid={uuid} model={model} />;
  if (data.localEnabled === false)
    return (
      <div className="crystal-panel perf-card">硬件性能 · 暂无有效 HQ 评分</div>
    );
  const ref = node.reference;
  const primary = headline(node);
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
            行业参考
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
            rank = node.ranks?.[m],
            Icon = icons[i],
            group = measures[m][0];
          return (
            <Link
              key={m}
              data-perf={group}
              to={details(uuid, m)}
              title={
                measures[m][1] +
                " · " +
                (s
                  ? s.count + " 次，最近 " + new Date(s.at).toLocaleString()
                  : "暂无结果")
              }
            >
              <b>
                <Icon aria-hidden />
                {i === 0 ? "CPU 单核" : groups[group]}
              </b>
              <strong>{fmt(s?.mid)}</strong>
              <small>
                {m === "fio4k"
                  ? "fio 4K"
                  : m === "randRead"
                    ? "4K 读"
                    : m === "gzip1"
                      ? "Gzip"
                      : m === "single"
                        ? "zlib"
                        : m === "geek6"
                          ? "GB6"
                          : i === 0
                            ? "div16"
                            : m === "bw64"
                              ? "读取"
                              : "复制"}{" "}
                {measures[m][2]}
              </small>
              <span
                data-tone={!peak ? rankTone(rank) : "none"}
                title={
                  peak || !s
                    ? undefined
                    : rank
                      ? "Spare Cores · " +
                        rankSummary(rank) +
                        (rank.estimated ? "。" + diskNote : "")
                      : measurementHint(m, node.profile === "light")
                }
              >
                {!s
                  ? "待实测"
                  : peak
                    ? change(s)
                    : rank
                      ? percentile(rank)
                      : "仅实测"}
              </span>
            </Link>
          );
        })}
      </div>
      {model && (
        <Link
          className="pf-model"
          to={
            ref
              ? "/performance?metric=model&node=" + uuid
              : details(uuid, primary[0])
          }
          title={ref ? ref.source + " · " + ref.date : model}
        >
          <span>{model}</span>
          <b>
            {ref ? "型号单核 #" + ref.rank + "/" + ref.total : "型号未收录"}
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
            : "7 天中位数"}
        </span>
        <Link to={"/performance?node=" + uuid}>
          性能天梯
          <ArrowUpRight aria-hidden />
        </Link>
      </footer>
    </div>
  );
}
