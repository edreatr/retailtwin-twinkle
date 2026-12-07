import { AlertTriangle, Ban, CheckCircle2, CircleX, Eye, Hand, Info, LayoutGrid, Lightbulb, PersonStanding, Target, Timer } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Card, Swatch, cx } from '../components/ui';
import { fixtureZone, type Pt } from '../domain/geometry';
import { boxOf, zoneBox } from '../domain/snap';
import type { FloorPlan, Zone } from '../domain/types';
import { diagnose, filterLabel, type CategoryRow, type FixtureRow, type ShopperFilter, type Typical } from './insight';
import { PICK, RAMPS, rampAt } from './ShopperMap';

/** Verdict colours: solid and strong, so a fixture's verdict reads at a glance. */
const TONE = {
  bad: { Icon: CircleX, color: '#c0392b' },
  warn: { Icon: AlertTriangle, color: '#d27d12' },
  ok: { Icon: CheckCircle2, color: '#2f8a57' },
  neutral: { Icon: Info, color: '#6b7380' },
};

const NO_ZONE = '__none__';
const n0 = (v: number) => (v >= 10 ? Math.round(v).toLocaleString() : v.toFixed(1));
const pct = (v: number) => (Number.isFinite(v) ? `${Math.round(v)}%` : '—');
const pts = (p: Pt[]) => p.map((q) => `${q.x},${q.y}`).join(' ');

/** One zone from above, drawn like a designer's plan: soft floor with a 1 m grid, the zone lightly tinted and named,
 * fixtures as rounded blocks coloured by how many shoppers walk past, each with its %. Only this zone is drawn. */
