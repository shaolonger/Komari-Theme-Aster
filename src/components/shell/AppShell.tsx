import { usesCupertinoLayout } from "@/utils/themeSettings";
import { Outlet, useLocation } from "react-router-dom";
import { BackgroundLayer } from "./BackgroundLayer";
import { FloatingControls } from "./FloatingControls";
import { useSiteMetadata } from "@/hooks/useSiteMetadata";
import { Activity, lazy, Suspense, useState } from "react";
import { usePreferences } from "@/hooks/usePreferences";
import { createHomeOrder, HomeHref, HomeOrder } from "./HomeLink";
import { Spinner } from "@/components/ui/Spinner";
const Home = lazy(() => import("@/pages/Home"));
const WorkspacePanel = lazy(() => import("./WorkspacePanel"));
const AuroraStyle = lazy(() => import("@/components/aurora/AuroraStyle"));
const CupertinoShell = lazy(() => import("./CupertinoShell"));
const LuminousShell = lazy(() => import("./LuminousShell"));

export function AppShell() {
  useSiteMetadata();
  const { appearance } = usePreferences();
  const location = useLocation();
  const view = new URLSearchParams(location.search).get("view");
  const alerts = location.pathname === "/" && view === "alerts";
  const home = location.pathname === "/" && view !== "theme-manage" && !alerts;
  // Deep links don't need a dashboard. Once visited, retain exactly one grid
  // and keep its filters separate from the foreground route's search params.
  const [homeSearch, setHomeSearch] = useState<string | null>(home ? location.search : null);
  if (home && homeSearch !== location.search) setHomeSearch(location.search);
  const [covered, setCovered] = useState(false);
  const [alertHost, setAlertHost] = useState<HTMLElement | null>(null);
  const resident = homeSearch !== null || alerts;
  const [visited, setVisited] = useState(false);
  if (resident && !home && !visited) setVisited(true);
  const [order] = useState(createHomeOrder);
  const fallback = <div className="flex min-h-[60vh] items-center justify-center"><Spinner /></div>;
  return (
    <div className="app-shell relative flex min-h-screen flex-col">
      <BackgroundLayer />
      <HomeHref.Provider value={home ? "/" : "/" + (homeSearch ?? "")}>
        {appearance === "aurora" && <Suspense fallback={null}><AuroraStyle /></Suspense>}
        {appearance === "luminous" && <Suspense fallback={null}><LuminousShell /></Suspense>}
        {usesCupertinoLayout(appearance) && <Suspense fallback={null}><CupertinoShell /></Suspense>}
        <FloatingControls />
        {/* max-[720px]:pt-16 给右上角固定的浮动控件留出空间，避免窄屏下展开的控件行盖住首张卡片的头部 */}
        <main className="app-main flex-1 px-3 pb-8 pt-5 max-[720px]:pt-16 sm:px-5 md:px-6 lg:px-8 lg:pt-6">
          <div className="mx-auto w-full max-w-[1720px]">
            {resident && (
              <Activity mode={!home && covered && !alerts ? "hidden" : "visible"}>
                <Suspense fallback={fallback}>
                  <HomeOrder.Provider value={order.publish}>
                    <Home search={homeSearch ?? ""} alerts={alerts ? alertHost : null} />
                  </HomeOrder.Provider>
                </Suspense>
              </Activity>
            )}
            {visited ? (
              <Suspense fallback={null}>
                <WorkspacePanel home={home} order={order} alerts={alerts} setAlertHost={setAlertHost} setCovered={setCovered}>
                  {!home && !alerts && <Outlet />}
                </WorkspacePanel>
              </Suspense>
            ) : !home && <Outlet />}
          </div>
        </main>
      </HomeHref.Provider>
    </div>
  );
}
