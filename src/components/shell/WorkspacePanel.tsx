import { useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { useLocation, useNavigate, useNavigationType } from "react-router-dom";
import { ChevronLeft, ChevronRight, Maximize2, Minimize2, Minus, X } from "lucide-react";
import { useVisibleNodeUuids } from "@/hooks/useNode";
import { useAuth } from "@/hooks/useAuth";
import { type createHomeOrder, HomeHref } from "./HomeLink";
import { WorkspaceMemory } from "./WorkspaceMemory";
import { DrawerGrip } from "./DrawerGrip";
import { WorkspaceTabs } from "./WorkspaceTabs";
import { inspectionOrder, pinTab, visitTab, workspaceRoute, type WorkspaceTab } from "./workspaces";
import "@/styles/workspace-panel.css";

function NodeSteps({ uuid, order }: { uuid: string; order: ReturnType<typeof createHomeOrder> }) {
  const { data: me } = useAuth();
  const ids = useSyncExternalStore(order.subscribe, order.read, order.read);
  const nodes = inspectionOrder(ids, useVisibleNodeUuids(me?.logged_in === true), uuid);
  const navigate = useNavigate();
  const { search } = useLocation();
  const index = nodes.indexOf(uuid);
  if (index < 0 || nodes.length < 2) return null;
  function step(delta: number) {
    const next = nodes[(index + nodes.length + delta) % nodes.length];
    navigate("/instance/" + encodeURIComponent(next) + search, { replace: true, state: { stepFrom: "node:" + uuid } });
  }
  return <>
    <button aria-label="上一台 VPS" title="上一台 VPS" onClick={() => step(-1)}><ChevronLeft /></button>
    <span className="workspace-position">{index + 1} / {nodes.length}</span>
    <button aria-label="下一台 VPS" title="下一台 VPS" onClick={() => step(1)}><ChevronRight /></button>
  </>;
}

interface PanelProps {
  children: ReactNode;
  home: boolean;
  alerts: boolean;
  order: ReturnType<typeof createHomeOrder>;
  setAlertHost: (host: HTMLElement | null) => void;
  setCovered: (covered: boolean) => void;
}

export default function WorkspacePanel(props: PanelProps) {
  const { data: me } = useAuth();
  // Discard the session on account changes, including logout.
  return <Session key={me?.logged_in ? "admin:" + me.username : "public"} {...props} />;
}

function Session(props: PanelProps) {
  const location = useLocation();
  const action = useNavigationType();
  const navigate = useNavigate();
  const homeHref = useContext(HomeHref);
  const [maximized, setMaximized] = useState(false);
  const [width, setWidth] = useState<number>();
  const [tabs, setTabs] = useState<WorkspaceTab[]>([]);
  const [previous, setPrevious] = useState("");
  const route = workspaceRoute(location.pathname, location.search, location.hash);
  // Only update on committed navigation. A cancelled Studio blocker must
  // leave the current tab and its state intact. POP never replays a close.
  if (previous !== location.key) {
    setPrevious(location.key);
    if (route) {
      setTabs(visitTab(tabs, route, action === "REPLACE" ? location.state?.stepFrom : undefined));
    } else if (props.home && action === "REPLACE" && location.state?.closedTab) {
      setTabs(tabs.filter(tab => tab.id !== location.state.closedTab));
    }
  }
  const active = tabs.find(t => t.id === route?.id);
  const close = (id?: string) => {
    if (id && id !== active?.id) setTabs(tabs.filter(t => t.id !== id));
    else void navigate(homeHref, { replace: true, state: { closedTab: id } });
  };
  const controls = tabs.length > 0 && <WorkspaceTabs active={active?.id} tabs={tabs}
    onPin={id => setTabs(pinTab(tabs, id))} onClose={close}
    onClear={() => setTabs(tabs.filter(t => t.pinned || t.id === active?.id))} />;
  if (props.home) return controls;
  return <WindowPanel {...props} active={active} controls={controls} close={() => close(active?.id)}
    width={width} onWidth={setWidth} maximized={maximized} onMaximize={() => setMaximized(!maximized)} />;
}

interface WindowProps extends PanelProps {
  active?: WorkspaceTab;
  controls: ReactNode;
  close: () => void;
  width?: number;
  onWidth: (width?: number) => void;
  maximized: boolean;
  onMaximize: () => void;
}

function WindowPanel({ children, alerts, setAlertHost, setCovered, active, order, controls, close,
  maximized, onMaximize, width, onWidth }: WindowProps) {
  const navigate = useNavigate();
  const homeHref = useContext(HomeHref);
  const uuid = active?.detail ? active.node : undefined;
  const title = alerts ? "告警通知" : active?.title ?? "工作区";
  const panel = useRef<HTMLElement>(null);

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
    panel.current!.focus({ preventScroll: true });
    const card = uuid && document.querySelector('[data-home-node="' + CSS.escape(uuid) + '"]');
    if (!card) return;
    card.setAttribute("data-inspecting", "");
    return () => card.removeAttribute("data-inspecting");
  }, [active?.id, title, uuid]);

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
      style={width ? { "--drawer-width": width + "px" } as CSSProperties : undefined}
      data-mode={alerts ? "alerts" : uuid && !maximized ? "drawer" : "full"}>
      <header className="workspace-bar">
        <button onClick={() => navigate(homeHref, { replace: true })} className="workspace-return" aria-label="返回节点总览">
          <ChevronLeft /><span>节点总览</span>
        </button>
        {active ? controls : <h2>{title}</h2>}
        {uuid && <>
          <NodeSteps uuid={uuid} order={order} />
          <button className="workspace-resize" aria-label={maximized ? "还原抽屉" : "最大化详情"}
            title={maximized ? "还原抽屉" : "最大化详情"} onClick={onMaximize}>
            {maximized ? <Minimize2 /> : <Maximize2 />}
          </button>
        </>}
        {active && <button aria-label="最小化工作区" title="最小化到总览 (Esc)"
          onClick={() => navigate(homeHref, { replace: true })}><Minus /></button>}
        <button aria-label="关闭工作区" title="关闭工作区" onClick={close}><X /></button>
      </header>
      <WorkspaceContent key={active?.id ?? title} memory={active?.memory}>
        {alerts ? <div ref={setAlertHost} /> : children}
      </WorkspaceContent>
      {uuid && !maximized && <DrawerGrip onWidth={onWidth} />}
    </section>
  );
}