function ZoneMiniMap({ zone, name, fixtures, plan, maxPct, color, selectedId, onSelect }: {
  zone: Zone | null;
  name: string;
  fixtures: FixtureRow[];
  plan: FloorPlan;
  maxPct: number;
  color: string;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const byId = new Map(plan.objects.map((o) => [o.id, o]));
  const shown = fixtures.map((p) => ({ p, o: byId.get(p.id) })).filter((x): x is { p: FixtureRow; o: NonNullable<typeof x.o> } => !!x.o);
  if (!shown.length) return null;
  const boxes = [...shown.map((x) => boxOf(x.o)), ...(zone ? [zoneBox(zone)] : [])];
  const raw = { minX: Math.min(...boxes.map((b) => b.minX)), minY: Math.min(...boxes.map((b) => b.minY)), maxX: Math.max(...boxes.map((b) => b.maxX)), maxY: Math.max(...boxes.map((b) => b.maxY)) };
  const span = Math.max(raw.maxX - raw.minX, raw.maxY - raw.minY, 2);
  const pad = span * 0.12;
  const minX = raw.minX - pad;
  const minY = raw.minY - pad * 1.6; // room for the zone name and labels above
  const w = raw.maxX - raw.minX + 2 * pad;
  const h = raw.maxY - raw.minY + pad * 2.6;
  const ramp = RAMPS.exposure;
  const font = span / 19;
  const r = Math.min(0.12, span / 80);
  const uid = zone?.id ?? 'none';
  const block = (o: { x: number; y: number; width: number; depth: number; rotation: number }, extra = 0) => ({
    x: -o.width / 2 - extra,
    y: -o.depth / 2 - extra,
    width: o.width + 2 * extra,
    height: o.depth + 2 * extra,
    rx: r + extra,
    transform: `translate(${o.x} ${o.y}) rotate(${o.rotation})`,
  });
  return (
    <svg viewBox={`${minX} ${minY} ${w} ${h}`} className="block max-h-[220px] w-full" role="group" aria-label={`${name} from above`}>
      <defs>
        <filter id={`shadow-${uid}`} x="-20%" y="-20%" width="140%" height="160%">
          <feDropShadow dx="0" dy={span / 160} stdDeviation={span / 140} floodColor="#1d2129" floodOpacity="0.22" />
        </filter>
        <pattern id={`grid-${uid}`} width="1" height="1" patternUnits="userSpaceOnUse">
          <path d="M 1 0 L 0 0 0 1" fill="none" stroke="#1d2129" strokeOpacity="0.05" strokeWidth={span / 400} />
        </pattern>
      </defs>
      <rect x={minX} y={minY} width={w} height={h} fill="#f4f2ee" />
      <rect x={minX} y={minY} width={w} height={h} fill={`url(#grid-${uid})`} />

      {zone &&
        (zone.polygon?.length ? (
          <polygon points={pts(zone.polygon)} fill={color} fillOpacity={0.14} stroke={color} strokeOpacity={0.55} strokeWidth={span / 260} strokeLinejoin="round" />
        ) : (
          <rect x={zone.x - zone.width / 2} y={zone.y - zone.depth / 2} width={zone.width} height={zone.depth} rx={r * 2} fill={color} fillOpacity={0.14} stroke={color} strokeOpacity={0.55} strokeWidth={span / 260} />
        ))}
      {zone && (
        <text x={zoneBox(zone).minX} y={zoneBox(zone).minY - font * 0.55} fontSize={font * 0.85} fontWeight={700} letterSpacing={font * 0.06} fill={color}>
          {name.toUpperCase()}
        </text>
      )}

      {shown.map(({ p, o }) => {
        const known = Number.isFinite(p.passedPct);
        const sel = p.id === selectedId;
        const hot = sel || hover === p.id;
        const fill = known ? rampAt(ramp, p.passedPct / maxPct) : '#d6d8dd';
        const dark = known && p.passedPct / maxPct > 0.5;
        const label = known ? `${Math.round(p.passedPct)}%` : '';
        const fits = Math.min(o.width, o.depth) > font * 1.25 && Math.max(o.width, o.depth) > font * 2.3;
        const b = boxOf(o);
        return (
          <g key={p.id} onClick={() => onSelect(p.id)} onPointerEnter={() => setHover(p.id)} onPointerLeave={() => setHover(null)} style={{ cursor: 'pointer' }}>
            <title>{`${p.name}: ${known ? `${label} of shoppers walk past` : 'not recorded'}`}</title>
            {sel && <rect {...block(o, span / 90)} fill="none" stroke={PICK} strokeWidth={span / 140} />}
            <rect {...block(o)} fill={fill} stroke={p.unreachable ? '#c0392b' : '#ffffff'} strokeWidth={p.unreachable ? span / 150 : span / 300} filter={hot ? `url(#shadow-${uid})` : undefined} opacity={selectedId && !sel && !hot ? 0.82 : 1} />
            {label && fits && (
              <text x={o.x} y={o.y} fontSize={font} textAnchor="middle" dominantBaseline="central" fontWeight={650} fill={dark ? '#ffffff' : '#1d2129'} style={{ pointerEvents: 'none' }}>
                {label}
              </text>
            )}
            {label && !fits && (
              <g style={{ pointerEvents: 'none' }}>
                <rect x={o.x - font * 1.25} y={b.minY - font * 1.55} width={font * 2.5} height={font * 1.25} rx={font * 0.62} fill={hot ? '#1d2129' : '#ffffff'} stroke="#1d2129" strokeOpacity={hot ? 0 : 0.12} strokeWidth={span / 400} />
                <text x={o.x} y={b.minY - font * 0.92} fontSize={font * 0.82} textAnchor="middle" dominantBaseline="central" fontWeight={650} fill={hot ? '#ffffff' : '#1d2129'}>
                  {label}
                </text>
              </g>
            )}
          </g>
        );
      })}
    </svg>
  );
}

/** Ten little people, one per 10 shoppers, the first ones coloured. */
function People({ per100, color, label }: { per100: number; color: string; label: ReactNode }) {
  const n = Math.max(0, Math.min(10, Math.round(per100 / 10)));
  return (
    <div className="flex items-center gap-2.5">
      <div className="flex shrink-0" aria-hidden>
        {Array.from({ length: 10 }, (_, i) => (
          <PersonStanding key={i} size={15} strokeWidth={2.4} style={{ color: i < n ? color : '#cfd2d8', marginLeft: i ? -3 : 0 }} />
        ))}
      </div>
      <span className="text-[12px] text-ink-2">{label}</span>
    </div>
  );
}

function Mini({ icon, value, label, title, warn }: { icon: ReactNode; value: string; label: string; title?: string; warn?: boolean }) {
  return (
    <div className="flex items-center gap-2 rounded-xl bg-sunken/60 px-2.5 py-2" title={title}>
      <span className={cx('shrink-0', warn ? 'text-warn' : 'text-mute')}>{icon}</span>
      <div className="min-w-0 leading-tight">
        <div className="tnum text-[14px] font-semibold text-ink">{value}</div>
        <div className="truncate text-[11px] text-mute">{label}</div>
      </div>
    </div>
  );
}

interface ZoneEntry {
  id: string;
  zone: Zone | null;
  name: string;
  color: string;
  categoryId: string | null;
  fixtures: FixtureRow[];
}

/**
 * Zone first, then fixture: pick a zone (or click a fixture on the map) to see how the zone does, its fixtures from
 * above, and then one fixture's details.
 */
export function ZonePanel({ rows, plan, catRows, catName, catColor, typical, filter, attractivenessOn, selectedId, onSelect, maxPct, visitors, zoneRequest, onZone }: {
  rows: FixtureRow[];
  plan: FloorPlan;
  catRows: CategoryRow[];
  catName: (id: string | null) => string;
  catColor: (id: string | null) => string;
  typical: Typical;
  filter: ShopperFilter;
  attractivenessOn: boolean;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** Top of the map's colour scale, so the mini-map matches it. */
  maxPct: number;
  /** Shoppers per run for the current filter. */
  visitors: number;
  /** A zone to open (e.g. from a category card); a new object each time, so asking twice works. Ignored if the zone has no fixtures here. */
  zoneRequest?: { id: string } | null;
  /** The zone shown, so the store map can light it up; `picked` when the user chose it here. Undefined for "Outside zones". */
  onZone?: (zone: Zone | undefined, picked: boolean) => void;
}) {
  const zones = useMemo<ZoneEntry[]>(() => {
    const byObj = new Map(plan.objects.map((o) => [o.id, o]));
    const groups = new Map<string, FixtureRow[]>();
    for (const x of rows) {
      const o = byObj.get(x.id);
      const z = o ? fixtureZone(o, plan.zones) : undefined;
      const k = z?.id ?? NO_ZONE;
      groups.set(k, [...(groups.get(k) ?? []), x]);
    }
    const out: ZoneEntry[] = plan.zones
      .filter((z) => groups.has(z.id))
      .map((z) => ({ id: z.id, zone: z, name: z.name.trim() || catName(z.categoryId ?? null), color: catColor(z.categoryId ?? null), categoryId: z.categoryId ?? null, fixtures: groups.get(z.id)! }));
    if (groups.has(NO_ZONE)) out.push({ id: NO_ZONE, zone: null, name: 'Outside zones', color: '#8a93a1', categoryId: null, fixtures: groups.get(NO_ZONE)! });
    return out;
  }, [rows, plan, catName, catColor]);

  const zoneOf = (fid: string | null) => zones.find((z) => z.fixtures.some((x) => x.id === fid))?.id;
  const [zoneId, setZoneId] = useState<string | undefined>(() => zoneOf(selectedId) ?? zones[0]?.id);
  // A fixture clicked on the big map opens its zone.
  useEffect(() => {
    const z = zoneOf(selectedId);
    if (z) setZoneId(z);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);
  // A zone asked for from outside (a category card or note) opens too.
  useEffect(() => {
    if (zoneRequest && zones.some((z) => z.id === zoneRequest.id)) setZoneId(zoneRequest.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoneRequest]);

  const zone = zones.find((z) => z.id === zoneId) ?? zones[0];
  // Tell the map which zone this panel is about.
  const shownZone = zone?.zone ?? undefined;
  useEffect(() => {
    onZone?.(shownZone, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownZone]);
  if (!zone) {
    return (
      <Card title="Zones">
        <p className="py-8 text-center text-[12px] text-mute">No fixtures to show.</p>
      </Card>
    );
  }
  const cat = catRows.find((c) => c.id === zone.categoryId);
  const fixture = zone.fixtures.find((x) => x.id === selectedId) ?? null;
  const sorted = [...zone.fixtures].sort((a, b) => (Number.isFinite(b.passedPct) ? b.passedPct : -1) - (Number.isFinite(a.passedPct) ? a.passedPct : -1));

  return (
    <Card title="Zones" subtitle={`Pick a zone, then a fixture · lit up on the store map · ${filterLabel(filter)}`}>
      {/* Zone picker */}
      <div className="-mx-1 mb-3 flex flex-wrap gap-1.5">
        {zones.map((z) => (
          <button
            key={z.id}
            type="button"
            onClick={() => (setZoneId(z.id), onSelect(null), onZone?.(z.zone ?? undefined, true))}
            aria-pressed={z.id === zone.id}
            className={cx(
              'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-medium transition-colors',
              z.id === zone.id ? 'bg-ink text-white' : 'bg-sunken text-ink-2 hover:bg-sunken/70',
            )}
          >
            <Swatch color={z.color} /> {z.name}
          </button>
        ))}
      </div>

      {/* The zone */}
      <div className="overflow-hidden rounded-xl ring-1 ring-line">
        <ZoneMiniMap zone={zone.zone} name={zone.name} fixtures={zone.fixtures} plan={plan} maxPct={maxPct} color={zone.color} selectedId={fixture?.id ?? null} onSelect={onSelect} />
      </div>
      <div className="mt-1 flex items-center justify-between text-[10.5px] text-faint">
        <span className="flex items-center gap-1.5">
          Few <span className="h-1.5 w-14 rounded-full" style={{ background: `linear-gradient(to right, ${RAMPS.exposure.join(', ')})` }} aria-hidden /> Most walk past
        </span>
        <span>Click a fixture</span>
      </div>
      <div className="mt-2 grid grid-cols-3 gap-1.5">
        <Mini icon={<Eye size={14} aria-hidden />} value={cat ? pct(cat.passedPct) : '—'} label="walk past" title="Shoppers who walk past at least one fixture of this category (layout)" />
        <Mini icon={<Target size={14} aria-hidden />} value={cat ? pct(cat.stoppedPct) : '—'} label="stop" title="Shoppers who stop here at least once (mostly follows the demand you set)" />
        <Mini icon={<LayoutGrid size={14} aria-hidden />} value={String(zone.fixtures.length)} label={zone.fixtures.length === 1 ? 'fixture' : 'fixtures'} />
      </div>

      {/* Its fixtures, best seen first */}
      <ul className="mt-3 space-y-1">
        {sorted.map((x) => (
          <li key={x.id}>
            <button
              type="button"
              onClick={() => onSelect(x.id)}
              className={cx('grid w-full grid-cols-[minmax(0,1fr)_88px_36px] items-center gap-2 rounded-lg px-2 py-1 text-left text-[12px] hover:bg-sunken/50', x.id === fixture?.id && 'bg-sunken/80')}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                {(() => {
                  const t = TONE[diagnose(x, typical, attractivenessOn).tone];
                  return <t.Icon size={13} className="shrink-0" style={{ color: t.color }} aria-label={diagnose(x, typical, attractivenessOn).title} />;
                })()}
                <span className="truncate text-ink-2" title={x.name}>{x.name}</span>
              </span>
              <span className="h-1.5 overflow-hidden rounded-full bg-line" aria-hidden>
                <span className="block h-full rounded-full" style={{ width: `${Number.isFinite(x.passedPct) ? Math.min(100, (x.passedPct / maxPct) * 100) : 0}%`, background: Number.isFinite(x.passedPct) ? rampAt(RAMPS.exposure, x.passedPct / maxPct) : 'transparent' }} />
              </span>
              <span className="tnum text-right text-mute">{pct(x.passedPct)}</span>
            </button>
          </li>
        ))}
      </ul>

      {/* One fixture */}
      {fixture ? <FixtureDetail row={fixture} typical={typical} attractivenessOn={attractivenessOn} visitors={visitors} /> : <p className="mt-3 text-center text-[11.5px] text-faint">Click a fixture above to see its details.</p>}
    </Card>
  );
}

function FixtureDetail({ row, typical, attractivenessOn, visitors }: { row: FixtureRow; typical: Typical; attractivenessOn: boolean; visitors: number }) {
  const d = diagnose(row, typical, attractivenessOn);
  const tone = TONE[d.tone];
  const known = Number.isFinite(row.passedPct);
  const stopsPer100 = visitors > 0 ? (row.stops / visitors) * 100 : 0;
  return (
    <div className="mt-3 border-t border-line pt-3">
      <div className="mb-2 min-w-0 text-[13.5px] font-semibold text-ink">{row.name}</div>
      <div className="mb-3 flex items-start gap-2.5 rounded-xl px-3 py-2.5 text-white shadow-sm" style={{ background: tone.color }}>
        <tone.Icon size={22} className="mt-0.5 shrink-0" aria-hidden />
        <div className="min-w-0">
          <div className="text-[15px] font-semibold leading-tight">{d.title}</div>
          <div className="mt-0.5 text-[12px] leading-snug text-white/90">{d.detail}</div>
        </div>
      </div>
      <div className="mb-2.5 space-y-1">
        <People per100={known ? row.passedPct : 0} color="#3987e5" label={known ? <><b className="tnum text-ink">{Math.round(row.passedPct)}</b> in 100 walk past <span className="text-faint">(typical {Math.round(typical.passedPct)})</span></> : 'Walk past: re-run to record'} />
        <People per100={stopsPer100} color="#104281" label={<><b className="tnum text-ink">{n0(stopsPer100)}</b> stops per 100 shoppers</>} />
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        <Mini icon={<Hand size={14} aria-hidden />} value={n0(row.unplannedStops)} label="spontaneous stops" title={row.passes > 0 ? `${(row.stopsPerPass * 100).toFixed(1)} per 100 passes (typical ${(typical.stopsPerPass * 100).toFixed(1)}). Comes from the layout.` : undefined} />
        <Mini icon={<Target size={14} aria-hidden />} value={n0(row.plannedStops)} label="planned stops" title="Shoppers who came for this category. Follows the demand you set." />
        <Mini icon={<Timer size={14} aria-hidden />} value={`${Math.round(row.avgDwellSec)} s`} label="per stop" />
        <Mini icon={<Ban size={14} aria-hidden />} value={n0(row.skips)} label="turned away (full)" title={row.peak ? `Up to ${row.peak} people at once` : undefined} warn={row.skips >= 1} />
      </div>
      {d.action && (
        <div className="mt-2.5 flex gap-1.5 rounded-xl bg-sunken/70 p-2.5 text-[12px] leading-relaxed text-ink-2">
          <Lightbulb size={13} className="mt-0.5 shrink-0 text-accent" aria-hidden /><span><b>Try:</b> {d.action}</span>
        </div>
      )}
    </div>
  );
}
