import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { BarChart3, CalendarClock, ChevronDown, FileText, Layers, Pin, PinOff, Server, Settings, Trophy, X } from "lucide-react";
import { useNodeMeta } from "@/hooks/useNode";
import { PIN_LIMIT, type WorkspaceTab } from "./workspaces";

function TabLabel({ tab }: { tab: WorkspaceTab }) {
  const node = useNodeMeta(tab.node ?? "", Boolean(tab.node));
  const Icon = tab.detail ? Server : tab.node ? FileText : tab.id === "performance" ? Trophy :
    tab.id === "compare" ? BarChart3 : tab.id === "plans" ? CalendarClock : Settings;
  const label = node ? (tab.detail ? node.name : node.name + " · 报告") : tab.title;
  return <><Icon aria-hidden /><span title={label}>{label}</span></>;
}

interface TabsProps {
  tabs: WorkspaceTab[];
  active?: string;
  onPin: (id: string) => void;
  onClose: (id: string) => void;
  onClear: () => void;
}

export function WorkspaceTabs({ tabs, active, onPin, onClose, onClear }: TabsProps) {
  const [show, setShow] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const navigate = useNavigate();
  const limit = tabs.filter(t => t.pinned).length >= PIN_LIMIT;
  const recent = tabs.reduce((a,b) => a.lastVisit > b.lastVisit ? a : b);
  function open(tab: WorkspaceTab) {
    setShow(false);
    if (tab.id !== active) void navigate(tab.href);
  }
  useLayoutEffect(() => {
    const strip = root.current?.querySelector(".workspace-strip");
    const current = strip?.querySelector<HTMLElement>("[aria-current]");
    if (strip && current) {
      const {left,right} = current.getBoundingClientRect();
      const bounds = strip.getBoundingClientRect();
      strip.scrollLeft += Math.min(0, left - bounds.left) + Math.max(0, right - bounds.right);
    }
  }, [active, tabs]);
  useEffect(() => {
    if (!show) return;
    const outside = (e: Event) => {
      if (!root.current?.contains(e.target as Node)) setShow(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      setShow(false);
      trigger.current?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [show]);
  return <div className={active ? "workspace-tabs" : "workspace-dock"} ref={root}>
    {active ? <nav className="workspace-strip" aria-label="工作区标签">
      {tabs.map(tab => <button key={tab.id} aria-current={tab.id === active ? "page" : undefined}
        data-tab={tab.id} onClick={() => open(tab)}>
        <TabLabel tab={tab} />{tab.pinned && <Pin aria-label="已固定" />}
      </button>)}
    </nav> : <button className="workspace-resume" onClick={() => open(recent)} title="恢复最近的工作区">
      <TabLabel tab={recent} />
    </button>}
    <button className="workspace-list-toggle" ref={trigger} aria-label="工作区列表" title="切换或管理工作区"
      aria-expanded={show} onClick={() => setShow(!show)}><Layers />{tabs.length}<ChevronDown /></button>
    {show && <section className="workspace-list" aria-label="已打开的工作区">
      <header><strong>工作区 · {tabs.length}</strong>
        <button disabled={!tabs.some(t => !t.pinned && t.id !== active)} onClick={onClear}>
          {active ? "关闭其他未固定项" : "清空未固定项"}
        </button>
      </header>
      {tabs.map(tab => <div key={tab.id} data-tab={tab.id}>
        <button onClick={() => open(tab)} aria-current={tab.id === active ? "page" : undefined}>
          <TabLabel tab={tab} />
        </button>
        <button aria-label={tab.pinned ? "取消固定" : "固定工作区"} aria-pressed={tab.pinned}
          title={tab.pinned ? "取消固定" : limit ? "最多固定 " + PIN_LIMIT + " 项" : "固定在前面"}
          disabled={!tab.pinned && limit} onClick={() => onPin(tab.id)}>
          {tab.pinned ? <PinOff /> : <Pin />}
        </button>
        <button aria-label="关闭标签" onClick={() => onClose(tab.id)}><X /></button>
      </div>)}
    </section>}
  </div>;
}
