import { useState } from "react";
import { Link } from "react-router-dom";
import { fmt } from "./metrics";
import {
  comparable,
  components,
  fraction,
  incomplete,
  hqKeys,
  hqLabels,
  score,
  type HardwareKey,
  type HardwareDetails,
} from "./hardware";

const yn = (x?: boolean) => (x == null ? "—" : x ? "是" : "否");
function throughput(n: number | null) {
  if (n == null) return "—";
  return n >= 1024 ? fmt(n / 1024) + " MiB/s" : fmt(n) + " KiB/s";
}

export function HardwareDetail({
  rows,
  initial,
  uuid,
  model,
}: {
  rows: HardwareDetails[];
  initial: string | null;
  uuid: string;
  model?: string;
}) {
  const [key, setKey] = useState<HardwareKey>(
    hqKeys.find((k) => "hq-" + k === initial) ?? "total",
  );
  const [days, setDays] = useState(90);
  const h = rows[0];
  const samples = rows.filter(
    (row) =>
      row.at >= h.at - days * 86400000 &&
      comparable(h, row, key) &&
      score(row, key) != null,
  );
  const previous = samples[1],
    current = score(h, key);
  const max = Math.max(1, ...samples.map((r) => score(r, key)!));
  const diff =
    previous && current != null ? current - score(previous, key)! : null;
  const items = [
    ["CPU", h.model || model || "—"],
    ["系统 / 虚拟化", [h.os, h.vm].filter(Boolean).join(" · ") || "—"],
    ["核心 / 线程", fmt(h.cores) + " / " + fmt(h.threads)],
    ["频率", fmt(h.mhz) + " MHz"],
    ["L3 缓存", h.l3 || "—"],
    ["指令集与虚拟化", h.features?.join(" · ").toUpperCase() || "—"],
    ["Sysbench 单线程", fmt(h.sysbench)],
    ["GB5 单核 / 多核", fmt(h.single) + " / " + fmt(h.multi)],
  ];
  const ram = [
    ["容量", h.memory || "—"],
    ["读取", fmt(h.read) + " MB/s"],
    ["写入", fmt(h.write) + " MB/s"],
    ["延迟", fmt(h.latency) + " ns"],
    ["气球回收", yn(h.balloon)],
    ["KSM 复用", yn(h.ksm)],
  ];
  const blocks = [
    { title: "处理器", items },
    { title: "内存", items: ram },
  ];
  if (h.gpuCount || h.gpu || h.scores.gpu != null)
    blocks.push({
      title: "GPU",
      items: [
        ["型号", h.gpu || "—"],
        ["设备数", fmt(h.gpuCount)],
        ["已加载驱动", yn(h.driver)],
        ["GB5 计算", fmt(h.compute)],
      ],
    });
  return (
    <>
      <section>
        <div className="pf-row">
          <div>
            <h2>硬件性能 · HQ{incomplete(h) ? " · 部分实测" : ""}</h2>
            <small>
              最近有效报告 · {new Date(h.at).toLocaleString()} ·{" "}
              {h.mode === "deep" ? "深度" : "标准"} {h.version}
            </small>
          </div>
          <Link to={"/performance?metric=hq-" + key + "&node=" + uuid}>
            硬件排行榜 ↗
          </Link>
        </div>
        <div className="hq-scores">
          {(
            ["total", ...components(h), "single", "multi"] as HardwareKey[]
          ).map((k) => (
            <button key={k} aria-pressed={k === key} onClick={() => setKey(k)}>
              <span>{hqLabels[k]}</span>
              <b>{fmt(score(h, k))}</b>
              <span>{fraction(h, k)}</span>
            </button>
          ))}
        </div>
        <small>
          综合分与分位来自{" "}
          <a
            href="https://github.com/xykt/HardwareQuality"
            target="_blank"
            rel="noreferrer"
          >
            https://github.com/xykt/HardwareQuality
          </a>
          。缺测项不补零，GB5 单核和多核为独立实测值。
        </small>
        <div className="pf-row">
          <h3>
            {hqLabels[key]}趋势{" "}
            {diff != null && (
              <small>
                较上轮 {diff > 0 ? "+" : ""}
                {fmt(diff)} 分
              </small>
            )}
          </h3>
          <div className="pf-tools">
            {[7, 30, 90].map((n) => (
              <button
                key={n}
                aria-pressed={n === days}
                onClick={() => setDays(n)}
              >
                {n} 天
              </button>
            ))}
          </div>
        </div>
        <small>截至报告时间 · 同版本与模式 · {samples.length} 次</small>
        {samples.length > 1 ? (
          <div className="hq-history">
            {samples.map((r) => (
              <div key={r.at}>
                <time>{new Date(r.at).toLocaleString()}</time>
                <progress
                  max={max}
                  value={score(r, key)}
                  aria-label={hqLabels[key]}
                />
                <b>{fmt(score(r, key))}</b>
              </div>
            ))}
          </div>
        ) : (
          <p>暂无多轮可比成绩</p>
        )}
      </section>
      <div className="hq-sections">
        {blocks.map((block) => (
          <section key={block.title}>
            <h3>{block.title}</h3>
            <dl>
              {block.items.map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            {block.title === "处理器" && h.url && (
              <a href={h.url} target="_blank" rel="noreferrer">
                Geekbench 5 原始报告 ↗
              </a>
            )}
          </section>
        ))}
      </div>
      <section>
        <h3>磁盘 {h.bytes != null && "· " + fmt(h.bytes / 1e9) + " GB"}</h3>
        <div className="pf-scroll">
          <table>
            <thead>
              <tr>
                <th>Fio</th>
                <th>读取</th>
                <th>写入</th>
                <th>读 IOPS</th>
                <th>写 IOPS</th>
              </tr>
            </thead>
            <tbody>
              {h.io?.map(([r, w, ri, wi], i) => (
                <tr key={i} data-selected={i === 0}>
                  <td>
                    {
                      ["4K Q1 随机", "4K Q32 随机", "1M Q1 顺序", "1M Q8 顺序"][
                        i
                      ]
                    }
                  </td>
                  <td>{throughput(r)}</td>
                  <td>{throughput(w)}</td>
                  <td>{fmt(ri)}</td>
                  <td>{fmt(wi)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
