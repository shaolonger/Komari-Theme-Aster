import type { stanceLabels } from "./stance";

export const typeSources = ["IPPure", "IPForAI", "ipregistry", "IP2Proxy", "IPinfo", "ip-api"] as const;
export const factorSources = ["IPForAI", "ipregistry", "Scamalytics", "IPWHOIS", "IPinfo", "IPQuery", "ip-api"] as const;
export const factors = { region: "地区", proxy: "代理", tor: "Tor", vpn: "VPN", server: "服务器", abuse: "滥用", bot: "机器人" };
export const ownership = { dual_isp: "双 ISP 家宽", isp: "家宽 ISP", single_isp_hosting: "单 ISP 托管", hosting: "机房/云托管" };
export const mediaLabels = { TikTok: "TikTok", DisneyPlus: "Disney+", Netflix: "Netflix", YouTube: "YouTube",
  AmazonPrimeVideo: "AmazonPV", Spotify: "Spotify", Reddit: "Reddit" };
export const aiLabels = { ChatGPT: "ChatGPT", Claude: "Claude", Gemini: "Gemini", Grok: "Grok", MetaAI: "Meta AI" };
export const suiteLabels: Record<string, string> = { US: "北美", GB: "英国", JP: "日本", TW: "台湾", HK: "港澳",
  SG: "东南亚", KR: "韩国", EU_DE: "欧洲 · 德语区", EU_FR: "欧洲 · 法语区", EU_GEN: "欧洲", AU: "大洋洲", CN: "中国大陆", GEN: "其他地区" };
export const aiNotes: Record<string, string> = {
  Claude: "结合 API HTTP 响应、网页跳转和出口地区判定。400、401 或 405 在未命中地区限制时可判为解锁。",
  Gemini: "结合 Google 定位、Gemini 应用页和重定向判定。验证码或限流单独标注。",
  MetaAI: "检测 Meta AI 服务，不代表社交平台解锁。",
};

// First value of each successive risk band in the pinned script.
const limits = { IPPure: [10, 25, 55, 80], Scamalytics: [10, 20, 60, 90], IPForAI: [11, 20, 51, 80], IPQuery: [1, 25, 65, 85] };
export function stanceRisk(source: keyof typeof limits, score?: number) {
  if (score === undefined) return { label: "暂无评分", tone: "neutral" };
  const level = limits[source].filter(cut => score >= cut).length;
  return { label: ["极低风险", "低风险", "中风险", "高风险", "极高风险"][level], tone: level < 2 ? "good" : level === 2 ? "warn" : "bad" };
}

export function stanceTone(status: keyof typeof stanceLabels) {
  if (status === "yes") return "good";
  if (["no", "cn", "noprem", "bad"].includes(status)) return "bad";
  return status === "unknown" ? "neutral" : "warn";
}
