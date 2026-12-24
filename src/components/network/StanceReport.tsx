import { type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import {
  aiLabels, aiNotes, factorSources, factors, mediaLabels, ownership, stanceRisk, stanceTone,
  suiteLabels, typeSources,
} from "@/services/stancePresentation";
import { scoreSources, stanceLabels, type StanceIp, type StanceMedia } from "@/services/stance";
import { browserSignals } from "@/services/mediaPresentation";
import "@/styles/stance.css";

const smtp = { ok: "可用", block: "阻断", reject: "拒收", proxy_deny: "不可达" };
const ptr = { pass: "正反向验证通过", dyn: "动态 PTR", mismatch_dyn: "泛解析且未闭环", mismatch: "未闭环", missing: "无 PTR" };

function Fold({ label, hint, children, expanded }: { label: string; hint: string; children: ReactNode; expanded: boolean }) {
  return <details open={expanded} className="stance-fold">
    <summary><b>{label}</b><span>{hint}</span><ChevronDown aria-hidden /></summary>
    {children}
  </details>;
}

function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return <dl className="stance-facts">{rows.map(([key, value]) => value != null && value !== "" &&
    <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>;
}

function Basic({ data, expanded }: { data: StanceIp; expanded: boolean }) {
  const b = data.basic;
  const owner = b.ownership && ownership[b.ownership];
  return <Fold label="基础信息" hint={[b.asn, b.organization, owner].filter(Boolean).join(" · ") || "暂无归属信息"} expanded={expanded}>
    <Facts rows={[
      ["来源", "Stance · " + data.version], ["报告时间", data.reportedAt],
      ["出口", b.maskedIp], ["自治系统", b.asn], ["组织", b.organization], ["网段归属", b.prefixAssignment],
      ["租赁平台", b.leasePlatform], ["网段历史", b.prefixHistory],
      ["IP 属性", [b.isNative === undefined ? "" : b.isNative ? "原生IP" : "广播IP", owner].filter(Boolean).join(" · ")],
      ["注册地", b.registeredCountryCode], ["使用地", b.countryCode], ["Google 定位", b.googleGeo], ["Meta 定位", b.metaGeo],
      ["城市", b.city], ["时区", b.timezone], ["坐标", b.coordinates && <a rel="noopener noreferrer" target="_blank"
        href={"https://maps.google.com/?q=" + encodeURIComponent(b.coordinates)}>{b.coordinates} · 地图 ↗</a>],
    ]} />
  </Fold>;
}

function Mail({ mail: m, expanded }: { mail: StanceIp["mail"]; expanded: boolean }) {
  const db = m.dnsbl;
  const port = m.port25Outbound && smtp[m.port25Outbound];
  return <Fold label="邮件信誉" expanded={expanded}
    hint={[port && "25 端口" + port, db && "黑名单 " + db.listed + "/" + db.checked].filter(Boolean).join(" · ") || "查看明细"}>
    <Facts rows={[
      ["25 端口", port && port + (m.listening ? " · 本机已监听" : "")],
      ["rDNS", m.fcrdns && ptr[m.fcrdns]],
      ["邮局直投", m.delivery && Object.entries(m.delivery).map(([key, value]) =>
        <span key={key} className="stance-mx" data-tone={value === "ok" ? "good" : value === "block" ? "bad" : "warn"}>{key} {smtp[value]}</span>)],
      ...Object.entries(m.platforms || {}),
      ["DNSBL", db && "有效 " + db.checked + " · 正常 " + db.clean + " · 策略标记 " + db.marked + " · 黑名单 " + db.listed],
      ["命中项", m.hits?.join("、")],
    ]} />
  </Fold>;
}

function typeTone(kind: string) {
  if (["家宽", "手机"].includes(kind)) return "good";
  return ["代理", "家宽代理", "机房", "蜘蛛", "CDN"].includes(kind) ? "bad" : "business";
}

export function StanceQuality({ data, expanded = false }: { data: StanceIp; expanded?: boolean }) {
  const scores = scoreSources.filter(k => data.scores[k] !== undefined);
  const flagged = Object.values(data.factors).flat().filter(v => v === true).length;
  return <div className="stance-body">
    <Basic data={data} expanded={expanded} />
    <table className="stance-types" aria-label="IP 类型">
      <thead><tr><td />{typeSources.map(name => <th key={name} scope="col">{name}</th>)}</tr></thead>
      <tbody>{(["usage", "company"] as const).map(field => <tr key={field}>
        <th scope="row">{field === "usage" ? "使用类型" : "公司类型"}</th>
        {typeSources.map((name, i) => {
          const kind = data.types[field]?.[i];
          return <td key={name}><span data-tone={kind ? typeTone(kind) : "neutral"}>{kind || "—"}</span></td>;
        })}
      </tr>)}</tbody>
    </table>
    <section aria-label="风险评分" className="stance-scores">
      <b>风险评分</b>
      {scores.length ? scores.map(name => {
        const score = data.scores[name];
        const { tone, label } = stanceRisk(name, score);
        return <div key={name}><strong>{name}</strong><span data-tone={tone}><b>{score}</b>{label}</span></div>;
      }) : <span>暂无评分</span>}
    </section>
    <Fold label="风险因子" expanded={expanded} hint={Object.keys(data.factors).length ? "7 个来源 · " + flagged + " 项标记" : "暂无数据"}>
      <table className="stance-factors" aria-label="风险因子明细">
        <thead><tr><td />{Object.values(factors).map(name => <th key={name} scope="col">{name}</th>)}</tr></thead>
        <tbody>{factorSources.map((name, i) => <tr key={name}>
          <th scope="row">{name}</th>
          {Object.keys(factors).map(key => {
            const value = data.factors[key]?.[i];
            return <td key={key} data-flag={typeof value === "boolean" ? String(value) : undefined}>
              {typeof value === "boolean" ? value ? "是" : "否" : value ?? "—"}
            </td>;
          })}
        </tr>)}</tbody>
      </table>
    </Fold>
    {Object.keys(data.mail).length > 0 && <Mail mail={data.mail} expanded={expanded} />}
  </div>;
}

function ServiceGrid({ group, label, names }: { group: StanceMedia["ai"]; label: string; names?: Record<string, string> }) {
  return <ul className="stance-services" aria-label={label}>
    {Object.entries(group).map(([key, row]) => {
      const title = names?.[key] ?? key;
      const status = stanceLabels[row.status];
      const method = row.method === "native" ? "原生" : row.method === "dns" ? "DNS" : "";
      const region = row.status === "cn" ? "" : row.region;
      return <li key={key} title={[title, status, region, method, row.detail, aiNotes[key]].filter(Boolean).join(" · ")}>
        <strong>{title}</strong>
        <span data-tone={stanceTone(row.status)}>{status}</span>
        {(region || method) && <div>{region && <small>{region}</small>}{method && <small data-mode={row.method}>{method}</small>}</div>}
      </li>;
    })}
  </ul>;
}

export function StanceUnlock({ data, expanded = false }: { data: StanceMedia; expanded?: boolean }) {
  const regional = data.regional;
  const details = [...Object.entries(data.ai), ...Object.entries(data.global), ...Object.entries(regional ?? {})];
  const suite = data.regionalSuite && suiteLabels[data.regionalSuite];
  return <div className="stance-body">
    <ServiceGrid group={{ ...data.global, ...data.ai }} names={{ ...mediaLabels, ...aiLabels }} label="跨国流媒体、社交与 AI" />
    {regional && Object.keys(regional).length > 0 && <Fold label={(suite || "地区") + "流媒体"} expanded={expanded}
      hint={Object.values(regional).filter(row => row.status === "yes").length + "/" + Object.keys(regional).length + " 解锁"}>
      <ServiceGrid group={regional} label="地区流媒体" />
    </Fold>}
    <Fold label="判定依据" hint={"Stance · " + data.version} expanded={expanded}>
      <p>脚本检测匿名访问情况，未登录账号或发送对话。</p>
      <Facts rows={[["报告时间", data.reportedAt], ...Object.entries(aiNotes)]} />
      {data.browser && <Facts rows={Object.entries(data.browser).map(([key, value]) =>
        [key + " 复核", browserSignals[value as keyof typeof browserSignals] ?? value])} />}
      <Facts rows={details.map(([name, row]) => [name, row.detail])} />
    </Fold>
  </div>;
}
