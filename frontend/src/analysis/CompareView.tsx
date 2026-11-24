import { ArrowDown, ArrowRight, ArrowUp, Minus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Card, Notice, Swatch, cx } from '../components/ui';
import { MISSIONS } from '../domain/missions';
import type { Category, FloorPlan, SimulationResult } from '../domain/types';
import { categoryName } from './analysis';
import { categoryChanges, consistencyText, dayByDay, fixtureChanges, headlineDiffs, missionTimes, planOf, type Consistency, type HeadDiff } from './compare';
import { filterLabel, fixtureRows, type ShopperFilter } from './insight';
import { MapLayerPicker, sharedScale, ShopperMap, type MapLayer } from './ShopperMap';
import { TrustBadge } from './TrustBadge';

const signed = (v: number, digits: number) => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(v).toFixed(digits)}`;
const pct = (v: number) => (Number.isFinite(v) ? `${Math.round(v)}%` : '—');

/** Verdict chip: a consistent difference is shown strongly, a mixed one as noise. */
function Verdict({ c, more = 'higher', less = 'lower' }: { c: Consistency; more?: string; less?: string }) {
  if (c.verdict === 'none') return <span className="text-[11px] text-faint">—</span>;
  const strong = c.verdict !== 'mixed';
  const Icon = c.verdict === 'up' ? ArrowUp : c.verdict === 'down' ? ArrowDown : Minus;
  return (
    <span className={cx('inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px]', strong ? 'bg-accent-soft font-medium text-accent-ink' : 'bg-sunken text-mute')} title={consistencyText(c, more, less)}>
      <Icon size={11} aria-hidden />
      {c.verdict === 'mixed' ? `mixed (${c.higher}/${c.days})` : `${c.verdict === 'up' ? c.higher : c.lower} of ${c.days} days`}
    </span>
  );
}

function HeadTile({ d, labelA, labelB }: { d: HeadDiff; labelA: string; labelB: string }) {
  const delta = d.a - d.b;
  const good = d.better && d.c.verdict !== 'mixed' && d.c.verdict !== 'none' ? (d.better === d.c.verdict ? 'text-ok' : 'text-warn') : 'text-ink';
  return (
    <div className="soft-panel-low px-4 py-3">
      <div className="text-[11px] font-medium uppercase tracking-wide text-mute">{d.label}</div>
      <div className="mt-1 flex items-baseline gap-1.5">
        <span className="tnum text-[13px] text-mute">{d.b.toFixed(d.digits)}</span>
        <ArrowRight size={12} className="text-faint" aria-hidden />
        <span className="tnum text-[22px] font-semibold text-ink">{d.a.toFixed(d.digits)}</span>
        {d.unit && <span className="text-[12px] text-mute">{d.unit}</span>}
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-1.5">
        <span className={cx('tnum text-[12px] font-medium', good)}>{signed(delta, d.digits)}</span>
        <Verdict c={d.c} />
      </div>
      <div className="sr-only">{labelB} {d.b.toFixed(d.digits)}, {labelA} {d.a.toFixed(d.digits)}</div>
    </div>
  );
}

/** Layout A (this result) against layout B (an earlier one), on the same shoppers. */
export function CompareView({ a, b, fp, cats, filter, layer, onLayer }: {
  a: SimulationResult;
  b: SimulationResult;
  fp: FloorPlan;
  cats: Category[];
  filter: ShopperFilter;
  layer: MapLayer;
  onLayer: (l: MapLayer) => void;
}) {
  const labelA = `Layout v${a.meta.layoutVersion}`;
  const labelB = `Layout v${b.meta.layoutVersion}`;
  const rowsA = useMemo(() => fixtureRows(a, filter), [a, filter]);
  const rowsB = useMemo(() => fixtureRows(b, filter), [b, filter]);
  const planA = planOf(a, fp);
  const planB = planOf(b, fp);
  const shared = sharedScale(layer, { result: a, rows: rowsA }, { result: b, rows: rowsB });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const heads = headlineDiffs(a, b, filter);
  const fx = useMemo(() => fixtureChanges(a, b, filter), [a, b, filter]);
  const cc = useMemo(() => categoryChanges(a, b, filter), [a, b, filter]);
  const mt = missionTimes(a, b);
  const daily = dayByDay(a, b);
  const color = (id: string | null) => cats.find((c) => c.id === id)?.color ?? '#8a93a1';

  const changedFixtures = fx
    .filter((x) => x.status !== 'both' || x.moved || (Number.isFinite(x.passedA) && Number.isFinite(x.passedB) && Math.abs(x.passedA - x.passedB) >= 1))
    .sort((p, q) => {
      const rank = (x: typeof p) => (x.status !== 'both' ? 2 : x.c.verdict === 'up' || x.c.verdict === 'down' ? 0 : 1);
      return rank(p) - rank(q) || Math.abs(q.passedA - q.passedB || 0) - Math.abs(p.passedA - p.passedB || 0);
    });

  return (
    <div className="space-y-4">
      {!daily && (
        <Notice tone="warn" title="No day-by-day check">
          {a.ensemble?.perSeed && b.ensemble?.perSeed ? 'The two runs had different shoppers, so days cannot be paired.' : 'One of the results is from an older engine or a single run. Re-run both layouts with Run full simulation to see how consistent each difference is.'}
        </Notice>
      )}

      <div>
        <div className="mb-2 flex flex-wrap items-center gap-2 text-[12px] text-mute">
          <span className="font-semibold text-ink-2">{labelB}</span> <ArrowRight size={12} aria-hidden /> <span className="font-semibold text-ink-2">{labelA}</span>
          <span>· {filterLabel(filter)} · "N of {a.ensemble?.seeds.length ?? 20} days" = on how many of the same simulated days {labelA} came out that way</span>
        </div>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
          {heads.map((d) => <HeadTile key={d.key} d={d} labelA={labelA} labelB={labelB} />)}
        </div>
      </div>

      <Card
        pad={false}
        title={<span className="flex items-center gap-2">Side by side <TrustBadge kind="layout" /></span>}
        subtitle="Same colour scale on both maps. Click a fixture to find it in the tables below."
        actions={<MapLayerPicker layer={layer} onLayer={onLayer} />}
      >
        <div className="grid grid-cols-1 gap-2 p-2 xl:grid-cols-2">
          {[{ r: b, plan: planB, rows: rowsB, label: `${labelB} (before)` }, { r: a, plan: planA, rows: rowsA, label: `${labelA} (this result)` }].map((m) =>
            m.plan ? (
              <ShopperMap key={m.r.id} result={m.r} fp={m.plan} cats={cats} rows={m.rows} filter={filter} layer={layer} onLayer={onLayer} selectedId={selectedId} onSelect={setSelectedId} shared={shared} title={m.label} hidePicker />
            ) : (
              <Card key={m.r.id} title={m.label}>
                <p className="py-10 text-center text-[12px] text-mute">This result was saved before layouts were stored with results, so its plan cannot be drawn. Re-run this layout to see it here.</p>
              </Card>
            ),
          )}
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-7">
          <Card title={<span className="flex items-center gap-2">What changed at fixtures <TrustBadge kind="layout" /></span>} subtitle={`% of shoppers who walk past, ${labelB} → ${labelA}. Consistent changes first.`}>
            {changedFixtures.length ? (
              <div className="max-h-[420px] overflow-auto">
                <table className="w-full text-[12px]">
                  <thead className="sticky top-0 bg-panel">
                    <tr className="text-left text-[10.5px] uppercase tracking-wide text-faint">
                      <th className="py-1 font-semibold">Fixture</th>
                      <th className="text-right font-semibold">Walk past</th>
                      <th className="text-right font-semibold">Change</th>
                      <th className="pl-3 font-semibold">Days</th>
                    </tr>
                  </thead>
                  <tbody className="tnum">
                    {changedFixtures.map((x) => (
                      <tr key={x.id} className={cx('cursor-pointer border-t border-line hover:bg-sunken/40', x.id === selectedId && 'bg-sunken/70')} onClick={() => setSelectedId(x.id)}>
                        <td className="max-w-[220px] py-1.5 font-sans">
                          <span className="flex items-center gap-1.5 truncate"><Swatch color={color(x.categoryId)} /> <span className="truncate" title={x.name}>{x.name}</span></span>
                          <span className="text-[10.5px] text-faint">
                            {categoryName(a, x.categoryId, cats, fp.zones)}
                            {x.status === 'new' ? ' · new in this layout' : x.status === 'removed' ? ' · removed' : x.moved ? ' · moved or resized' : ''}
                          </span>
                        </td>
                        <td className="text-right">{pct(x.passedB)} → {pct(x.passedA)}</td>
                        <td className="text-right font-medium">{Number.isFinite(x.passedA) && Number.isFinite(x.passedB) ? `${signed(x.passedA - x.passedB, 0)} pts` : '—'}</td>
                        <td className="pl-3"><Verdict c={x.c} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="py-6 text-center text-[12px] text-mute">No fixture changed by a point or more.</p>
            )}
            {filter !== 'all' && <p className="mt-2 text-[10.5px] text-faint">Day-by-day checks use all shoppers; switch to "All shoppers" to see them.</p>}
          </Card>
        </div>
        <div className="min-w-0 space-y-4 lg:col-span-5">
          <Card title="Categories" subtitle={`${labelB} → ${labelA}`}>
            <table className="w-full text-[12px]">
              <thead>
                <tr className="text-left text-[10.5px] uppercase tracking-wide text-faint">
                  <th className="py-1 font-semibold">Category</th>
                  <th className="text-right font-semibold"><span className="inline-flex items-center gap-1">Walk past</span></th>
                  <th className="pl-2 font-semibold">Days</th>
                  <th className="text-right font-semibold">Stop</th>
                </tr>
              </thead>
              <tbody className="tnum">
                {cc.map((x) => (
                  <tr key={x.id} className="border-t border-line">
                    <td className="max-w-[130px] truncate py-1.5 font-sans"><Swatch color={color(x.id)} /> <span className="ml-1">{categoryName(a, x.id, cats, fp.zones)}</span></td>
                    <td className="text-right">{pct(x.passedB)} → {pct(x.passedA)}</td>
                    <td className="pl-2"><Verdict c={x.cPassed} /></td>
                    <td className="text-right text-mute">{pct(x.stoppedB)} → {pct(x.stoppedA)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-[10.5px] leading-relaxed text-faint">"Walk past" comes from the layout. "Stop" also follows the category weights, which are the same in both runs, so a change there is the layout's effect too.</p>
          </Card>
          <Card title="Time in store by shopper type" subtitle="Did the change slow anyone down?">
            <table className="w-full text-[12px]">
              <tbody className="tnum">
                {mt.map((x) => (
                  <tr key={x.mission} className="border-t border-line first:border-t-0">
                    <td className="py-1.5 font-sans"><Swatch color={MISSIONS[x.mission].color} /> <span className="ml-1">{MISSIONS[x.mission].label}</span></td>
                    <td className="text-right">{x.b.toFixed(1)} → {x.a.toFixed(1)} min</td>
                    <td className="pl-2 text-right"><Verdict c={x.c} more="longer" less="shorter" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      </div>
    </div>
  );
}
