import { useEffect, useRef, useState } from 'react';
import { useEditor } from '../store/editorStore';
import { useProject } from '../store/projectStore';
import { rulerTicks, zoneArea } from '../domain/planStyle';
import { useCursor } from './Canvas2D';
import { pxPerMetre, worldToScreen } from './viewTransform';

/** Ruler thickness in px (matches the landing canvas). */
const RULER = 22;

/**
 * The landing page's drawing-sheet frame for the Design canvas: metre rulers along the top and left that follow pan and
 * zoom, a crosshair with a position readout (and the hovered zone's name and area), and cursor marks on both rulers.
 * Pointer-transparent: every click still reaches the plan.
 */
export function PlanRulers() {
  const view = useEditor((s) => s.view2d);
  const hoverIds = useEditor((s) => s.hoverIds);
  const zones = useProject((s) => s.project.floorPlan.zones);
  const cats = useProject((s) => s.project.context.categories);
  const pt = useCursor((s) => s.pt);
  const ref = useRef<HTMLDivElement>(null);
  const readout = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const a = pxPerMetre(view);
  const map = { a, ox: view.x - RULER, oy: view.y - RULER, w: Math.max(size.w - RULER, 0), h: Math.max(size.h - RULER, 0) };
  const at = pt && worldToScreen(view, pt);
  const inside = !!at && at.x >= RULER && at.y >= RULER && at.x <= size.w && at.y <= size.h;
  const zone = zones.find((z) => hoverIds.includes(z.id));
  const colour = zone && ((zone.categoryId && cats.find((c) => c.id === zone.categoryId)?.color) || zone.color || '#2f5d46');

  // Keep the readout beside the cursor, flipped away from the right and bottom edges.
  const box = readout.current;
  const bw = box?.offsetWidth ?? 150, bh = box?.offsetHeight ?? 24;
  const rx = at ? (at.x + 16 + bw > size.w - 8 ? at.x - 12 - bw : at.x + 14) : 0;
  const ry = at ? (at.y + 16 + bh > size.h - 8 ? at.y - 12 - bh : at.y + 14) : 0;

  return (
    <div ref={ref} className="plan-rulers" aria-hidden="true">
      <div className="arch-ruler arch-ruler-top">
        <svg>{rulerTicks(map, 'x').map((t) => <g key={t.key}><line x1={t.p} x2={t.p} y1={t.label ? 7 : 15} y2={RULER} />{t.label && <text x={t.p + 3} y={11}>{t.label}</text>}</g>)}</svg>
        {inside && <span className="arch-ruler-mark" style={{ display: 'block', transform: `translateX(${at!.x - RULER}px)` }} />}
      </div>
      <div className="arch-ruler arch-ruler-left">
        <svg>{rulerTicks(map, 'y').map((t) => <g key={t.key}><line y1={t.p} y2={t.p} x1={t.label ? 7 : 15} x2={RULER} />{t.label && <text transform={`translate(11 ${t.p - 3}) rotate(-90)`}>{t.label}</text>}</g>)}</svg>
        {inside && <span className="arch-ruler-mark" style={{ display: 'block', transform: `translateY(${at!.y - RULER}px)` }} />}
      </div>
      <span className="arch-ruler-corner">m</span>
      {inside && (
        <>
          <span className="arch-hair arch-hair-x" style={{ display: 'block', transform: `translateX(${at!.x}px)` }} />
          <span className="arch-hair arch-hair-y" style={{ display: 'block', transform: `translateY(${at!.y}px)` }} />
          <div ref={readout} className="arch-readout" style={{ display: 'flex', transform: `translate(${rx}px, ${ry}px)` }}>
            <span>{`X ${pt!.x.toFixed(2)}   Y ${pt!.y.toFixed(2)} m`}</span>
            {zone && <b><i style={{ background: colour }} />{zone.name || 'Zone'} · {zoneArea(zone).toFixed(1)} m²</b>}
          </div>
        </>
      )}
    </div>
  );
}
