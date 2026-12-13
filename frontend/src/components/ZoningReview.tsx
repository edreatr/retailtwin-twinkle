import { CheckCircle2, FileUp, Info, MousePointerClick, RotateCcw, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { parseFile, type RawPrimitives } from '../api/importApi';
import { alignZoning, type PointPair, type ZoningResponse } from '../api/importApi';
import { withZoning } from '../domain/importers';
import type { FloorPlan } from '../domain/types';
import { FloorPlanPreview } from './FloorPlanPreview';
import { Button, Notice, cx } from './ui';
import { PixelLoader, useActivity } from './Activity';

/** A fit worse than this (metres) asks for two points instead of being trusted. */
export const POOR_FIT_M = 1;
type P = { x: number; y: number };
type View = { src: string; x0: number; y0: number; w: number; h: number };

/** The parsed drawing as ONE <path> (a 48k-line DXF stays a single element, not 48k), in file units. */
export const rawPreview = (raw: RawPrimitives) => {
  const { minX, minY, maxX, maxY } = raw.bounds;
  let d = '';
  for (const p of raw.primitives) {
    if (p.points?.length) {
      d += `M${p.points.map(([x, y]) => `${x} ${y}`).join('L')}${p.closed || p.type === 'polygon' ? 'Z' : ''}`;
      for (const hole of p.holes ?? []) d += `M${hole.map(([x, y]) => `${x} ${y}`).join('L')}Z`;
    }
    else if (p.type === 'circle' && p.center && p.radius) {
      const [x, y] = p.center;
      d += `M${x - p.radius} ${y}a${p.radius} ${p.radius} 0 1 0 ${2 * p.radius} 0a${p.radius} ${p.radius} 0 1 0 ${-2 * p.radius} 0`;
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="${(1000 * (maxY - minY)) / (maxX - minX || 1)}" viewBox="${minX} ${minY} ${maxX - minX} ${maxY - minY}"><path d="${d}" fill="none" stroke="#2b303b" stroke-width="1" vector-effect="non-scaling-stroke"/></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
};

/** The optional card shows with a model and no plan yet, until skipped. */
export const zoningCardVisible = (s: { model: boolean; plan: boolean; skipped: boolean }) => s.model && !s.plan && !s.skipped;

export function ZoningOptionalCard({ onAdd, onSkip }: { onAdd: () => void; onSkip: () => void }) {
  return (
    <Notice icon={<Info size={14} />} title="Have a zone layout?">
      Add it, or skip.
      <span className="mt-1.5 flex gap-2"><Button size="sm" onClick={onAdd}>Add zone layout</Button><Button size="sm" variant="ghost" onClick={onSkip}>Skip</Button></span>
    </Notice>
  );
}

/** A click inside a box showing a (x0,y0,w,h) area fitted with "meet": back to that area's units, or null outside it. */
export function areaPoint(e: MouseEvent<Element>, el: Element, x0: number, y0: number, w: number, h: number): P | null {
  const r = el.getBoundingClientRect();
  const k = Math.min(r.width / w, r.height / h);
  const x = (e.clientX - r.left - (r.width - w * k) / 2) / k;
  const y = (e.clientY - r.top - (r.height - h * k) / 2) / k;
  return x < 0 || y < 0 || x > w || y > h ? null : { x: x0 + x, y: y0 + y };
}

/** Numbered markers (1, 2) so the user can see which plan point goes with which model point. */
const dots = (pts: P[], r: number) => pts.map((p, i) => (
  <g key={i} data-testid={`pick-dot-${i + 1}`}>
    <circle cx={p.x} cy={p.y} r={r} style={{ fill: '#d6336c', stroke: '#fff', strokeWidth: r / 4 }} />
    <text x={p.x} y={p.y + r * 0.38} fontSize={r * 1.1} fontWeight={700} textAnchor="middle" style={{ fill: '#fff' }}>{i + 1}</text>
  </g>
));

/**
 * The two-point fallback, large enough to aim: the plan on the left, the model on the right. Click a corner on the plan,
 * then the same corner on the model; again for a second corner far from the first. Points can be cleared and redone.
 */
function PointPicker({ file, plan, cats, onCancel, onAlign }: {
  file: File;
  plan: FloorPlan;
  cats: React.ComponentProps<typeof FloorPlanPreview>['cats'];
  onCancel: () => void;
  onAlign: (pairs: [PointPair, PointPair]) => void;
}) {
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState('');
  const [planPts, setPlanPts] = useState<P[]>([]);
  const [modelPts, setModelPts] = useState<P[]>([]);
  const imgRef = useRef<HTMLImageElement>(null);
  const modelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let url = '';
    const ext = file.name.split('.').pop()?.toLowerCase();
    if (ext === 'png' || ext === 'jpg' || ext === 'jpeg' || ext === 'svg') {
      url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => setView({ src: url, x0: 0, y0: 0, w: img.naturalWidth, h: img.naturalHeight });
      img.src = url;
    } else {
      parseFile(file).then((raw) => setView({ src: rawPreview(raw), x0: raw.bounds.minX, y0: raw.bounds.minY, w: raw.bounds.maxX - raw.bounds.minX, h: raw.bounds.maxY - raw.bounds.minY }), () => setError('The plan could not be shown for picking points.'));
    }
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [file]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onCancel();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onCancel]);
  const add = (set: React.Dispatch<React.SetStateAction<P[]>>, p: P | null) => p && set((prev) => (prev.length >= 2 ? prev : [...prev, p]));
  const m = 1.2; // FloorPlanPreview's margin around the plan
  const next = planPts.length <= modelPts.length ? 'plan' : 'model';
  const done = planPts.length === 2 && modelPts.length === 2;
  const step = done ? 'Both pairs picked. Press Line up.' : `Point ${Math.max(planPts.length, modelPts.length) + (next === 'plan' ? 1 : 0)}: click it on the ${next}.`;
  const pane = 'relative h-full min-h-0 cursor-crosshair overflow-hidden rounded-xl border-2 bg-[#fbfbfc]';
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-ink/40 p-4" role="dialog" aria-modal="true" aria-label="Pick two matching points">
      <div className="flex h-[min(92vh,900px)] w-[min(96vw,1500px)] flex-col gap-3 rounded-2xl bg-panel p-4 shadow-panel">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="text-[15px] font-semibold text-ink">Line the zone layout up with the model</div>
            <p className="mt-0.5 text-[12.5px] text-ink-2">Pick two corners far apart that you can find on both, e.g. two outer corners of the store. Click a corner on the plan, then the same corner on the model; then the second corner.</p>
          </div>
          <button type="button" aria-label="Close" onClick={onCancel} className="rounded-lg p-1.5 text-mute hover:bg-sunken"><X size={18} /></button>
        </div>
        <p className="text-[13px] font-medium text-accent-ink" role="status" aria-live="polite"><MousePointerClick size={14} className="mr-1 inline" />{step}</p>
        {error && <Notice tone="warn" icon={<Info size={14} />}>{error}</Notice>}
        <div className="grid min-h-0 flex-1 grid-cols-2 gap-3">
          <div className="flex min-h-0 flex-col gap-1">
            <div className="text-[12px] font-medium text-ink-2">Zone layout · {planPts.length}/2</div>
            <div className={cx(pane, next === 'plan' && !done ? 'border-accent' : 'border-line')} data-testid="pick-plan"
              onClick={(e) => view && imgRef.current && add(setPlanPts, areaPoint(e, imgRef.current, view.x0, view.y0, view.w, view.h))}>
              {view
                ? <>
                    <img ref={imgRef} src={view.src} alt="Zone layout: click two points" className="absolute inset-0 h-full w-full object-contain" />
                    <svg viewBox={`${view.x0} ${view.y0} ${view.w} ${view.h}`} preserveAspectRatio="xMidYMid meet" className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true">{dots(planPts, Math.max(view.w, view.h) / 70)}</svg>
                  </>
                : <p className="flex items-center gap-1.5 p-3 text-[12px] text-mute"><PixelLoader size="xs" />Loading the plan…</p>}
            </div>
          </div>
          <div className="flex min-h-0 flex-col gap-1">
            <div className="text-[12px] font-medium text-ink-2">3D model · {modelPts.length}/2</div>
            <div ref={modelRef} className={cx(pane, next === 'model' && !done ? 'border-accent' : 'border-line')} data-testid="pick-model"
              onClick={(e) => modelRef.current && add(setModelPts, areaPoint(e, modelRef.current.querySelector('svg')!, -m, -m, plan.widthM + 2 * m, plan.depthM + 2 * m))}>
              <FloorPlanPreview fp={plan} cats={cats} showZones={false} className="pointer-events-none absolute inset-0 h-full w-full">{dots(modelPts, Math.max(plan.widthM, plan.depthM) / 70)}</FloorPlanPreview>
            </div>
          </div>
        </div>
        <div className="flex items-center justify-end gap-2">
          <Button variant="ghost" onClick={() => { setPlanPts([]); setModelPts([]); }} disabled={!planPts.length && !modelPts.length}><RotateCcw size={14} /> Clear points</Button>
          <Button variant="ghost" onClick={onCancel}>Cancel</Button>
          <Button variant="primary" disabled={!done} onClick={() => onAlign([{ plan: planPts[0], model: modelPts[0] }, { plan: planPts[1], model: modelPts[1] }])}>Line up</Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/**
 * Lines a zoning plan up over a 3D model's floor plan and shows the result. A good automatic fit is accepted at once when
 * `auto` (the start-up page, whose own Confirm is the check); otherwise the user presses "Use this fit". A poor or
 * unknown fit applies nothing and asks for the same two points on the plan and on the model, in a large picker.
 */
export function ZoningReview({ plan, file, onAccept, onCancel, cats, auto = false, byHand = false }: {
  plan: FloorPlan;
  file: File;
  onAccept: (merged: FloorPlan, fitError: number | null) => void;
  onCancel: () => void;
  cats: React.ComponentProps<typeof FloorPlanPreview>['cats'];
  auto?: boolean;
  /** Open the two-point picker straight away (the user chose to line the plan up by hand); nothing is accepted
   *  until the points are given. */
  byHand?: boolean;
}) {
  const [res, setRes] = useState<ZoningResponse | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  useActivity(busy, 'Lining the zone layout up with the model');
  const [picking, setPicking] = useState(byHand);
  const [picked, setPicked] = useState(false);

  const run = (points?: [PointPair, PointPair]) => {
    setBusy(true);
    setError('');
    alignZoning(file, plan, points).then(setRes, (e: Error) => setError(e.message || 'The zone layout could not be read.')).finally(() => setBusy(false));
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { run(); }, [file]);

  const merged = useMemo(() => (res && res.zones.length && !res.needsPoints ? withZoning(plan, res, file.name) : null), [res, plan, file]);
  const poor = !!res && res.zones.length > 0 && (res.needsPoints || res.fitError == null || res.fitError > POOR_FIT_M);
  const ready = !byHand || picked;
  useEffect(() => { if (auto && ready && merged && res && !poor && !busy) onAccept(merged, res.fitError); }, [auto, ready, merged, res, poor, busy, onAccept]);

  // While it is lining up, the activity island at the top says so: nothing more here (on the overview, nothing at all).
  if (busy && auto) return null;
  return (
    <div className="space-y-2 text-[12px]" aria-label="Review zone layout">
      <div className="landing-review-heading"><span><FileUp size={14} /> {file.name}</span><button type="button" aria-label="Discard zone layout" onClick={onCancel}><X size={15} /></button></div>
      {error && <Notice tone="warn" icon={<Info size={14} />}>{error}</Notice>}
      {res?.message && !poor && <Notice icon={<Info size={14} />}>{res.message}</Notice>}
      {res && res.zones.length > 0 && !busy && (
        <>
          {merged && !auto && <div className="landing-review-preview soft-inset"><FloorPlanPreview fp={merged} cats={cats} showZones paletteZones /></div>}
          <p className="landing-scale-hint" data-testid="zoning-fit">
            {res.zones.length} zone{res.zones.length === 1 ? '' : 's'} found · {res.needsPoints ? 'not lined up yet' : res.fitError == null ? 'fit not measured' : `fit error ${res.fitError.toFixed(2)} m`}
          </p>
          {poor && <Notice tone="warn" icon={<Info size={14} />}>The zone layout and your floor plan don't line up on their own. Pick the same two points on both, and the zone layout is fitted to them.</Notice>}
          <div className="flex flex-wrap gap-2">
            {(poor || (byHand && !picked)) && <Button variant="primary" onClick={() => setPicking(true)}><MousePointerClick size={14} /> Pick two points</Button>}
            {!auto && merged && <Button variant={poor ? 'secondary' : 'primary'} onClick={() => onAccept(merged, res.fitError)}><CheckCircle2 size={14} /> {poor ? 'Use this fit anyway' : 'Use this fit'}</Button>}
          </div>
        </>
      )}
      {picking && <PointPicker file={file} plan={plan} cats={cats} onCancel={() => setPicking(false)} onAlign={(pairs) => { setPicking(false); setPicked(true); run(pairs); }} />}
    </div>
  );
}
