import { AlertTriangle, Ban, CheckCircle2, CircleX, Eye, Hand, Info, LayoutGrid, Lightbulb, Maximize2, Minus, PersonStanding, Plus, Target, Timer } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Card, Swatch, cx } from '../components/ui';
import { fixtureZone, type Pt } from '../domain/geometry';
import { boxOf, zoneBox } from '../domain/snap';
import type { FloorPlan, Zone } from '../domain/types';
import { diagnose, filterLabel, type CategoryRow, type FixtureRow, type ShopperFilter, type Typical } from './insight';
import { FLOOR_RAMP, PICK, RAMPS, rampAt, type MapLayer } from './ShopperMap';

/** A heat image in plan metres (made by smoothHeat). */
export interface FloorHeat {
  url: string;
  width: number;
  depth: number;
}

/** The words at each end of the zone picture's colour key, per map layer. */
const LEGEND: Record<MapLayer, { low: string; high: string; ramp: readonly string[] }> = {
  exposure: { low: 'Few', high: 'Most walk past', ramp: RAMPS.exposure },
  footfall: { low: 'Few walk here', high: 'Busiest path', ramp: FLOOR_RAMP },
  dwell: { low: 'Nobody stops', high: 'Most browsing', ramp: FLOOR_RAMP },
  congestion: { low: 'Never crowded', high: 'Most crowded', ramp: FLOOR_RAMP },
};

/** Verdict colours: solid and strong, so a fixture's verdict reads at a glance. */
const TONE = {
  bad: { Icon: CircleX, color: '#c0392b' },
  warn: { Icon: AlertTriangle, color: '#d27d12' },
  ok: { Icon: CheckCircle2, color: '#2f8a57' },
  neutral: { Icon: Info, color: '#6b7380' },
};

const NO_ZONE = '__none__';

/** What one run covers, in words for a count: "in a 12 h day", "in 2 h", "in a week". Counts are the mean over repeats. */
export function periodWords(sec: number): string {
  const h = sec / 3600;
  const hh = Number.isInteger(h) ? `${h}` : h.toFixed(1);
  if (h >= 24 * 6) return 'in a week';
  if (h >= 6 && h <= 16) return `in a ${hh} h day`;
  return `in ${hh} h`;
}
const n0 = (v: number) => (v >= 10 ? Math.round(v).toLocaleString() : v.toFixed(1));
const pct = (v: number) => (Number.isFinite(v) ? `${Math.round(v)}%` : '—');
const pts = (p: Pt[]) => p.map((q) => `${q.x},${q.y}`).join(' ');

/** One zone from above, drawn like a designer's plan: soft floor with a 1 m grid, the zone lightly tinted and named,
 * fixtures as rounded blocks coloured by how many shoppers walk past, each with its %. Only this zone is drawn. */
