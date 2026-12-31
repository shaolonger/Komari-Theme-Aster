import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { ChevronLeft, ChevronRight, Maximize2, Minimize2, X } from "lucide-react";
import { useVisibleNodeUuids } from "@/hooks/useNode";
import { useAuth } from "@/hooks/useAuth";
import { HomeHref } from "./HomeLink";
import "@/styles/workspace-panel.css";

function NodeSteps({ uuid }: { uuid: string }) {
  const { data: me } = useAuth();
  const nodes = useVisibleNodeUuids(me?.logged_in === true);
  const navigate = useNavigate();
  const { search } = useLocation();
  const index = nodes.indexOf(uuid);
  if (index < 0 || nodes.length < 2) return null;
  function step(delta: number) {
    const next = nodes[(index + nodes.length + delta) % nodes.length];
    navigate("/instance/" + encodeURIComponent(next) + search, { replace: true });
  }
  return <>
    <button aria-label="上一台 VPS" title="上一台 VPS" onClick={() => step(-1)}><ChevronLeft /></button>
    <span className="workspace-position">{index + 1} / {nodes.length}</span>
    <button aria-label="下一台 VPS" title="下一台 VPS" onClick={() => step(1)}><ChevronRight /></button>
  </>;
}

interface PanelProps {
  children: ReactNode;
  alerts: boolean;
  setAlertHost: (host: HTMLElement | null) => void;
  setCovered: (covered: boolean) => void;
}

export default function WorkspacePanel({ children, alerts, setAlertHost, setCovered }: PanelProps) {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const homeHref = useContext(HomeHref);
  const uuid = pathname.match(/^\/instance\/([^/]+)\/?$/)?.[1];
  const title = alerts ? "告警通知" : uuid ? "服务器详情" :
    pathname === "/performance" ? "性能天梯" : pathname === "/compare" ? "数据统计" :
    pathname === "/" ? (new URLSearchParams(search).get("panel") === "plans" ? "计划任务" : "设置中心") :
    pathname.endsWith("/report") ? "节点报告" : "网络监控";
  const [maximized, setMaximized] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const close = () => navigate(homeHref, { replace: true });

  useLayoutEffect(() => {
    const origin = document.activeElement;
    const previous = history.scrollRestoration;
    history.scrollRestoration = "manual";
    return () => {
      history.scrollRestoration = previous;
      if (origin instanceof HTMLElement && origin.isConnected) origin.focus({ preventScroll: true });
    };
  }, []);

  useLayoutEffect(() => {
    const element = panel.current!;
    const update = () => {
      const left = element.offsetLeft;
      setCovered(!alerts && left <= (element.closest("main")?.offsetLeft ?? 0) + 1);
    };
    const observer = new ResizeObserver(update);
    observer.observe(element);
    update();
    return () => {
      observer.disconnect();
      setCovered(false);
    };
  }, [setCovered, alerts]);

  useLayoutEffect(() => {
    content.current!.scrollTop = 0;
    panel.current!.focus({ preventScroll: true });
    const card = uuid && document.querySelector('[data-home-node="' + CSS.escape(uuid) + '"]');
    if (!card) return;
    card.setAttribute("data-inspecting", "");
    return () => card.removeAttribute("data-inspecting");
  }, [pathname, title, uuid]);

  useEffect(() => {
    // Child menus, editors and modal dialogs own Escape before the workspace.
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      if (event.target instanceof Element && event.target.closest("input,textarea,select,[contenteditable=true]")) return;
      const overlays = document.querySelectorAll(
        'dialog[open],[role="dialog"],.node-switch-results,[role="menu"],.cupertino-drawer-backdrop,' +
        '.floating-controls:not(.is-collapsed),.cupertino-account[open],.aster-studio-guard',
      );
      if (Array.from(overlays).some(el => el.getClientRects().length)) return;
      void navigate(homeHref, { replace: true });
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [navigate, homeHref]);

  return (
    <section ref={panel} aria-label={title} tabIndex={-1} className="workspace-panel"
      data-mode={alerts ? "alerts" : uuid && !maximized ? "drawer" : "full"}>
      <header className="workspace-bar">
        <button onClick={close} className="workspace-return"><ChevronLeft />节点总览</button>
        <h2>{title}</h2>
        {uuid && <>
          <NodeSteps uuid={uuid} />
          <button className="workspace-resize" aria-label={maximized ? "还原抽屉" : "最大化详情"}
            title={maximized ? "还原抽屉" : "最大化详情"} onClick={() => setMaximized(value => !value)}>
            {maximized ? <Minimize2 /> : <Maximize2 />}
          </button>
        </>}
        <button aria-label="关闭工作区" title="关闭工作区 (Esc)" onClick={close}><X /></button>
      </header>
      <div ref={content} className="workspace-content">
        {alerts ? <div ref={setAlertHost} /> : children}
      </div>
    </section>
  );
}
