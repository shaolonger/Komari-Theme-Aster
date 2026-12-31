import { HQReports } from "./HQReports";
import { Link, useSearchParams } from "react-router-dom";
import { useNodeMeta } from "@/hooks/useNode";
import { useAuth } from "@/hooks/useAuth";
import { useHistory } from "./api";
import { HardwareDetail } from "./HardwareDetail";
import "./workspace.css";

export default function PerformanceDetail({
  uuid,
  initial,
}: {
  uuid: string;
  initial: string | null;
}) {
  const [params] = useSearchParams();
  const model = useNodeMeta(uuid)?.cpu_name;
  const admin = useAuth().data?.logged_in === true;
  const history = useHistory(uuid);
  const rows = history.data?.hq;
  const ref = history.data?.reference;
  return (
    <div className="pf">
      <div className="pf-row">
        <div className="pf-tools">
          <button
            disabled={history.isFetching}
            onClick={() => void history.refetch()}
          >
            刷新
          </button>
          {admin && (
            <Link to="/?view=theme-manage&section=performance">
              管理 HQ 检测方案 →
            </Link>
          )}
        </div>
        {ref && (
          <Link to="/performance?metric=model">
            Spare Cores · {ref.name} 单核型号第 {ref.rank} / {ref.total} ↗
          </Link>
        )}
      </div>
      {admin && !!history.data?.reports?.length && (
        <HQReports
          key={uuid}
          uuid={uuid}
          reports={history.data.reports}
          initial={params.get("report")}
        />
      )}
      {rows?.length ? (
        <HardwareDetail
          key={uuid}
          rows={rows}
          initial={initial}
          uuid={uuid}
          model={model}
        />
      ) : (
        <section>
          <h2>硬件性能 · HQ</h2>
          <p>
            {history.error?.message ||
              (history.isPending
                ? "正在读取 HQ 报告…"
                : "近 90 天暂无有效的 HardwareQuality 成绩。")}
          </p>
        </section>
      )}
    </div>
  );
}
