import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import type { ReportMeta } from "./metrics";

type Archive = ReportMeta & {
  cleanLog: string;
  diagnostic: string;
  rawJson: string;
  reportUrl: string;
  snapshot?: string;
};

export function HQReports({
  uuid,
  reports,
  initial,
}: {
  uuid: string;
  reports: ReportMeta[];
  initial: string | null;
}) {
  const [open, setOpen] = useState(!!initial);
  const [selected, select] = useState(initial);
  const current = reports.find((r) => r.id === selected) ?? reports[0];
  return (
    <section className="hq-reports">
      <div className="pf-row">
        <h3>
          HQ 原始报告 <small>仅管理员可见</small>
        </h3>
        <div className="pf-tools">
          <select
            aria-label="HQ 检测轮次"
            value={current.id}
            onChange={(e) => {
              select(e.target.value);
              setOpen(true);
            }}
          >
            {reports.map((r) => (
              <option key={r.id} value={r.id}>
                {new Date(r.at).toLocaleString()} ·{" "}
                {r.mode === "deep" ? "深度" : "标准"} ·{" "}
                {r.state === "ok"
                  ? "完成"
                  : r.state === "partial"
                    ? "部分完成"
                    : "失败"}
              </option>
            ))}
          </select>
          <button aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? "收起报告" : "查看报告"}
          </button>
        </div>
      </div>
      {open && <Report key={current.id} uuid={uuid} id={current.id} />}
    </section>
  );
}
function Report({ uuid, id }: { uuid: string; id: string }) {
  const { data, error } = useQuery({
    queryKey: ["performance", true, uuid, "report", id],
    queryFn: ({ signal }) =>
      api<Archive>(
        "performance/" +
          encodeURIComponent(uuid) +
          "/reports/" +
          encodeURIComponent(id),
        "GET",
        undefined,
        signal,
      ),
    retry: false,
    gcTime: 0,
    staleTime: Infinity,
  });
  const [tab, setTab] = useState<"image" | "log" | "json">("image");
  const [zoom, setZoom] = useState(false);
  const [broken, setBroken] = useState(false);
  if (!data) return <p>{error?.message || "正在读取报告…"}</p>;
  const url =
    /^https:\/\/report\.check\.place\/hardware\/[a-z0-9_-]{1,100}\.svg$/i.test(
      data.reportUrl,
    )
      ? data.reportUrl
      : "";
  const image = data.snapshot
    ? "data:image/svg+xml;base64," + data.snapshot
    : url;
  const show =
    tab === "image" && (!image || broken)
      ? data.cleanLog
        ? "log"
        : "json"
      : tab;
  const download = (raw: string, ext: string) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([raw], { type: "text/plain;charset=utf-8" }),
    );
    a.download = "Aster-HQ-" + id + "." + ext;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  };
  return (
    <div className="hq-archive">
      <div className="pf-row">
        <div className="pf-tools">
          {image && (
            <button
              aria-pressed={show === "image"}
              onClick={() => {
                setBroken(false);
                setTab("image");
              }}
            >
              {data.snapshot ? "报告快照" : "在线报告"}
            </button>
          )}
          {data.cleanLog && (
            <button aria-pressed={show === "log"} onClick={() => setTab("log")}>
              终端输出
            </button>
          )}
          {data.rawJson && (
            <button
              aria-pressed={show === "json"}
              onClick={() => setTab("json")}
            >
              原始 JSON
            </button>
          )}
        </div>
        <div className="pf-tools">
          {data.cleanLog && (
            <button onClick={() => download(data.cleanLog, "txt")}>
              下载文本
            </button>
          )}
          {data.rawJson && (
            <button onClick={() => download(data.rawJson, "json")}>
              下载 JSON
            </button>
          )}
          {url && (
            <a href={url} target="_blank" rel="noreferrer">
              打开原报告 ↗
            </a>
          )}
        </div>
      </div>
      {data.diagnostic && <p>{data.diagnostic}</p>}
      {broken && <p>报告图片加载失败，已切换到本地存档。</p>}
      {show === "image" ? (
        <div className="hq-snapshot">
          <button
            type="button"
            aria-label={zoom ? "缩小报告" : "放大报告"}
            aria-pressed={zoom}
            onClick={() => setZoom(!zoom)}
          >
            <img
              src={image}
              alt="HardwareQuality 原始报告"
              referrerPolicy="no-referrer"
              onError={() => setBroken(true)}
            />
          </button>
        </div>
      ) : (
        <pre>
          {show === "log"
            ? data.cleanLog
            : pretty(data.rawJson) || "本轮没有保存输出"}
        </pre>
      )}
    </div>
  );
}
function pretty(raw: string) {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}
