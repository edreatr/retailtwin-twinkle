import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Maximize2, Minus, Plus } from 'lucide-react';
import { ArchPlan } from './ArchPlan';
import { Scene3D } from '../editor/Scene3D';
import type { Category, FloorPlan } from '../domain/types';
import { rulerTicks, zoneArea, type RulerMap } from '../domain/planStyle';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Ruler thickness in px. */
const RULER = 22;
const MAX_ZOOM = 6;
const ACCENT = '#293e63';
const FIT = { zoom: 1, cx: 0, cy: 0 };

type Zone = FloorPlan['zones'][number];
/**
 * The landing page's drawing canvas: the store plan at full size with metre rulers, a crosshair and position readout,
 * zone hover (name and area), dimension lines, zoom (buttons or pinch / Ctrl+wheel) and drag to pan, and a one-off
 * "plotting" reveal. In 3D it shows the orbitable model instead.
 */
export function LandingCanvas({ fp, cats, mode, onMode, showZones, onZones }: {
  fp: FloorPlan;
  cats: Category[];
  mode: '2d' | '3d';
  onMode: (mode: '2d' | '3d') => void;
  showZones: boolean;
  onZones: (show: boolean) => void;
}) {
  const canvasRef = useRef<HTMLDivElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const leftRef = useRef<HTMLDivElement>(null);
  const hairX = useRef<HTMLSpanElement>(null);
  const hairY = useRef<HTMLSpanElement>(null);
  const markX = useRef<HTMLSpanElement>(null);
  const markY = useRef<HTMLSpanElement>(null);
  const readout = useRef<HTMLDivElement>(null);
  const coords = useRef<HTMLSpanElement>(null);
  const drag = useRef<{ x: number; y: number; cx: number; cy: number } | null>(null);
  const [view, setView] = useState(FIT);
  const [map, setMap] = useState<RulerMap | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const plan2d = mode === '2d';

  useEffect(() => { setView(FIT); setHover(null); }, [fp.id]);
  // The plotter reveal runs for a fixed time, then its class comes off, so the plan can never stay clipped away
  // (a browser may hold a CSS animation at its first frame, e.g. in a background tab).
  const [plotting, setPlotting] = useState(true);
  useEffect(() => {
    setPlotting(true);
    const timer = window.setTimeout(() => setPlotting(false), 1300);
    return () => window.clearTimeout(timer);
  }, [fp.id, mode]);

  const planSvg = () => canvasRef.current?.querySelector<SVGSVGElement>('svg.arch-plan') ?? null;
  const toPlan = (clientX: number, clientY: number) => {
    const ctm = planSvg()?.getScreenCTM();
    return ctm ? new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse()) : null;
  };

  const measure = useCallback(() => {
    const ctm = canvasRef.current?.querySelector<SVGSVGElement>('svg.arch-plan')?.getScreenCTM();
    const top = topRef.current?.getBoundingClientRect();
    const left = leftRef.current?.getBoundingClientRect();
    if (!ctm || !top || !left) return setMap(null);
    // Divide out any CSS scale on an ancestor (the entrance animation), so the map stays right once it finishes.
    const sx = top.width / (topRef.current!.offsetWidth || 1);
    const sy = left.height / (leftRef.current!.offsetHeight || 1);
    setMap({ a: ctm.a / sx, ox: (ctm.e - top.left) / sx, oy: (ctm.f - left.top) / sy, w: topRef.current!.offsetWidth, h: leftRef.current!.offsetHeight });
  }, []);
  useLayoutEffect(measure, [measure, view, mode, fp]);
  useEffect(() => {
    const el = canvasRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure]);

  const zoomAt = (factor: number, clientX?: number, clientY?: number) => {
    const p = clientX == null || clientY == null ? null : toPlan(clientX, clientY);
    setView((v) => {
      const zoom = clamp(v.zoom * factor, 1, MAX_ZOOM);
      if (zoom === v.zoom) return v;
      if (zoom === 1) return FIT;
      // At fit the view is centred on the plan; keep the point under the cursor still while zooming.
      let cx = v.zoom <= 1 ? fp.widthM / 2 : v.cx;
      let cy = v.zoom <= 1 ? fp.depthM / 2 : v.cy;
      if (p) { cx = p.x - ((p.x - cx) * v.zoom) / zoom; cy = p.y - ((p.y - cy) * v.zoom) / zoom; }
      return { zoom, cx: clamp(cx, 0, fp.widthM), cy: clamp(cy, 0, fp.depthM) };
    });
  };
  const zoomRef = useRef(zoomAt);
  zoomRef.current = zoomAt;

  // Pinch on a trackpad (or Ctrl/Cmd + wheel) zooms; a plain wheel still scrolls the page.
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const wheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey) || !el.querySelector('svg.arch-plan')) return;
      event.preventDefault();
      zoomRef.current(Math.exp(-event.deltaY * 0.01), event.clientX, event.clientY);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);

  const hideCursor = () => { if (canvasRef.current) delete canvasRef.current.dataset.cursor; };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const canvas = canvasRef.current;
    if (!canvas || !plan2d) return;
    const start = drag.current;
    if (start && map) {
      setView((v) => ({ ...v, cx: clamp(start.cx - (event.clientX - start.x) / map.a, 0, fp.widthM), cy: clamp(start.cy - (event.clientY - start.y) / map.a, 0, fp.depthM) }));
    }
    const rect = canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    if (x < RULER || y < RULER || event.pointerType !== 'mouse') return hideCursor();
    canvas.dataset.cursor = 'on';
    hairX.current?.style.setProperty('transform', `translateX(${x}px)`);
    hairY.current?.style.setProperty('transform', `translateY(${y}px)`);
    markX.current?.style.setProperty('transform', `translateX(${x - RULER}px)`);
    markY.current?.style.setProperty('transform', `translateY(${y - RULER}px)`);
    const p = toPlan(event.clientX, event.clientY);
    if (p && coords.current) coords.current.textContent = `X ${p.x.toFixed(2)}   Y ${p.y.toFixed(2)} m`;
    const box = readout.current;
    if (box) {
      const flipX = x + 16 + box.offsetWidth > rect.width - 8;
      const flipY = y + 16 + box.offsetHeight > rect.height - 8;
      box.style.transform = `translate(${flipX ? x - 12 - box.offsetWidth : x + 14}px, ${flipY ? y - 12 - box.offsetHeight : y + 14}px)`;
    }
  };
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!plan2d || view.zoom <= 1 || event.button !== 0 || (event.target as HTMLElement).closest('button')) return;
    drag.current = { x: event.clientX, y: event.clientY, cx: view.cx, cy: view.cy };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.dataset.panning = 'true';
  };
  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    drag.current = null;
    delete event.currentTarget.dataset.panning;
  };

  const hovered = showZones ? fp.zones.find((z) => z.id === hover) : undefined;
  // Hovering a zone washes it in its own colour and outlines it.
  const catColour = new Map(cats.map((c) => [c.id, c.color]));
  const zoneColour = (z: Zone) => (z.categoryId && catColour.get(z.categoryId)) || z.color || ACCENT;
  const overlay = showZones && fp.zones.map((z) => {
    const on = z.id === hover;
    const props = {
      fill: on ? zoneColour(z) : 'transparent', fillOpacity: on ? 0.16 : 1, stroke: on ? zoneColour(z) : 'none', strokeWidth: 0.05, pointerEvents: 'all' as const,
      onPointerEnter: () => setHover(z.id), onPointerLeave: () => setHover((h) => (h === z.id ? null : h)),
    };
    return z.polygon
      ? <polygon key={z.id} points={z.polygon.map((q) => `${q.x},${q.y}`).join(' ')} {...props} />
      : <rect key={z.id} x={z.x - z.width / 2} y={z.y - z.depth / 2} width={z.width} height={z.depth} {...props} />;
  });
  // Scale bar: 0 → a round length about 150 px long on screen, in four segments.
  const barM = map ? ([1, 2, 4, 5, 8, 10, 20, 40, 50, 100].find((m) => m * map.a >= 130) ?? 100) : 0;

  return (
    <div
      ref={canvasRef}
      className="arch-canvas"
      data-mode={mode}
      data-zoomed={view.zoom > 1 || undefined}
      onPointerMove={onPointerMove}
      onPointerLeave={hideCursor}
      onPointerEnter={measure}
      onPointerDown={onPointerDown}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      {plan2d ? (
        <>
          <div className="arch-plot" key={`plot-${fp.id}`} data-plotting={plotting || undefined}>
            <ArchPlan fp={fp} cats={cats} showZones={showZones} view={view} className="studio-floorplan-svg arch-plan">{overlay}</ArchPlan>
            {plotting && <span className="arch-scan" aria-hidden="true" />}
          </div>
          <div ref={topRef} className="arch-ruler arch-ruler-top" aria-hidden="true">
            {map && <svg>{rulerTicks(map, 'x').map((t) => <g key={t.key}><line x1={t.p} x2={t.p} y1={t.label ? 7 : 15} y2={RULER} />{t.label && <text x={t.p + 3} y={11}>{t.label}</text>}</g>)}</svg>}
            <span ref={markX} className="arch-ruler-mark" />
          </div>
          <div ref={leftRef} className="arch-ruler arch-ruler-left" aria-hidden="true">
            {map && <svg>{rulerTicks(map, 'y').map((t) => <g key={t.key}><line y1={t.p} y2={t.p} x1={t.label ? 7 : 15} x2={RULER} />{t.label && <text transform={`translate(11 ${t.p - 3}) rotate(-90)`}>{t.label}</text>}</g>)}</svg>}
            <span ref={markY} className="arch-ruler-mark" />
          </div>
          <span className="arch-ruler-corner" aria-hidden="true">m</span>
          <span ref={hairX} className="arch-hair arch-hair-x" aria-hidden="true" />
          <span ref={hairY} className="arch-hair arch-hair-y" aria-hidden="true" />
          <div ref={readout} className="arch-readout" aria-hidden="true">
            <span ref={coords} />
            {hovered && <b><i style={{ background: zoneColour(hovered) }} />{hovered.name || 'Zone'} · {zoneArea(hovered).toFixed(1)} m²</b>}
          </div>
        </>
      ) : <div className="arch-3d"><Scene3D /></div>}

      <div className="arch-toolbar">
        <div className="arch-seg" role="group" aria-label="Preview view">
          <button type="button" aria-pressed={plan2d} onClick={() => onMode('2d')}>Plan</button>
          <button type="button" aria-pressed={!plan2d} onClick={() => onMode('3d')}>3D</button>
        </div>
        {plan2d && <>
          <button type="button" className="arch-tool" aria-pressed={showZones} onClick={() => onZones(!showZones)}>Zones</button>
          <div className="arch-seg arch-zoom" role="group" aria-label="Zoom">
            <button type="button" aria-label="Zoom out" disabled={view.zoom <= 1} onClick={() => zoomAt(1 / 1.5)}><Minus size={13} /></button>
            <span className="tnum">{Math.round(view.zoom * 100)}%</span>
            <button type="button" aria-label="Zoom in" disabled={view.zoom >= MAX_ZOOM} onClick={() => zoomAt(1.5)}><Plus size={13} /></button>
            <button type="button" aria-label="Fit plan to view" disabled={view.zoom <= 1} onClick={() => setView(FIT)}><Maximize2 size={12} /></button>
          </div>
        </>}
      </div>
      {plan2d && map && (
        <div className="arch-scalebar" aria-hidden="true">
          <span className="arch-scalebar-title">Floor plan</span>
          <div className="arch-scalebar-bar" style={{ width: barM * map.a }}>{[0, 1, 2, 3].map((k) => <i key={k} />)}</div>
          <div className="arch-scalebar-labels" style={{ width: barM * map.a }}><span>0</span><span>{barM / 2}</span><span>{barM} m</span></div>
        </div>
      )}
      {plan2d && <span className="arch-hint" aria-hidden="true">{view.zoom > 1 ? 'Drag to pan' : 'Pinch or Ctrl/⌘ + scroll to zoom'}</span>}
    </div>
  );
}
