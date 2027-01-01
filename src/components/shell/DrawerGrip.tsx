import { useEffect, useState } from "react";

const clamp = (width: number) => Math.max(830, Math.min(window.innerWidth - 240, width));

export function DrawerGrip({ onWidth }: { onWidth: (value?: number) => void }) {
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    if (!dragging) return;
    let frame = 0;
    const move = (event: PointerEvent) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => onWidth(clamp(window.innerWidth - event.clientX)));
    };
    window.addEventListener("pointermove", move);
    return () => {
      window.removeEventListener("pointermove", move);
      cancelAnimationFrame(frame);
    };
  }, [dragging, onWidth]);
  return <button className="workspace-grip" aria-label="调整详情宽度" title="拖动或按左右键调整宽度，双击还原"
    onPointerDown={event => {
      if (event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      setDragging(true);
    }}
    onLostPointerCapture={() => setDragging(false)}
    onDoubleClick={() => onWidth()}
    onKeyDown={event => {
      if (event.key === "Enter" || event.key === "Home") onWidth();
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      const width = event.currentTarget.parentElement!.offsetWidth;
      onWidth(clamp(width + (event.key === "ArrowLeft" ? 48 : -48)));
    }}
  />;
}
