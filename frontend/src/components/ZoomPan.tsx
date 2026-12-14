import { Minus, Plus, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * A view-only frame for a drawing: scroll or pinch to zoom towards the pointer, drag to pan, double-click or the reset
 * button to see it whole again. The drawing inside is never edited.
 */
export function ZoomPan({ children, className }: { children: ReactNode; className?: string }) {
  const [v, setV] = useState({ k: 1, x: 0, y: 0 });
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ px: number; py: number; x: number; y: number } | null>(null);

  const zoomAt = (factor: number, cx?: number, cy?: number) => setV((cur) => {
    const k = Math.min(8, Math.max(1, cur.k * factor));
    if (k === 1) return { k: 1, x: 0, y: 0 };
    const r = box.current?.getBoundingClientRect();
    // Keep the point under the pointer (or the centre) where it is.
    const px = cx ?? (r ? r.left + r.width / 2 : 0);
    const py = cy ?? (r ? r.top + r.height / 2 : 0);
    const ox = px - (r?.left ?? 0) - (r?.width ?? 0) / 2;
    const oy = py - (r?.top ?? 0) - (r?.height ?? 0) / 2;
    const f = k / cur.k;
    return { k, x: ox - (ox - cur.x) * f, y: oy - (oy - cur.y) * f };
  });

  // A native, non-passive wheel listener, so zooming the plan does not also scroll the page.
  const zoomRef = useRef(zoomAt);
  zoomRef.current = zoomAt;
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => { e.preventDefault(); zoomRef.current(Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY); };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  return (
    <div
      ref={box}
      className={`zp ${className ?? ''}`}
      data-zoomed={v.k > 1 || undefined}
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest('button')) return;
        drag.current = { px: e.clientX, py: e.clientY, x: v.x, y: v.y };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d || v.k === 1) return;
        setV((cur) => ({ ...cur, x: d.x + e.clientX - d.px, y: d.y + e.clientY - d.py }));
      }}
      onPointerUp={() => { drag.current = null; }}
      onDoubleClick={() => setV({ k: 1, x: 0, y: 0 })}
    >
      <div className="zp-inner" style={{ transform: `translate(${v.x}px, ${v.y}px) scale(${v.k})` }}>{children}</div>
      <div className="zp-tools">
        <button type="button" aria-label="Zoom in" onClick={() => zoomAt(1.4)}><Plus size={14} /></button>
        <button type="button" aria-label="Zoom out" onClick={() => zoomAt(1 / 1.4)} disabled={v.k <= 1}><Minus size={14} /></button>
        <button type="button" aria-label="See the whole plan" onClick={() => setV({ k: 1, x: 0, y: 0 })} disabled={v.k <= 1}><RotateCcw size={13} /></button>
      </div>
    </div>
  );
}
