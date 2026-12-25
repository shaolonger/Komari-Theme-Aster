import { memo, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import { Ellipsis } from "lucide-react";
import { Flag } from "@/components/ui/Flag";
import { OsLogo } from "@/components/ui/OsLogo";
import { useLuminousFavorites } from "@/hooks/useLuminousFavorites";
import { useNodeCardModel } from "@/hooks/useNodeCardModel";
import { formatBytes } from "@/utils/format";
import { DenseNodeActions } from "./DenseNodeActions";
import { CrystalNetwork, CrystalSegments, CrystalTrafficReset } from "./CrystalDiagnostics";
import "@/styles/aurora.css";
import "@/styles/crystal-card.css";

const MISSING = "--";

function CrystalStat({ label, value, unit, title, tone }: {
  label: string;
  value: string | number;
  unit?: string;
  title?: string;
  tone?: "green" | "blue";
}) {
  return (
    <span title={title ?? `${label} ${value}`}>
      <span>{label}</span>
      <strong data-tone={value === MISSING ? "muted" : tone}>{value}{unit && <small> {unit}</small>}</strong>
    </span>
  );
}

export default memo(function CrystalNodeCard({ uuid, compact }: { uuid: string; compact: boolean }) {
  const model = useNodeCardModel(uuid);
  const favorite = useLuminousFavorites().includes(uuid);
  if (!model.node) return <article className="crystal-card" aria-busy="true" />;

  const { node, uptime, expire, renewalPrice, traffic, upRate, downRate, tags } = model;
  const known = node.updatedAt > 0;
  const online = node.online === true;
  const detailUrl = `/instance/${encodeURIComponent(uuid)}`;
  const perfUrl = `${detailUrl}?focus=load`;
  const uptimeHours = uptime.unit === "天" ? Math.floor(node.uptime / 3600) % 24 : 0;
  const status = online
    ? uptime.unit ? `在线 ${uptime.value}${uptime.unit}${uptimeHours ? `${uptimeHours}小时` : ""}` : "在线"
    : node.online === false ? "离线" : "待上报";
  const labels = compact ? [] : [...new Set(
    [node.business_role, ...tags.map(({ label }) => label), node.group, node.provider]
      .map(label => label?.trim())
      .filter(Boolean),
  )];
  const resources = [
    ["cpu", "CPU", `${node.cpuPct.toFixed(1)}%`, node.cpuPct, `${node.cpu_cores || MISSING} 核`],
    ["ram", "内存", `${node.ramPct.toFixed(1)}%`, node.ramPct, `${known ? formatBytes(node.ramUsed) : MISSING} / ${formatBytes(node.ramTotal)}`],
    ["disk", "存储", `${node.diskPct.toFixed(1)}%`, node.diskPct, `${known ? formatBytes(node.diskUsed) : MISSING} / ${formatBytes(node.diskTotal)}`],
    ["load", "负载", node.load1.toFixed(2), model.loadFraction * 100, `5 分钟 ${known ? node.load5.toFixed(2) : MISSING}`],
  ] as const;
  const limited = traffic.usagePercent != null;
  const usedPercent = known && limited ? Math.max(0, traffic.usagePercent ?? 0) : 0;
  const [used, total] = traffic.detail.split(" / ");
  const [upTotal, upUnit] = (known ? formatBytes(node.trafficUp) : MISSING).split(" ");
  const [downTotal, downUnit] = (known ? formatBytes(node.trafficDown) : MISSING).split(" ");
  const [renewal, cycle] = (renewalPrice || MISSING).split(/\/([^/]*)$/);

  return (
    <article className="crystal-card" data-node={uuid}>
      <header className="crystal-header">
        <span className="crystal-flag"><Flag region={node.region} size={52} /></span>
        <Link className="crystal-name" to={detailUrl} title={node.name}>{node.name}</Link>
        <span className="crystal-status" data-online={node.online} title={node.public_remark ? `${status} · ${node.public_remark}` : status}>{status}</span>
        <Link className="crystal-os" to={perfUrl} aria-label={`${node.name} 性能趋势`} title={`${model.osName} · 性能趋势`}><OsLogo value={node.os} size={42} /></Link>
        <DenseNodeActions icon={Ellipsis} node={node} detailUrl={detailUrl} favorite={favorite} />
      </header>

      {!compact && labels.length > 0 && (
        <div className="crystal-tags">
          {labels.map(label => <span key={label}>{label}</span>)}
        </div>
      )}

      <section className="crystal-resources crystal-panel" aria-label="资源使用">
        {resources.map(([metric, label, value, fill, detail]) => (
          <Link key={metric} data-metric={metric} to={perfUrl} title={`${label} · ${detail}`}>
            <span className="crystal-resource-value"><span>{label}</span><b>{known ? value : MISSING}</b></span>
            <span className="crystal-resource-track" aria-hidden="true">
              {known && fill > 0 && <i style={{ width: `${Math.min(100, fill)}%` }} />}
            </span>
            {!compact && <small className="crystal-resource-detail">{detail}</small>}
          </Link>
        ))}
      </section>

      <section className="crystal-stats crystal-panel" aria-label="实时速率、累计流量、账单与连接">
        <div className="crystal-live">
          <CrystalStat label="上行" value={online ? upRate.value : MISSING} unit={online ? upRate.unit : undefined} title="实时上行" tone="green" />
          <CrystalStat label="下行" value={online ? downRate.value : MISSING} unit={online ? downRate.unit : undefined} title="实时下行" tone="blue" />
        </div>
        <div className="crystal-totals">
          <CrystalStat label="已发" value={upTotal} unit={upUnit} title="累计上行" />
          <CrystalStat label="已收" value={downTotal} unit={downUnit} title="累计下行" />
        </div>
        <div className="crystal-billing" data-long-price={(renewalPrice?.length ?? 0) > 8 || undefined}>
          <CrystalStat label="剩余" value={expire.value === "—" ? MISSING : expire.value} unit={expire.unit} title={node.expired_at || "到期时间未设置"} />
          <CrystalStat label="续费" value={renewal} unit={cycle && `/${cycle}`} title={renewalPrice || "续费未填写"} tone="green" />
        </div>
        <div className="crystal-connections">
          <CrystalStat label="TCP" value={known ? node.connectionsTcp : MISSING} />
          <CrystalStat label="UDP" value={known ? node.connectionsUdp : MISSING} />
        </div>
      </section>

      <section className="crystal-quota crystal-panel" aria-label="流量消耗"
        style={usedPercent >= 70 ? { "--crystal-quota-fill": traffic.color } as CSSProperties : undefined}
      >
        <div className="crystal-quota-labels">
          <span>流量消耗 <b>{limited ? known ? `${Math.round(usedPercent)}%` : MISSING : "不限量"}</b></span>
          <small title={limited ? `${traffic.typeLabel} · 剩余 ${known ? traffic.remainingLabel : MISSING}` : undefined}>已用 {known ? used : MISSING} / 总计 {total}</small>
        </div>
        <CrystalSegments percent={usedPercent} />
      </section>
      <CrystalTrafficReset uuid={uuid} />
      <CrystalNetwork ping={model.ping} uuid={uuid} denseView={compact ? "compact" : "standard"} />
    </article>
  );
});
