import { Show, createEffect, createSignal } from "solid-js";
import { closeDiagramModal, diagramHtml } from "../lib/markdown";

export function DiagramModal() {
  const [scale, setScale] = createSignal(1);
  const [dragging, setDragging] = createSignal(false);
  let stageRef: HTMLDivElement | undefined;
  let dragStart = { x: 0, y: 0, scrollLeft: 0, scrollTop: 0 };

  createEffect(() => {
    if (diagramHtml() !== null) {
      setScale(1);
    }
  });

  function onWheel(e: WheelEvent) {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 0.87;
    setScale((s) => Math.min(4, Math.max(0.25, Number((s * factor).toFixed(2)))));
  }

  return (
    <Show when={diagramHtml()}>
      {(html) => (
        <div
          class="dg-overlay"
          role="dialog"
          aria-modal="true"
          onKeyDown={(e) => {
            if (e.key === "Escape") closeDiagramModal();
          }}
        >
          <div class="dg-bar">
            <span>Trình xem sơ đồ</span>
            <span class="sp" />
            <button
              type="button"
              onClick={() => setScale((s) => Math.max(0.25, Number((s - 0.25).toFixed(2))))}
            >
              −
            </button>
            <span class="pct">{Math.round(scale() * 100)}%</span>
            <button
              type="button"
              onClick={() => setScale((s) => Math.min(4, Number((s + 0.25).toFixed(2))))}
            >
              +
            </button>
            <button type="button" onClick={() => setScale(1)}>
              Đặt lại
            </button>
            <button type="button" onClick={() => closeDiagramModal()}>
              Đóng
            </button>
          </div>

          <div
            ref={stageRef}
            class={`dg-stage ${dragging() ? "drag" : ""}`}
            onWheel={onWheel}
            onPointerDown={(e) => {
              if (!stageRef) return;
              setDragging(true);
              dragStart = {
                x: e.clientX,
                y: e.clientY,
                scrollLeft: stageRef.scrollLeft,
                scrollTop: stageRef.scrollTop,
              };
            }}
            onPointerMove={(e) => {
              if (!dragging() || !stageRef) return;
              stageRef.scrollLeft = dragStart.scrollLeft - (e.clientX - dragStart.x);
              stageRef.scrollTop = dragStart.scrollTop - (e.clientY - dragStart.y);
            }}
            onPointerUp={() => setDragging(false)}
            onPointerCancel={() => setDragging(false)}
          >
            <div
              style={{
                transform: `scale(${scale()})`,
                "transform-origin": "center center",
              }}
              innerHTML={html()}
            />
          </div>
        </div>
      )}
    </Show>
  );
}
