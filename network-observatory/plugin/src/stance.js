// Stance v2026.12.23. The script's extension fields and raw console output
// never cross the worker boundary. Public summaries omit identifying details.
const object = v => v && typeof v === "object" && !Array.isArray(v);
const fields = (o, keys) => object(o) && Object.keys(o).every(k => keys.includes(k));
const country = v => typeof v === "string" && /^[A-Z]{2}$/.test(v);
const safe = (v, n) => typeof v === "string" && v.length <= n && !/[\x00-\x1f<>]|:\/\/|\b(?:\d{1,3}\.){3}\d{1,3}\b|(?:[\da-fA-F]{0,4}:){3}|::/.test(v);
const count = n => Number.isInteger(n) && n >= 0 && n <= 100;
const types = ["家宽", "手机", "家宽代理", "代理", "机房", "CDN", "蜘蛛", "商业", "教育", "政府", "银行", "组织", "其他"];
const providers = ["IPPure", "Scamalytics", "IPForAI", "IPQuery"];
const factors = ["region", "proxy", "tor", "vpn", "server", "abuse", "bot"];
const owners = ["dual_isp", "isp", "single_isp_hosting", "hosting"];
const lengths = { organization: 180, city: 120, timezone: 64, googleGeo: 124, metaGeo: 124,
  prefixAssignment: 360, prefixHistory: 2048, leasePlatform: 80 };
const globals = ["TikTok", "DisneyPlus", "Netflix", "YouTube", "AmazonPrimeVideo", "Spotify", "Reddit"];
const ai = ["ChatGPT", "Claude", "Gemini", "Grok", "MetaAI"];
const states = ["yes", "no", "bad", "cn", "noprem", "org", "web", "app", "idc", "limited", "captcha", "pending", "noipv6", "unknown"];
const suites = ["US", "GB", "HK", "TW", "JP", "CN", "SG", "KR", "AU", "EU_DE", "EU_FR", "EU_GEN", "GEN"];
const regionalServices = [
  "HBO Max", "Hulu", "Peacock", "Paramnt+", "Discover", "AMC+", "Sling TV", "Fubo TV",
  "Tubi TV", "Pluto TV", "Philo", "BritBox", "AbemaTV", "DMM TV", "DMM", "Hulu JP",
  "TVer", "Lemino", "FOD", "Telasa", "Niconico", "Radiko", "Rakuten", "BiliTW",
  "KKTV", "LiTV", "MyVideo", "HamiVid", "4GTV", "CatchPly", "iQIYI", "BiliHK",
  "Viu.com", "Viu.TV", "MyTVSupr", "Now TV", "TVBAny+", "B-Global", "MeWatch", "Wavve",
  "Tving", "KBS", "NaverTV", "SOOP", "BBCiPlyr", "ITVX", "Channel4", "Channel5",
  "Sky/NOW", "ZDF", "Joyn", "Sky DE", "ARTE", "SkyShow", "Canal+", "Molotov",
  "RaiPlay", "Binge", "SBS AU", "ABCiView", "9Now", "10 play", "BiliCN",
];
const delivery = ["Gmail", "Outlook", "Yahoo", "Apple", "Proton", "Fastmail", "GMX", "MailRU", "QQ", "163"];

function validBasic(b) {
  return fields(b, [...Object.keys(lengths), "maskedIp", "asn", "ownership", "isNative", "coordinates", "countryCode", "registeredCountryCode"]) &&
    Object.entries(b).every(([k, v]) => {
      if (k === "isNative") return typeof v === "boolean";
      if (k === "ownership") return owners.includes(v);
      if (k === "countryCode" || k === "registeredCountryCode") return country(v);
      if (typeof v !== "string") return false;
      if (k === "asn") return /^AS\d{1,10}$/.test(v);
      if (k === "maskedIp") return /^(?:\d{1,3}\.\d{1,3}\.\*\.\*|[\da-fA-F]{1,4}:[\da-fA-F]{1,4}:(?:\*:){5}\*)$/.test(v);
      if (k === "coordinates") return v.length <= 64 && /^-?\d{1,2}(\.\d+)?,-?\d{1,3}(\.\d+)?$/.test(v);
      return safe(v, lengths[k]);
    });
}

