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
import { fmt } from "./metrics";
import "./card.css";

import {
  components,
  fraction,
  hqLabels,
  hqPath,
  type Hardware,
} from "./hardware";

function HardwareCard({
  h,
  uuid,
  model,
  reportId,
}: {
  reportId?: string;
  h: Hardware;
  uuid: string;
  model?: string;
}) {
  const useSysbench = h.scores.cpu == null && h.sysbench != null;
  const readings = {
    cpu: useSysbench ? "Sysbench 单核" : "GB5 单核 " + fmt(h.single),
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
              <strong>
                {fmt(h.scores[k] ?? (k === "cpu" ? h.sysbench : undefined))}
              </strong>
              <span>
                {k === "cpu" && useSysbench ? "事件/秒" : fraction(h, k)}
              </span>
              <small>{readings[k]}</small>
            </Link>
          );
        })}
      </div>
      <footer>
        <span title={model}>{model || "HardwareQuality"}</span>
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
        <Link to={hqPath(uuid) + (reportId ? "&report=" + reportId : "")}>
          {reportId ? "完整报告" : "评分明细"}
          <ArrowUpRight aria-hidden />
        </Link>
      </footer>
    </div>
  );
}
export default function PerformanceCard({ uuid }: { uuid: string }) {
  const { data, isError } = usePerformance();

  const node = data?.nodes[uuid];
  const model = useNodeMeta(uuid)?.cpu_name;
  if (!node || !data)
    return (
      <small>
        {isError
          ? "性能摘要不可用"
          : data
            ? "此节点未公开 HQ 成绩"
            : "正在读取性能摘要…"}
      </small>
    );
  if (node.hq)
    return (
      <HardwareCard
        h={node.hq}
        reportId={node.reportId}
        uuid={uuid}
        model={model}
      />
    );
  return (
    <div className="crystal-panel perf-card">
      硬件性能 · 暂无有效 HQ 评分　<Link to={hqPath(uuid)}>查看详情 ↗</Link>
    </div>
  );
}