function ZoneMiniMap({ zone, name, fixtures, plan, maxPct, color, selectedId, onSelect, heat }: {
  zone: Zone | null;
  name: string;
  fixtures: FixtureRow[];
  plan: FloorPlan;
  maxPct: number;
  color: string;
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** Walking / Stopping / Crowding: the same smooth heat image as the big map, laid on this zone's floor. */
  heat?: FloorHeat | null;
}) {
  const [hover, setHover] = useState<string | null>(null);
  // Zoom (1 = whole zone) and pan (metres), with buttons, the mouse wheel and dragging.
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const zoomBy = (f: number) => setZoom((z) => Math.min(8, Math.max(1, z * f)));
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      zoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);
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
  const vw = w / zoom;
  const vh = h / zoom;
  const vx = minX + w / 2 + pan.x - vw / 2;
  const vy = minY + h / 2 + pan.y - vh / 2;
  const metresPerPx = () => vw / Math.max(1, svgRef.current?.clientWidth ?? 1);
  return (
    <div className="relative">
    <svg
      ref={svgRef}
      viewBox={`${vx} ${vy} ${vw} ${vh}`}
      className={cx('block max-h-[220px] w-full touch-none', zoom > 1 && 'cursor-grab active:cursor-grabbing')}
      role="group"
      aria-label={`${name} from above`}
      onPointerDown={(e) => (drag.current = { x: e.clientX, y: e.clientY, moved: false })}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d || zoom <= 1) return;
        const dx = e.clientX - d.x;
        const dy = e.clientY - d.y;
        if (!d.moved && Math.hypot(dx, dy) < 4) return;
        d.moved = true;
        const k = metresPerPx();
        setPan((p) => ({ x: p.x - dx * k, y: p.y - dy * k }));
        d.x = e.clientX;
        d.y = e.clientY;
      }}
      onPointerUp={() => setTimeout(() => (drag.current = null), 0)}
      onClickCapture={(e) => {
        if (drag.current?.moved) e.stopPropagation(); // a drag is not a click on a fixture
      }}
    >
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
      {/* The heat only inside this zone, so the picture is about the zone, not the floor around it */}
      {heat && zone && (
        <clipPath id={`zoneclip-${uid}`}>
          {zone.polygon?.length ? <polygon points={pts(zone.polygon)} /> : <rect x={zone.x - zone.width / 2} y={zone.y - zone.depth / 2} width={zone.width} height={zone.depth} rx={r * 2} />}
        </clipPath>
      )}
      {heat && zone && <image href={heat.url} x={0} y={0} width={heat.width} height={heat.depth} preserveAspectRatio="none" clipPath={`url(#zoneclip-${uid})`} />}

      {zone &&
        (zone.polygon?.length ? (
          <polygon points={pts(zone.polygon)} fill={color} fillOpacity={heat ? 0 : 0.14} stroke={color} strokeOpacity={0.55} strokeWidth={span / 260} strokeLinejoin="round" />
        ) : (
          <rect x={zone.x - zone.width / 2} y={zone.y - zone.depth / 2} width={zone.width} height={zone.depth} rx={r * 2} fill={color} fillOpacity={heat ? 0 : 0.14} stroke={color} strokeOpacity={0.55} strokeWidth={span / 260} />
        ))}
      {zone && (
        <text x={zoneBox(zone).minX} y={zoneBox(zone).minY - font * 0.55} fontSize={font * 0.85} fontWeight={700} letterSpacing={font * 0.06} fill={color}>
          {name.toUpperCase()}
        </text>
      )}

      {/* Fixtures first, all of them; labels after, on top, so no fixture ever covers a label */}
      {shown.map(({ p, o }) => {
        const known = Number.isFinite(p.passedPct);
        const sel = p.id === selectedId;
        const hot = sel || hover === p.id;
        const fill = heat ? '#f3f3f1' : known ? rampAt(ramp, p.passedPct / maxPct) : '#d6d8dd';
        return (
          <g key={p.id} onClick={() => onSelect(p.id)} onPointerEnter={() => setHover(p.id)} onPointerLeave={() => setHover(null)} style={{ cursor: 'pointer' }}>
            <title>{`${p.name}: ${known ? `${Math.round(p.passedPct)}% of shoppers walk past` : 'not recorded'}`}</title>
            {sel && <rect {...block(o, span / 90 / zoom)} fill="none" stroke={PICK} strokeWidth={span / 140 / zoom} />}
            <rect {...block(o)} fill={fill} stroke={p.unreachable ? '#c0392b' : '#ffffff'} strokeWidth={(p.unreachable ? span / 150 : span / 300) / zoom} filter={hot ? `url(#shadow-${uid})` : undefined} opacity={selectedId && !sel && !hot ? 0.82 : 1} />
          </g>
        );
      })}
      <g style={{ pointerEvents: 'none' }}>
        {shown.map(({ p, o }) => {
          const known = Number.isFinite(p.passedPct);
          const sel = p.id === selectedId;
          const hot = sel || hover === p.id;
          if (heat || !known || !(shown.length <= 12 || hot)) return null;
          const label = `${Math.round(p.passedPct)}%`;
          // Labels keep the same size on screen whatever the zoom.
          const f = font / zoom;
          const dark = p.passedPct / maxPct > 0.5;
          const fits = Math.min(o.width, o.depth) > f * 1.25 && Math.max(o.width, o.depth) > f * 2.3;
          if (fits)
            return (
              <text key={p.id} x={o.x} y={o.y} fontSize={f} textAnchor="middle" dominantBaseline="central" fontWeight={650} fill={dark ? '#ffffff' : '#1d2129'}>
                {label}
              </text>
            );
          const b = boxOf(o);
          const pf = f * 0.82;
          const pw = pf * (label.length * 0.62 + 1);
          const ph = pf * 1.45;
          const py = b.minY - ph - f * 0.25;
          return (
            <g key={p.id}>
              <rect x={o.x - pw / 2} y={py} width={pw} height={ph} rx={ph / 2} fill={hot ? '#1d2129' : '#ffffff'} stroke="#1d2129" strokeOpacity={hot ? 0 : 0.15} strokeWidth={span / 400 / zoom} />
              <text x={o.x} y={py + ph / 2} fontSize={pf} textAnchor="middle" dominantBaseline="central" fontWeight={650} fill={hot ? '#ffffff' : '#1d2129'}>
                {label}
              </text>
            </g>
          );
        })}
      </g>
    </svg>
      <div className="absolute right-1.5 top-1.5 flex items-center gap-0.5 rounded-full bg-panel/90 p-0.5 shadow-sm">
        <button type="button" className="grid h-6 w-6 place-items-center rounded-full text-ink-2 hover:bg-sunken" onClick={() => zoomBy(1.4)} title="Zoom in" aria-label="Zoom in"><Plus size={13} /></button>
        <button type="button" className="grid h-6 w-6 place-items-center rounded-full text-ink-2 hover:bg-sunken disabled:opacity-40" onClick={() => (zoomBy(1 / 1.4), zoom / 1.4 <= 1 && setPan({ x: 0, y: 0 }))} disabled={zoom <= 1} title="Zoom out" aria-label="Zoom out"><Minus size={13} /></button>
        {zoom > 1 && <button type="button" className="grid h-6 w-6 place-items-center rounded-full text-ink-2 hover:bg-sunken" onClick={() => (setZoom(1), setPan({ x: 0, y: 0 }))} title="Show the whole zone" aria-label="Show the whole zone"><Maximize2 size={12} /></button>}
      </div>
    </div>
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
      <span className="text-[12.5px] text-ink-2">{label}</span>
    </div>
  );
}

