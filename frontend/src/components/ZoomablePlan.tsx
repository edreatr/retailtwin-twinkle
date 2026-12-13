import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { Maximize2, Minus, Plus } from 'lucide-react';

export type PlanView = { zoom: number; cx: number; cy: number };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const MAX_ZOOM = 6;
export const FIT_VIEW: PlanView = { zoom: 1, cx: 0, cy: 0 };

/**
 * A plan drawing that fits its box and can be zoomed (buttons, pinch or Ctrl/⌘ + scroll) and, once zoomed,
 * dragged to pan. `render` draws the plan's <svg> for a view; `lead` goes before the zoom buttons in the toolbar.
 */
export function ZoomablePlan({ widthM, depthM, resetKey, render, lead }: {
  widthM: number;
  depthM: number;
  /** A new plan: back to the whole plan. */
  resetKey?: string;
  render: (view: PlanView) => ReactNode;
  lead?: ReactNode;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; cx: number; cy: number; ppm: number } | null>(null);
  const [view, setView] = useState(FIT_VIEW);
  useEffect(() => setView(FIT_VIEW), [resetKey]);

  const svg = () => boxRef.current?.querySelector<SVGSVGElement>('svg') ?? null;
  const toPlan = (clientX: number, clientY: number) => {
    const ctm = svg()?.getScreenCTM();
    return ctm ? new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse()) : null;
  };
  const zoomAt = (factor: number, clientX?: number, clientY?: number) => {
    const p = clientX == null || clientY == null ? null : toPlan(clientX, clientY);
    setView((v) => {
      const zoom = clamp(v.zoom * factor, 1, MAX_ZOOM);
      if (zoom === v.zoom) return v;
      if (zoom === 1) return FIT_VIEW;
      // From the whole plan the view is centred on it; keep the point under the cursor still while zooming.
      let cx = v.zoom <= 1 ? widthM / 2 : v.cx;
      let cy = v.zoom <= 1 ? depthM / 2 : v.cy;
      if (p) { cx = p.x - ((p.x - cx) * v.zoom) / zoom; cy = p.y - ((p.y - cy) * v.zoom) / zoom; }
      return { zoom, cx: clamp(cx, 0, widthM), cy: clamp(cy, 0, depthM) };
    });
  };
  const zoomRef = useRef(zoomAt);
  zoomRef.current = zoomAt;

  // Pinch on a trackpad (or Ctrl/⌘ + wheel) zooms; a plain wheel still scrolls the page.
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const wheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      zoomRef.current(Math.exp(-event.deltaY * 0.01), event.clientX, event.clientY);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (view.zoom <= 1 || event.button !== 0) return;
    const ppm = svg()?.getScreenCTM()?.a;
    if (!ppm) return;
    drag.current = { x: event.clientX, y: event.clientY, cx: view.cx, cy: view.cy, ppm };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.dataset.panning = 'true';
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    if (!start) return;
    setView((v) => ({ ...v, cx: clamp(start.cx - (event.clientX - start.x) / start.ppm, 0, widthM), cy: clamp(start.cy - (event.clientY - start.y) / start.ppm, 0, depthM) }));
  };
  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    drag.current = null;
    delete event.currentTarget.dataset.panning;
  };

  return (
    <>
      <div
        ref={boxRef}
        className="arch-zoomable"
        data-zoomed={view.zoom > 1 || undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onDoubleClick={(event) => zoomAt(view.zoom >= MAX_ZOOM ? 1 / MAX_ZOOM : 2, event.clientX, event.clientY)}
      >
        {render(view)}
      </div>
      <div className="arch-toolbar">
        {lead}
        <div className="arch-seg arch-zoom" role="group" aria-label="Zoom">
          <button type="button" aria-label="Zoom out" disabled={view.zoom <= 1} onClick={() => zoomAt(1 / 1.5)}><Minus size={13} /></button>
          <span className="tnum">{Math.round(view.zoom * 100)}%</span>
          <button type="button" aria-label="Zoom in" disabled={view.zoom >= MAX_ZOOM} onClick={() => zoomAt(1.5)}><Plus size={13} /></button>
          <button type="button" aria-label="Fit plan to view" disabled={view.zoom <= 1} onClick={() => setView(FIT_VIEW)}><Maximize2 size={12} /></button>
        </div>
      </div>
      <span className="arch-hint" aria-hidden="true">{view.zoom > 1 ? 'Drag to pan · double-click to zoom' : 'Pinch, Ctrl/⌘ + scroll or double-click to zoom'}</span>
    </>
  );
}
