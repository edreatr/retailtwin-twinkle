import { CheckCircle2, FileUp, Info, Loader2, Ruler, X } from 'lucide-react';
import { useEffect, useMemo, useState, type MouseEvent } from 'react';
import { parseFile, type RawPrimitives } from '../api/importApi';
import { alignZoning, type PointPair, type ZoningResponse } from '../api/importApi';
import { withZoning } from '../domain/importers';
import type { FloorPlan } from '../domain/types';
import { FloorPlanPreview } from './FloorPlanPreview';
import { Button, Notice } from './ui';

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
    <Notice icon={<Info size={14} />} title="Have a zoning plan?">
      Add it, or skip.
      <span className="mt-1.5 flex gap-2"><Button size="sm" onClick={onAdd}>Add zoning plan</Button><Button size="sm" variant="ghost" onClick={onSkip}>Skip</Button></span>
    </Notice>
  );
}

/** A click inside a box showing a (x0,y0,w,h) area fitted with "meet": back to that area's units, or null outside it. */
function areaPoint(e: MouseEvent<Element>, el: Element, x0: number, y0: number, w: number, h: number): P | null {
  const r = el.getBoundingClientRect();
  const k = Math.min(r.width / w, r.height / h);
  const x = (e.clientX - r.left - (r.width - w * k) / 2) / k;
  const y = (e.clientY - r.top - (r.height - h * k) / 2) / k;
  return x < 0 || y < 0 || x > w || y > h ? null : { x: x0 + x, y: y0 + y };
}

const dots = (pts: P[], r: number) => pts.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={r} fill="#d6336c" stroke="#fff" strokeWidth={r / 4} />);

/**
 * Lines a zoning plan up over a 3D model's floor plan and shows the result. Nothing is applied until the user accepts the fit.
 * A poor or unknown fit asks for the same two points on the plan and on the model.
 */
export function ZoningReview({ plan, file, onAccept, onCancel, cats }: {
  plan: FloorPlan;
  file: File;
  onAccept: (merged: FloorPlan) => void;
  onCancel: () => void;
  cats: React.ComponentProps<typeof FloorPlanPreview>['cats'];
}) {
  const [res, setRes] = useState<ZoningResponse | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const [planPts, setPlanPts] = useState<P[]>([]);
  const [modelPts, setModelPts] = useState<P[]>([]);
  const [view, setView] = useState<View | null>(null);

  const run = (points?: [PointPair, PointPair]) => {
    setBusy(true);
    setError('');
    alignZoning(file, plan, points).then(setRes, (e: Error) => setError(e.message || 'The zoning plan could not be read.')).finally(() => setBusy(false));
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { run(); }, [file]);

  const merged = useMemo(() => (res && res.zones.length ? withZoning(plan, res, file.name) : null), [res, plan, file]);
  const poor = !!res && res.zones.length > 0 && (res.needsPoints || res.fitError == null || res.fitError > POOR_FIT_M);

  // The plan picture for the click-two-points step: an image as it is, a PDF / DXF as its drawn lines.
  useEffect(() => {
    if (!poor || view) return;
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
  }, [poor, view, file]);

  const pairs = planPts.length === 2 && modelPts.length === 2 ? ([{ plan: planPts[0], model: modelPts[0] }, { plan: planPts[1], model: modelPts[1] }] as [PointPair, PointPair]) : null;
  const add = (set: React.Dispatch<React.SetStateAction<P[]>>, p: P | null) => p && set((prev) => (prev.length >= 2 ? [p] : [...prev, p]));
  const m = 1.2; // FloorPlanPreview's margin around the plan

  return (
    <div className="space-y-2 text-[12px]" aria-label="Review zoning plan">
      <div className="landing-review-heading"><span><FileUp size={14} /> {file.name}</span><button type="button" aria-label="Discard zoning plan" onClick={onCancel}><X size={15} /></button></div>
      {busy && <p className="landing-scale-hint"><Loader2 size={12} className="animate-spin" /> Lining the plan up with the model…</p>}
      {error && <Notice tone="warn" icon={<Info size={14} />}>{error}</Notice>}
      {res?.message && <Notice icon={<Info size={14} />}>{res.message}</Notice>}
      {merged && res && (
        <>
          <div className="landing-review-preview soft-inset"><FloorPlanPreview fp={merged} cats={cats} showZones /></div>
          <p className="landing-scale-hint">
            {res.zones.length} zone{res.zones.length === 1 ? '' : 's'} found · {res.fitError == null ? 'fit not measured' : `fit error ${res.fitError.toFixed(2)} m`}
            {poor && ' · This fit is not reliable. Pick the same two points on the plan and on the model.'}
          </p>
          {poor && (
            <div className="grid grid-cols-2 gap-2">
              <div>
                <div className="landing-scale-hint"><Ruler size={13} /> Plan ({planPts.length}/2)</div>
                {view
                  ? <div className="landing-review-preview soft-inset relative cursor-crosshair" onClick={(e) => add(setPlanPts, areaPoint(e, e.currentTarget.querySelector('img')!, view.x0, view.y0, view.w, view.h))}>
                      <img src={view.src} alt="Zoning plan: click two points" />
                      {planPts.length > 0 && <svg viewBox={`${view.x0} ${view.y0} ${view.w} ${view.h}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">{dots(planPts, view.w / 120)}</svg>}
                    </div>
                  : <p className="landing-scale-hint">Loading the plan…</p>}
              </div>
              <div>
                <div className="landing-scale-hint"><Ruler size={13} /> Model ({modelPts.length}/2)</div>
                <div className="landing-review-preview soft-inset cursor-crosshair" onClick={(e) => add(setModelPts, areaPoint(e, e.currentTarget.querySelector('svg')!, -m, -m, plan.widthM + 2 * m, plan.depthM + 2 * m))}>
                  <FloorPlanPreview fp={plan} cats={cats} showZones={false}>{dots(modelPts, plan.widthM / 80)}</FloorPlanPreview>
                </div>
              </div>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            {poor && <Button disabled={!pairs || busy} onClick={() => { run(pairs!); setPlanPts([]); setModelPts([]); }}>Re-align with these points</Button>}
            <Button variant="primary" disabled={busy || !!res?.needsPoints} onClick={() => onAccept(merged)}><CheckCircle2 size={14} /> {poor ? 'Use this fit anyway' : 'Use this fit'}</Button>
          </div>
        </>
      )}
    </div>
  );
}
