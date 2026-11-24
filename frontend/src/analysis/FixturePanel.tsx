import { AlertTriangle, CheckCircle2, CircleX, Info, Lightbulb } from 'lucide-react';
import { Card, Swatch } from '../components/ui';
import { diagnose, filterLabel, type FixtureRow, type ShopperFilter, type Typical } from './insight';
import { TrustBadge } from './TrustBadge';

const ICON = {
  bad: <CircleX size={15} className="text-bad" aria-hidden />,
  warn: <AlertTriangle size={15} className="text-warn" aria-hidden />,
  ok: <CheckCircle2 size={15} className="text-ok" aria-hidden />,
  neutral: <Info size={15} className="text-mute" aria-hidden />,
};

const n0 = (v: number) => (v >= 10 ? Math.round(v).toLocaleString() : v.toFixed(1));

function Row({ label, value, hint, trust }: { label: string; value: string; hint?: string; trust?: 'layout' | 'demand' }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-t border-line/60 py-1.5 text-[12px]">
      <span className="flex items-center gap-1.5 text-mute">
        {label}
        {trust && <TrustBadge kind={trust} />}
      </span>
      <span className="text-right">
        <span className="tnum font-semibold text-ink">{value}</span>
        {hint && <span className="block text-[10.5px] text-faint">{hint}</span>}
      </span>
    </div>
  );
}

/** What happened at one fixture, why, and what to try. */
export function FixturePanel({ row, peers, typical, filter, categoryName, categoryColor, attractivenessOn, onSelect }: {
  row: FixtureRow | null;
  peers: FixtureRow[];
  typical: Typical;
  filter: ShopperFilter;
  categoryName: string;
  categoryColor: string;
  attractivenessOn: boolean;
  onSelect: (id: string) => void;
}) {
  if (!row) {
    return (
      <Card title="Fixture details">
        <p className="py-8 text-center text-[12px] text-mute">Click a fixture on the map to see how many shoppers walk past it, how many stop, and what to try.</p>
      </Card>
    );
  }
  const d = diagnose(row, typical, attractivenessOn);
  const known = Number.isFinite(row.passedPct);
  return (
    <Card title={row.name} subtitle={<span className="flex items-center gap-1.5"><Swatch color={categoryColor} /> {categoryName} · {filterLabel(filter)}</span>}>
      <div className="mb-3 flex items-start gap-2 rounded-xl bg-sunken/70 p-3">
        <span className="mt-0.5 shrink-0">{ICON[d.tone]}</span>
        <div className="min-w-0 text-[12px]">
          <div className="font-semibold text-ink">{d.title}</div>
          <div className="mt-0.5 leading-relaxed text-ink-2">{d.detail}</div>
          {d.action && <div className="mt-1.5 flex gap-1.5 leading-relaxed text-ink-2"><Lightbulb size={13} className="mt-0.5 shrink-0 text-accent" aria-hidden /><span><b>Try:</b> {d.action}</span></div>}
        </div>
      </div>

      <Row
        label="Shoppers who walk past"
        trust="layout"
        value={known ? `${Math.round(row.passedPct)}%` : '—'}
        hint={known ? (row.passedPctRange ? `${Math.round(row.passedPctRange[0])}–${Math.round(row.passedPctRange[1])}% across days · typical ${Math.round(typical.passedPct)}%` : `typical fixture ${Math.round(typical.passedPct)}%`) : 'Re-run to record'}
      />
      <Row label="Spontaneous stops" trust="layout" value={n0(row.unplannedStops)} hint={row.passes > 0 ? `${(row.stopsPerPass * 100).toFixed(1)} per 100 passes · typical ${(typical.stopsPerPass * 100).toFixed(1)}` : undefined} />
      <Row label="Planned stops" trust="demand" value={n0(row.plannedStops)} hint="Shoppers who came for this category" />
      <Row label="Turned away (crowded)" trust="layout" value={n0(row.skips)} hint={row.peak ? `up to ${row.peak} people at once` : undefined} />
      <Row label="Time per stop" value={`${Math.round(row.avgDwellSec)} s`} />
      <p className="mt-1 text-[10.5px] text-faint">Numbers are per run (mean over the simulated days).</p>

      {peers.length > 1 && (
        <div className="mt-4">
          <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-faint">Other {categoryName} fixtures</div>
          <table className="w-full text-[12px]">
            <thead>
              <tr className="text-left text-[10.5px] uppercase tracking-wide text-faint">
                <th className="py-1 font-semibold">Fixture</th>
                <th className="text-right font-semibold">Walk past</th>
                <th className="text-right font-semibold">Stops</th>
              </tr>
            </thead>
            <tbody className="tnum">
              {peers.map((p) => (
                <tr key={p.id} className={p.id === row.id ? 'border-t border-line bg-sunken/60' : 'cursor-pointer border-t border-line hover:bg-sunken/40'} onClick={() => p.id !== row.id && onSelect(p.id)}>
                  <td className="max-w-[140px] truncate py-1 font-sans" title={p.name}>{p.name}</td>
                  <td className="text-right">{Number.isFinite(p.passedPct) ? `${Math.round(p.passedPct)}%` : '—'}</td>
                  <td className="text-right">{n0(p.stops)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-1 text-[10.5px] text-faint">Same category, same demand weight: differences here come from where each fixture stands.</p>
        </div>
      )}
    </Card>
  );
}
