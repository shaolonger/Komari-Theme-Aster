import { z } from "zod";

export const scoreSources = ["IPPure", "Scamalytics", "IPForAI", "IPQuery"] as const;
export const stanceLabels = { yes: "解锁", no: "屏蔽", bad: "失败", cn: "中国 CN", noprem: "禁会员", org: "仅自制",
  web: "仅网页", app: "仅APP", idc: "机房", limited: "受约束", captcha: "需验证", pending: "待支持", noipv6: "无IPv6", unknown: "未知" };
const country = z.string().regex(/^[A-Z]{2}$/);
const typeRow = z.array(z.string().max(8).nullable()).length(6);
const version = z.string().max(24);
const mailStatus = z.enum(["ok", "block", "reject", "proxy_deny"]);
const count = z.number().int().min(0).max(100);
export const stanceIpSchema = z.object({
  version, reportedAt: z.string().max(24).optional(),
  basic: z.object({
    asn: z.string(), organization: z.string(), city: z.string(), timezone: z.string(),
    prefixAssignment: z.string(), prefixHistory: z.string(), leasePlatform: z.string(), maskedIp: z.string(),
    countryCode: country, registeredCountryCode: country, isNative: z.boolean(),
    ownership: z.enum(["dual_isp", "isp", "single_isp_hosting", "hosting"]),
    coordinates: z.string().regex(/^-?\d{1,2}(\.\d+)?,-?\d{1,3}(\.\d+)?$/), googleGeo: z.string(), metaGeo: z.string(),
  }).partial(),
  types: z.object({ usage: typeRow, company: typeRow }).partial(),
  scores: z.record(z.enum(scoreSources), z.number().min(0).max(100)),
  factors: z.record(z.array(z.union([country, z.boolean()]).nullable()).length(7)),
  mail: z.object({
    port25Outbound: mailStatus, fcrdns: z.enum(["pass", "dyn", "mismatch_dyn", "mismatch", "missing"]),
    listening: z.boolean(), delivery: z.record(mailStatus), platforms: z.record(z.string()),
    dnsbl: z.object({ checked: count, clean: count, marked: count, listed: count }), hits: z.array(z.string()),
  }).partial(),
});
const group = z.record(z.object({
  status: z.enum(Object.keys(stanceLabels) as [keyof typeof stanceLabels, ...(keyof typeof stanceLabels)[]]),
  region: country.optional(), method: z.enum(["native", "dns"]).optional(), detail: z.string().optional(),
}));
export const stanceMediaSchema = z.object({
  version, reportedAt: z.string().max(24).optional(), global: group, ai: group, regionalSuite: z.string().optional(), regional: group.optional(),
  browser: z.record(z.string()).optional(),
});
export const stanceSchema = z.union([stanceIpSchema, stanceMediaSchema]);
export type StanceIp = z.infer<typeof stanceIpSchema>;
export type StanceMedia = z.infer<typeof stanceMediaSchema>;