function validMail(m) {
  return fields(m, ["port25Outbound", "fcrdns", "dnsbl", "listening", "delivery", "platforms", "hits"]) &&
    (m.port25Outbound === undefined || ["ok", "block", "reject", "proxy_deny"].includes(m.port25Outbound)) &&
    (m.fcrdns === undefined || ["pass", "dyn", "mismatch_dyn", "mismatch", "missing"].includes(m.fcrdns)) &&
    (m.listening === undefined || m.listening === true) &&
    (m.dnsbl === undefined || (fields(m.dnsbl, ["checked", "clean", "marked", "listed"]) &&
      Object.keys(m.dnsbl).length === 4 && Object.values(m.dnsbl).every(count))) &&
    (m.delivery === undefined || (fields(m.delivery, delivery) && Object.values(m.delivery).every(v => ["ok", "block", "reject"].includes(v)))) &&
    (m.platforms === undefined || (fields(m.platforms, ["Spamhaus", "Blocklist.de", "StopForumSpam", "MXToolbox"]) &&
      Object.values(m.platforms).every(v => safe(v, 80) && /^[a-z0-9./_+,() -]+$/i.test(v)))) &&
    (m.hits === undefined || (Array.isArray(m.hits) && m.hits.length <= 40 &&
      m.hits.every(v => safe(v, 103) && /^[a-z0-9.-]{1,90}\.[a-z]{2,12}$/i.test(v))));
}

function validQuality(d) {
  return fields(d, ["version", "reportedAt", "basic", "types", "scores", "factors", "mail"]) && validBasic(d.basic) &&
    fields(d.types, ["usage", "company"]) && Object.values(d.types).every(row =>
      Array.isArray(row) && row.length === 6 && row.every(v => v === null || types.includes(v))) &&
    fields(d.scores, providers) && Object.values(d.scores).every(n => Number.isFinite(n) && n >= 0 && n <= 100) &&
    fields(d.factors, factors) && Object.entries(d.factors).every(([key, row]) => Array.isArray(row) &&
      row.length === 7 && row.every(v => v === null || (key === "region" ? country(v) : typeof v === "boolean"))) &&
    validMail(d.mail);
}

function validGroup(group, names) {
  if (!object(group) || (names ? Object.keys(group).length !== names.length : Object.keys(group).length > 12)) return false;
  return Object.entries(group).every(([name, row]) =>
    (names || regionalServices).includes(name) &&
    fields(row, ["status", "region", "method", "detail"]) && states.includes(row.status) &&
    (row.region === undefined || country(row.region)) && (row.method === undefined || ["native", "dns"].includes(row.method)) &&
    (row.detail === undefined || safe(row.detail, 120)));
}

function validMedia(d) {
  return fields(d, ["version", "reportedAt", "global", "ai", "regionalSuite", "regional", "browser"]) &&
    validGroup(d.global, globals) && validGroup(d.ai, ai) &&
    (d.regionalSuite === undefined ? d.regional === undefined : suites.includes(d.regionalSuite) && validGroup(d.regional)) &&
    (d.browser === undefined || (fields(d.browser, ["Claude", "MetaAI"]) && Object.values(d.browser).every(value =>
      ["restricted", "rate-limited", "challenge", "composer", "login", "unknown", "error", "timeout", "low-memory", "missing", "no-family"].includes(value))));
}

function validateStance(d, ip) {
  if (!object(d) || d.version !== "v2026.12.23" ||
      (d.reportedAt !== undefined && (typeof d.reportedAt !== "string" || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} CST$/.test(d.reportedAt))) ||
      !(ip ? validQuality(d) : validMedia(d)))
    throw new Error("Stance 检测结果格式无效");
}

function publicStance(d) {
  if (d.basic) {
    const { asn, ownership, isNative, countryCode, registeredCountryCode } = d.basic;
    const { port25Outbound, fcrdns, dnsbl, delivery, platforms, hits } = d.mail;
    return { version: d.version, basic: { asn, ownership, isNative, countryCode, registeredCountryCode },
      types: d.types, scores: d.scores, factors: d.factors, mail: { port25Outbound, fcrdns, dnsbl, delivery, platforms, hits } };
  }
  const rows = group => group && Object.fromEntries(Object.entries(group).map(([name, { status, region, method }]) =>
    [name, { status, region, method }]));
  return { version: d.version, global: rows(d.global), ai: rows(d.ai), regionalSuite: d.regionalSuite, regional: rows(d.regional) };
}

module.exports = { validateStance, publicStance };
