/**
 * A printable report of a New layout comparison: which layout was chosen, the headline numbers before and after, the
 * brief and how far each item got, what changed, both heatmaps, and what is still worth a look. Printed through the
 * browser (Save as PDF): the report is drawn into the page only while printing (see .print-root in index.css).
 */
import { useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { FloorPlanPreview } from '../components/FloorPlanPreview';
import type { Category, FloorPlan, SimulationResult } from '../domain/types';
import { designNotes, gridOf, type DesignNote } from './analysis';
import { targetsOf, verdict, type Brief, type Verdict } from './brief';
import { categoryRows, headline } from './insight';
import { RAMPS, smoothHeat } from './ShopperMap';
import { compareVariant } from './variantCompare';
import { itemOf, KIND, kindOfNote } from './WhatToChange';

export interface ReportData {
  storeName: string;
  /** Which layout the designer chose (none yet: just the comparison). */
  choice?: 'new' | 'keep';
  before: SimulationResult;
  after: SimulationResult;
  planBefore: FloorPlan;
  planAfter: FloorPlan;
  cats: Category[];
  notes: DesignNote[];
  brief: Brief;
  changes: { id: string; text: string }[];
}

const VERDICT_WORD: Record<Verdict, string> = { done: 'Reached', partly: 'Better, not there yet', not: 'Not reached' };

/** Draws the report and opens the print dialog; calls onDone when the dialog closes. */
export function PrintReport({ data, onDone }: { data: ReportData; onDone: () => void }) {
  useEffect(() => {
    const done = () => onDone();
    window.addEventListener('afterprint', done);
    // Let the maps paint before printing.
    const t = setTimeout(() => window.print(), 300);
    return () => { clearTimeout(t); window.removeEventListener('afterprint', done); };
  }, [onDone]);
  // Keeping the current layout: the report is that layout's analysis. Otherwise: the before / after comparison.
  return createPortal(<div className="print-root">{data.choice === 'keep' ? <><AnalysisReport d={data} /><LayoutReport d={data} appendix /></> : <LayoutReport d={data} />}</div>, document.body);
}

/** The current layout's analysis: headline numbers, where shoppers walked, category reach, and What to change. */
function AnalysisReport({ d }: { d: ReportData }) {
  const { before: r, cats, planBefore: fp, notes } = d;
  const h = headline(r, 'all');
  const name = (id: string) => cats.find((c) => c.id === id)?.name ?? fp.zones.find((z) => z.categoryId === id)?.name ?? id;
  const expected = new Map(notes.filter((n) => n.id.startsWith('gap-')).map((n) => [n.id.slice(4), n.finding.includes('busier') ? 'Busier than expected' : 'Quieter than expected']));
  const rows = categoryRows(r, 'all').sort((a, b) => (Number.isFinite(b.passedPct) ? b.passedPct : -1) - (Number.isFinite(a.passedPct) ? a.passedPct : -1));
  const pct = (v: number) => (Number.isFinite(v) ? `${Math.round(v)}%` : '—');
  const date = new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
  const kpis = [
    { label: 'Time in store', unit: 'min avg', v: h.timeInStoreMin.mean.toFixed(1) },
    { label: 'Stops', unit: 'per shopper', v: h.stops.mean.toFixed(1) },
    { label: 'Spontaneous stops', unit: 'per shopper', v: h.unplannedStops.mean.toFixed(2) },
    { label: 'Path walked', unit: 'm avg', v: h.pathM.mean.toFixed(0) },
  ];
  const levels = [['high', 'High'], ['medium', 'Medium'], ['low', 'Low']] as const;
  return (
    <div className="report">
      <header>
        <div className="report-eyebrow">Retail Twin · Analysis report</div>
        <h1>{d.storeName}</h1>
        <p className="report-sub">{date} · The current layout was kept.</p>
      </header>

      <h2>Headline numbers</h2>
      <table>
        <tbody>
          {kpis.map((k) => <tr key={k.label}><td>{k.label} <span className="report-unit">{k.unit}</span></td><td>{k.v}</td></tr>)}
        </tbody>
      </table>

      <h2>Where shoppers walked</h2>
      <div className="report-maps report-maps-one"><ReportMap title="Current layout" r={r} fp={fp} cats={cats} /></div>

      <h2>Category reach</h2>
      <table>
        <thead><tr><th>Category</th><th>Walk past</th><th>Stop</th><th>Against popularity</th></tr></thead>
        <tbody>
          {rows.map((c) => <tr key={c.id}><td>{name(c.id)}</td><td>{pct(c.passedPct)}</td><td>{pct(c.stoppedPct)}</td><td>{expected.get(c.id) ?? 'As expected'}</td></tr>)}
        </tbody>
      </table>

      <h2>What to change</h2>
      {notes.length ? levels.map(([lv, label]) => {
        const ns = notes.filter((n) => n.priority === lv);
        return ns.length ? (
          <div key={lv}>
            <h3>{label} priority</h3>
            <ul>{ns.map((n) => <li key={n.id}>{KIND[kindOfNote(n)].one(itemOf(n, r, fp, cats).label)}. <span className="report-unit">{n.change}</span></li>)}</ul>
          </div>
        ) : null;
      }) : <p>Nothing to change.</p>}
    </div>
  );
}

/** The before / after comparison. As an appendix (after the analysis), it starts on a new page with its own heading. */
function LayoutReport({ d, appendix = false }: { d: ReportData; appendix?: boolean }) {
  const { before, after, cats } = d;
  const notesAfter = useMemo(() => designNotes(after, cats, d.planAfter), [after, cats, d.planAfter]);
  const outcome = useMemo(() => compareVariant(before, after, d.notes, notesAfter), [before, after, d.notes, notesAfter]);
  const targets = useMemo(() => targetsOf(d.brief, d.notes, cats, before, d.planBefore), [d.brief, d.notes, cats, before, d.planBefore]);
  const hb = headline(before, 'all');
  const ha = headline(after, 'all');
  const kpis = [
    { label: 'Time in store', unit: 'min avg', digits: 1, b: hb.timeInStoreMin.mean, a: ha.timeInStoreMin.mean },
    { label: 'Stops', unit: 'per shopper', digits: 1, b: hb.stops.mean, a: ha.stops.mean },
    { label: 'Spontaneous stops', unit: 'per shopper', digits: 2, b: hb.unplannedStops.mean, a: ha.unplannedStops.mean },
    { label: 'Path walked', unit: 'm avg', digits: 0, b: hb.pathM.mean, a: ha.pathM.mean },
    ...outcome.measures.map((m) => ({ label: m.label, unit: m.unit, digits: m.digits, b: m.before, a: m.after })),
  ];
  const chosenNotes = (d.choice === 'new' ? notesAfter : d.notes).filter((n) => n.priority !== 'low').slice(0, 8);
  const chosen = d.choice === 'new' ? { r: after, fp: d.planAfter } : { r: before, fp: d.planBefore };
  const date = new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });

  return (
    <div className={appendix ? 'report report-appendix' : 'report'}>
      <header>
        <div className="report-eyebrow">{appendix ? 'Appendix · The new layout that was tried' : 'Retail Twin · Layout report'}</div>
        <h1>{appendix ? 'Compared with a new layout' : d.storeName}</h1>
        <p className="report-sub">{date} · {appendix ? 'It was not used: the current layout was kept.' : d.choice === 'new' ? 'The new layout was chosen.' : d.choice === 'keep' ? 'The current layout was kept.' : 'Comparison of the current layout and a new one.'}</p>
      </header>

      <h2>Headline numbers</h2>
      <table>
        <thead><tr><th>Measure</th><th>Current layout</th><th>New layout</th><th>Change</th></tr></thead>
        <tbody>
          {kpis.map((k) => {
            const diff = k.a - k.b;
            return (
              <tr key={k.label}>
                <td>{k.label} <span className="report-unit">{k.unit}</span></td>
                <td>{k.b.toFixed(k.digits)}</td>
                <td>{k.a.toFixed(k.digits)}</td>
                <td>{Math.abs(diff) < 10 ** -k.digits ? '—' : `${diff > 0 ? '+' : '−'}${Math.abs(diff).toFixed(k.digits)}`}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <h2>Where shoppers walked</h2>
      <div className="report-maps">
        <ReportMap title="Current layout" r={before} fp={d.planBefore} cats={cats} />
        <ReportMap title="New layout" r={after} fp={d.planAfter} cats={cats} />
      </div>

      {targets.length > 0 && (
        <>
          <h2>The brief</h2>
          <table>
            <tbody>
              {targets.map((t) => (
                <tr key={t.id}>
                  <td>{t.label} <span className="report-unit">{t.source === 'suggestion' ? 'from What to change' : 'your own'}</span></td>
                  <td>{VERDICT_WORD[verdict(t, before, after, notesAfter)]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <h2>What changed</h2>
      {d.changes.length ? <ol>{d.changes.map((c) => <li key={c.id}>{c.text}</li>)}</ol> : <p>No changes.</p>}

      <h2>Still worth a look ({d.choice === 'new' ? 'new layout' : 'current layout'})</h2>
      {chosenNotes.length ? (
        <ul>
          {chosenNotes.map((n) => (
            <li key={n.id}><b>{n.priority === 'high' ? 'High' : 'Medium'}:</b> {KIND[kindOfNote(n)].one(itemOf(n, chosen.r, chosen.fp, cats).label)}</li>
          ))}
        </ul>
      ) : <p>Nothing high or medium priority.</p>}
    </div>
  );
}

function ReportMap({ title, r, fp, cats }: { title: string; r: SimulationResult; fp: FloorPlan; cats: Category[] }) {
  const grid = gridOf(r, 'footfall');
  const heat = useMemo(() => (grid ? smoothHeat(grid, r.grids.cols, r.grids.rows, RAMPS.footfall) : null), [grid, r.grids.cols, r.grids.rows]);
  return (
    <figure>
      <figcaption>{title}</figcaption>
      <FloorPlanPreview
        fp={fp}
        cats={cats}
        showZones={false}
        zoneLines
        className="report-map"
        beneath={heat ? <image href={heat.url} x={0} y={0} width={r.grids.cols * r.grids.cell} height={r.grids.rows * r.grids.cell} preserveAspectRatio="none" /> : undefined}
      />
    </figure>
  );
}
