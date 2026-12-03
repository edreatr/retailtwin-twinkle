import { Card } from '../components/ui';
import { filterLabel, type CategoryRow, type ShopperFilter } from './insight';

/** Walked-past uses the map's "seen by" blue; stopped a deeper step of the same hue. */
const SEEN = '#6da7ec';
const STOPPED = '#184f95';

function Meter({ value, color, label }: { value: number; color: string; label: string }) {
  const ok = Number.isFinite(value);
  return (
    <div aria-label={`${label}: ${ok ? `${Math.round(value)}%` : 'not recorded'}`}>
      <div className="flex items-baseline justify-between">
        <span className="text-[11px] text-mute">{label}</span>
        <span className="tnum text-[15px] font-semibold text-ink">{ok ? `${Math.round(value)}%` : '—'}</span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-line">
        <div className="h-full rounded-full" style={{ width: `${ok ? Math.max(0, Math.min(100, value)) : 0}%`, background: color }} />
      </div>
    </div>
  );
}

/** Per category, one small card: share of shoppers who walk past it (layout) and who stop there (follows demand). */
export function CategoryExposure({ rows, names, colors, filter }: {
  rows: CategoryRow[];
  names: Map<string, string>;
  colors: Map<string, string>;
  filter: ShopperFilter;
}) {
  const sorted = [...rows].sort((a, b) => (Number.isFinite(b.passedPct) ? b.passedPct : -1) - (Number.isFinite(a.passedPct) ? a.passedPct : -1));
  return (
    <Card
      title="Category reach"
      subtitle={`${filterLabel(filter)}: how many walk past each category, and how many stop there.`}
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        {sorted.map((c) => (
          <div key={c.id} className="soft-panel-low space-y-2.5 px-3.5 py-3">
            <div className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: colors.get(c.id) ?? '#8a93a1' }} aria-hidden />
              <span className="truncate text-[13px] font-semibold text-ink" title={names.get(c.id)}>{names.get(c.id) ?? c.id}</span>
            </div>
            <Meter value={c.passedPct} color={SEEN} label="walk past" />
            <Meter value={c.stoppedPct} color={STOPPED} label="stop" />
          </div>
        ))}
      </div>
      <p className="mt-3 text-[10.5px] leading-relaxed text-faint">Low "walk past" means a category is hard to find: a layout issue. A big gap between "walk past" and "stop" means many see it but few stop.</p>
    </Card>
  );
}