function WorkspaceContent({ children, memory }: { children: ReactNode; memory?: WorkspaceTab["memory"] }) {
  const content = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!memory) return;
    const scroller = content.current!;
    const top = Number(memory.get("scroll") ?? 0);
    const save = () => {
      // A fast minimize can unmount this view before the next scroll event.
      memory.set("scroll", scroller.scrollTop);
    };
    if (!top) return save;
    scroller.scrollTop = top;
    if (scroller.scrollTop >= top - 1) return save;
    // Lazy chunks may not yet fill the scrollport. Stop on user interaction.
    const observer = new ResizeObserver(() => {
      scroller.scrollTop = top;
      if (scroller.scrollTop >= top - 1) observer.disconnect();
    });
    const stop = () => observer.disconnect();
    observer.observe(scroller.firstElementChild!);
    const events = ["wheel", "touchstart", "keydown", "pointerdown"];
    events.forEach(name => scroller.addEventListener(name, stop, { passive: true }));
    return () => {
      save();
      stop();
      events.forEach(name => scroller.removeEventListener(name, stop));
    };
  }, [memory]);
  return <div ref={content} className="workspace-content">
    <div className="workspace-body">
      <WorkspaceMemory.Provider value={memory ?? null}>{children}</WorkspaceMemory.Provider>
    </div>
  </div>;
}
