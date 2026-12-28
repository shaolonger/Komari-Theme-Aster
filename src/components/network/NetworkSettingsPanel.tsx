import { useStudioSectionActive } from "@/components/settings/SettingsStudio";
import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { reportCatalog } from "@/services/reportObservatory";
import { HomeRoutesPublishPanel } from "./HomeRoutesPublishPanel";
import { HomeSpeedsPublishPanel } from "./HomeSpeedsPublishPanel";
import { MeasurementPointsPanel } from "./MeasurementPointsPanel";
import { ReportResourcesPanel } from "./ReportResourcesPanel";
import { ReportPlanPanel } from "./ReportPlanPanel";
import { HomeDiagnosticsPublishPanel } from "./HomeDiagnosticsPublishPanel";
import { BrowserCheckPanel } from "./BrowserCheckPanel";
import type { DiagnosticSection } from "@/services/homeDiagnostics";
import "@/styles/network-observatory.css";
import "@/styles/network-reports.css";
type Props = { panel: "routes" | "speeds" | "plans" | "agents" | "points" | "targets" | "browser-check" | DiagnosticSection };
export function NetworkSettingsPanel(props: Props) {
  const active = useStudioSectionActive(props.panel === "agents" ? "agents" : "network");
  return active ? <ActivePanel {...props} /> : null;
}
function ActivePanel({ panel }: Props) {
  const initialNodes = (
    new URLSearchParams(window.location.search).get("nodes") || ""
  )
    .split(",")
    .filter(Boolean);
  const catalog = useQuery({
    queryKey: ["report-catalog"],
    queryFn: reportCatalog,
    enabled: panel !== "agents" && panel !== "points",
    retry: false,
    staleTime: 30000,
  });
  const loaded = Boolean(catalog.data);
  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get("panel");
    const destination = requested === "ip-quality" || requested === "media-unlock" ? "ip-capability" : requested;
    if (!loaded || destination !== panel) return;
    const frame = requestAnimationFrame(() =>
      document
        .getElementById("network-" + panel)
        ?.closest(".aster-studio-panel")
        ?.scrollIntoView({ block: "start" }),
    );
    return () => cancelAnimationFrame(frame);
  }, [panel, loaded]);
  if (panel === "plans") return <ReportPlanPanel initialNodes={initialNodes} />;
  if (panel === "agents" || panel === "points")
    return <MeasurementPointsPanel mode={panel} initialNodes={initialNodes} />;
  if (panel === "targets") return <ReportResourcesPanel />;
  if (!catalog.data)
    return (
      <p role="status">
        {catalog.error?.message || "正在读取网络观测设置…"}
        <button onClick={() => void catalog.refetch()}>重试</button>
      </p>
    );
  if (panel === "routes") return <HomeRoutesPublishPanel catalog={catalog.data} />;
  if (panel === "speeds") return <HomeSpeedsPublishPanel catalog={catalog.data} />;
  if (panel === "browser-check") return <BrowserCheckPanel catalog={catalog.data} />;
  return <HomeDiagnosticsPublishPanel section={panel} catalog={catalog.data} />;
}
