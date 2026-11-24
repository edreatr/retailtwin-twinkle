import { Card, Swatch } from '../components/ui';
import { filterLabel, type CategoryRow, type ShopperFilter } from './insight';
import { TrustBadge } from './TrustBadge';

/** Walked-past bars use the map's "seen by" blue; stopped bars a deeper step of the same hue. */
const SEEN = '#6da7ec';
const STOPPED = '#184f95';

function Bar({ value, color, label }: { value: number; color: string; label: string }) {
  const ok = Number.isFinite(value);
  return (
    <div className="flex items-center gap-2" aria-label={`${label}: ${ok ? `${Math.round(value)}%` : 'not recorded'}`}>
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-line">
        <div className="h-full rounded-full" style={{ width: `${ok ? Math.max(0, Math.min(100, value)) : 0}%`, background: color }} />
      </div>
      <span className="tnum w-10 text-right text-[12px] text-ink-2">{ok ? `${Math.round(value)}%` : '—'}</span>
    </div>
  );
}

/** Per category: share of shoppers who walk past it (layout) and who stop there (follows demand). */
export function CategoryExposure({ rows, names, colors, demand, filter }: {
  rows: CategoryRow[];
  names: Map<string, string>;
  colors: Map<string, string>;
  demand: Map<string, number>;
  filter: ShopperFilter;
}) {
  const sorted = [...rows].sort((a, b) => (Number.isFinite(b.passedPct) ? b.passedPct : -1) - (Number.isFinite(a.passedPct) ? a.passedPct : -1));
  return (
    <Card title="Category reach" subtitle={`${filterLabel(filter)}: how many walk past each category, and how many stop there.`}>
      <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-ink-2">
        <span className="inline-flex items-center gap-1.5"><Swatch color={SEEN} /> Walked past <TrustBadge kind="layout" /></span>
        <span className="inline-flex items-center gap-1.5"><Swatch color={STOPPED} /> Stopped <TrustBadge kind="demand" /></span>
      </div>
      <ul className="space-y-3">
        {sorted.map((c) => (
          <li key={c.id} className="grid grid-cols-[minmax(90px,150px)_1fr] items-center gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 truncate text-[13px] font-medium text-ink" title={names.get(c.id)}><Swatch color={colors.get(c.id) ?? '#8a93a1'} /> {names.get(c.id) ?? c.id}</div>
              <div className="text-[11px] text-faint">demand {Math.round(demand.get(c.id) ?? 0)}% · {Math.round(c.sharePct)}% of stops</div>
            </div>
            <div className="space-y-1">
              <Bar value={c.passedPct} color={SEEN} label="Walked past" />
              <Bar value={c.stoppedPct} color={STOPPED} label="Stopped" />
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-[10.5px] leading-relaxed text-faint">A wide gap between the two bars means many shoppers see the category but few stop. Low "walked past" means the category is hard to find: a layout issue.</p>
    </Card>
  );
}