function Mini({ icon, value, label, title, warn }: { icon: ReactNode; value: string; label: string; title?: string; warn?: boolean }) {
  return (
    <div className="flex items-center gap-2 rounded-xl bg-sunken/60 px-2.5 py-2" title={title}>
      <span className={cx('shrink-0', warn ? 'text-warn' : 'text-mute')}>{icon}</span>
      <div className="min-w-0 leading-tight">
        <div className="tnum text-[14px] font-semibold text-ink">{value}</div>
        <div className="text-[11px] leading-tight text-mute">{label}</div>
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
export function ZonePanel({ rows, plan, catRows, catName, catColor, typical, filter, attractivenessOn, selectedId, onSelect, maxPct, visitors, zoneRequest, onZone, heat, layer = 'exposure', durationSec, expected }: {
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
  /** Categories quieter or busier than their popularity predicts (same rule as Category reach and What to change). */
  expected?: Map<string, 'quieter' | 'busier'>;
  /** The big map's layer, so the zone picture shows the same thing. */
  layer?: MapLayer;
  heat?: FloorHeat | null;
  /** Length of one simulated run, so counts say what period they cover. */
  durationSec: number;
  /** A zone to open (e.g. from a category card), or `id: null` for the whole store; a new object each time, so asking
   *  twice works. Ignored if the zone has no fixtures here. */
  zoneRequest?: { id: string | null } | null;
  /** The zone shown, so the store map can light it up; `picked` when the user chose it here. Undefined for "Outside zones". */
  onZone?: (zone: Zone | undefined, picked: boolean) => void;
}) {
  const legend = LEGEND[layer];
  const period = periodWords(durationSec);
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
  // No zone: the whole store (the default), so the map opens on every zone's heat, not one picked for you.
  const [zoneId, setZoneId] = useState<string | undefined>(() => zoneOf(selectedId));
  // A fixture clicked on the big map opens its zone.
  useEffect(() => {
    const z = zoneOf(selectedId);
    if (z) setZoneId(z);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);
  // Picking a fixture (here or on the map) brings its details into view at the top of the panel.
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (selectedId) scroller.current?.scrollTo({ top: 0, behavior: 'smooth' });
  }, [selectedId]);

  // A zone asked for from outside (the store map, a category card or a note) opens here.
  useEffect(() => {
    if (zoneRequest?.id === null) setZoneId(undefined);
    else if (zoneRequest && zones.some((z) => z.id === zoneRequest.id)) setZoneId(zoneRequest.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoneRequest]);

  const zone = zones.find((z) => z.id === zoneId);
  // Tell the map which zone this panel is about.
  const shownZone = zone?.zone ?? undefined;
  useEffect(() => {
    onZone?.(shownZone, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownZone]);
  if (!zones.length) {
    return (
      <Card title="Zones">
        <p className="py-8 text-center text-[12.5px] text-mute">No fixtures to show.</p>
      </Card>
    );
  }
  const chips = (
    <div className="-mx-1 mb-3 flex flex-wrap gap-1.5">
      <button
        type="button"
        onClick={() => (setZoneId(undefined), onSelect(null), onZone?.(undefined, true))}
        aria-pressed={!zone}
        className={cx('inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12.5px] font-medium transition-colors', !zone ? 'bg-ink text-white' : 'bg-sunken text-ink-2 hover:bg-sunken/70')}
      >
        Whole store
      </button>
      {zones.map((z) => (
        <button
          key={z.id}
          type="button"
          onClick={() => (setZoneId(z.id), onSelect(null), onZone?.(z.zone ?? undefined, true))}
          aria-pressed={z.id === zone?.id}
          className={cx(
            'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12.5px] font-medium transition-colors',
            z.id === zone?.id ? 'bg-ink text-white' : 'bg-sunken text-ink-2 hover:bg-sunken/70',
          )}
        >
          <Swatch color={z.color} /> {z.name}
        </button>
      ))}
    </div>
  );
  // The whole store: every zone side by side, most walked-past first, each one a way in.
  if (!zone) {
    const seen = (z: ZoneEntry) => {
      const c = catRows.find((x) => x.id === z.categoryId);
      return c && Number.isFinite(c.passedPct) ? c.passedPct : NaN;
    };
    const ranked = [...zones].sort((a, b) => (Number.isFinite(seen(b)) ? seen(b) : -1) - (Number.isFinite(seen(a)) ? seen(a) : -1));
    const top = Math.max(1, ...ranked.map((z) => (Number.isFinite(seen(z)) ? seen(z) : 0)));
    return (
      <Card fill pad={false} title="Zones" subtitle={`The whole store · pick a zone for its fixtures · ${filterLabel(filter)}`}>
        <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto p-4">
          {chips}
          <div className="text-[10.5px] font-semibold uppercase tracking-wider text-faint">Shoppers who walk past each zone</div>
          <ul className="mt-2 space-y-1">
            {ranked.map((z) => {
              const v = seen(z);
              const e = expected && z.categoryId ? expected.get(z.categoryId) : undefined;
              return (
                <li key={z.id}>
                  <button
                    type="button"
                    onClick={() => (setZoneId(z.id), onSelect(null), onZone?.(z.zone ?? undefined, true))}
                    className="grid w-full grid-cols-[minmax(0,1fr)_88px_36px] items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12.5px] hover:bg-sunken/50"
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <Swatch color={z.color} />
                      <span className="truncate text-ink-2" title={z.name}>{z.name}</span>
                      {e && <span className={cx('shrink-0 rounded-full px-1.5 text-[10.5px] font-medium', e === 'quieter' ? 'bg-warn-soft text-warn' : 'bg-accent-soft text-accent-ink')}>{e}</span>}
                    </span>
                    <span className="h-1.5 overflow-hidden rounded-full bg-line" aria-hidden>
                      <span className="block h-full rounded-full" style={{ width: `${Number.isFinite(v) ? Math.min(100, (v / top) * 100) : 0}%`, background: Number.isFinite(v) ? rampAt(RAMPS.exposure, v / top) : 'transparent' }} />
                    </span>
                    <span className="tnum text-right text-mute">{pct(v)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="mt-3 text-center text-[11.5px] text-faint">Click a zone here or on the map to see its fixtures.</p>
        </div>
      </Card>
    );
  }
  const cat = catRows.find((c) => c.id === zone.categoryId);
  const fixture = zone.fixtures.find((x) => x.id === selectedId) ?? null;
  const sorted = [...zone.fixtures].sort((a, b) => (Number.isFinite(b.passedPct) ? b.passedPct : -1) - (Number.isFinite(a.passedPct) ? a.passedPct : -1));

  return (
    <Card fill pad={false} title="Zones" subtitle={`Pick a zone, then a fixture · lit up on the store map · ${filterLabel(filter)}`}>
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto p-4">
      {/* Zone picker */}
      {chips}

      {/* The zone */}
      <div className="overflow-hidden rounded-xl ring-1 ring-line">
        <ZoneMiniMap key={zone.id} zone={zone.zone} name={zone.name} fixtures={zone.fixtures} plan={plan} maxPct={maxPct} color={zone.color} selectedId={fixture?.id ?? null} onSelect={onSelect} heat={heat} />
      </div>
      <div className="mt-1 flex items-center justify-between text-[10.5px] text-faint">
        <span className="flex items-center gap-1.5">
          {legend.low} <span className="h-1.5 w-14 rounded-full" style={{ background: `linear-gradient(to right, ${legend.ramp.join(', ')})` }} aria-hidden /> {legend.high}
        </span>
        <span>Click a fixture</span>
      </div>
      <div className="mt-2 grid grid-cols-3 gap-1.5">
        <Mini icon={<Eye size={14} aria-hidden />} value={cat ? pct(cat.passedPct) : '—'} label="walk past" title="Shoppers who walk past at least one fixture of this category (layout)" />
        <Mini icon={<Target size={14} aria-hidden />} value={cat ? pct(cat.stoppedPct) : '—'} label="stop" title="Shoppers who stop here at least once (mostly follows the demand you set)" />
        <Mini icon={<LayoutGrid size={14} aria-hidden />} value={String(zone.fixtures.length)} label={zone.fixtures.length === 1 ? 'fixture' : 'fixtures'} />
      </div>
      {expected && zone.categoryId && (() => {
        const e = expected.get(zone.categoryId);
        return (
          <div className={cx('mt-1.5 rounded-lg px-2.5 py-1.5 text-[11.5px] font-medium', e === 'quieter' ? 'bg-warn-soft text-warn' : e === 'busier' ? 'bg-accent-soft text-accent-ink' : 'bg-sunken text-mute')}>
            {e === 'quieter' ? 'Quieter than expected' : e === 'busier' ? 'Busier than expected' : 'As expected'} <span className="font-normal opacity-80">· stops compared with how popular it is</span>
          </div>
        );
      })()}

      {/* The picked fixture, right under the zone so it is seen without scrolling */}
      {fixture ? (
        <FixtureDetail row={fixture} typical={typical} attractivenessOn={attractivenessOn} visitors={visitors} onClose={() => onSelect(null)} period={period} />
      ) : (
        <p className="mt-3 text-center text-[11.5px] text-faint">Click a fixture in the picture or the list to see its details.</p>
      )}

      {/* Its fixtures, best seen first */}
      <div className="mt-4 text-[10.5px] font-semibold uppercase tracking-wider text-faint">All fixtures in this zone</div>
      <ul className="mt-3 space-y-1">
        {sorted.map((x) => (
          <li key={x.id}>
            <button
              type="button"
              onClick={() => onSelect(x.id)}
              className={cx('grid w-full grid-cols-[minmax(0,1fr)_88px_36px] items-center gap-2 rounded-lg px-2 py-1 text-left text-[12.5px] hover:bg-sunken/50', x.id === fixture?.id && 'bg-sunken/80')}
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

      </div>
    </Card>
  );
}

function FixtureDetail({ row, typical, attractivenessOn, visitors, onClose, period }: { row: FixtureRow; typical: Typical; attractivenessOn: boolean; visitors: number; onClose: () => void; period: string }) {
  const d = diagnose(row, typical, attractivenessOn);
  const tone = TONE[d.tone];
  const known = Number.isFinite(row.passedPct);
  const stopsPer100 = visitors > 0 ? (row.stops / visitors) * 100 : 0;
  return (
    <div className="mt-3 border-t border-line pt-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="min-w-0 truncate text-[13px] font-semibold text-ink">{row.name}</div>
        <button type="button" onClick={onClose} className="shrink-0 rounded-full px-2 py-0.5 text-[11.5px] text-mute hover:bg-sunken hover:text-ink-2" aria-label="Close fixture details">Close ✕</button>
      </div>
      <div className="mb-3 flex items-start gap-2.5 rounded-xl px-3 py-2.5 text-white shadow-sm" style={{ background: tone.color }}>
        <tone.Icon size={22} className="mt-0.5 shrink-0" aria-hidden />
        <div className="min-w-0">
          <div className="text-[14px] font-semibold leading-tight">{d.title}</div>
          <div className="mt-0.5 text-[12.5px] leading-snug text-white/90">{d.detail}</div>
        </div>
      </div>
      <div className="mb-2.5 space-y-1">
        <People per100={known ? row.passedPct : 0} color="#3987e5" label={known ? <><b className="tnum text-ink">{Math.round(row.passedPct)}</b> in 100 walk past <span className="text-faint">(typical {Math.round(typical.passedPct)})</span></> : 'Walk past: re-run to record'} />
        <People per100={stopsPer100} color="#104281" label={<><b className="tnum text-ink">{n0(stopsPer100)}</b> stops per 100 shoppers</>} />
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        <Mini icon={<Hand size={14} aria-hidden />} value={n0(row.unplannedStops)} label={`spontaneous stops ${period}`} title={row.passes > 0 ? `${(row.stopsPerPass * 100).toFixed(1)} per 100 passes (typical ${(typical.stopsPerPass * 100).toFixed(1)}). Comes from the layout.` : undefined} />
        <Mini icon={<Target size={14} aria-hidden />} value={n0(row.plannedStops)} label={`planned stops ${period}`} title={`Shoppers who came for this category, ${period}. Follows the demand you set.`} />
        <Mini icon={<Timer size={14} aria-hidden />} value={`${Math.round(row.avgDwellSec)} s`} label="per stop" />
        <Mini icon={<Ban size={14} aria-hidden />} value={n0(row.skips)} label={`turned away ${period}`} title={`Shoppers who skipped it because it was full, ${period}${row.peak ? `; up to ${row.peak} people at once` : ''}`} warn={row.skips >= 1} />
      </div>
      {d.action && (
        <div className="mt-2.5 flex gap-1.5 rounded-xl bg-sunken/70 p-2.5 text-[12.5px] leading-relaxed text-ink-2">
          <Lightbulb size={13} className="mt-0.5 shrink-0 text-accent" aria-hidden /><span><b>Try:</b> {d.action}</span>
        </div>
      )}
    </div>
  );
}
