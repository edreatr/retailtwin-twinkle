import { memo, useMemo, type ReactNode } from 'react';
import type { Category, FloorPlan, FloorPlanObject } from '../domain/types';
import { innerPoint } from '../domain/zoneLabel';
import { boxOf, zoneBox } from '../domain/snap';
import { fixtureZone, pointInZone } from '../domain/geometry';
import { tintToward } from '../domain/gondola';
import { openingLabel, placeLabels } from '../domain/labelLayout';
import { FIXTURE_TINT, PLAN_INK as INK, PLAN_LINE as LINE, PLAN_PAPER as PAPER, PLAN_THIN as THIN, PLAN_TONE as TONE, inwardSide, pillarGridLines, zoneArea } from '../domain/planStyle';

const MONO = 'ui-monospace, SFMono-Regular, Menlo, monospace';
const SANS = 'Inter, ui-sans-serif, system-ui, sans-serif';
/** Margin around the plan in metres for the stand-alone drawing (room for grid bubbles and dimensions). */
const M = 1.6;
/** Strokes keep their width on screen at any zoom (widths and dashes below are screen px). */
const NS = 'non-scaling-stroke';

const OPENINGS = new Set(['door', 'entrance', 'exit', 'window']);
const FIXTURES = new Set(['shelf', 'gondola', 'fixture', 'table', 'counter', 'checkout']);
type Zone = FloorPlan['zones'][number];
const place = (o: FloorPlanObject) => `translate(${o.x} ${o.y}) rotate(${o.rotation})`;

/** What to draw and how big the annotations are. `u` is metres per annotation pixel: text, bubbles and offsets are sized
 *  in "pixels" times `u`, so the Design canvas (u = 1 / screen px per metre) keeps them a constant size on screen. */
export interface PlanDrawingOptions {
  u: number;
  showZones?: boolean;
  showArchitecture?: boolean;
  showFixtures?: boolean;
  showDimensions?: boolean;
  showUnderlay?: boolean;
  /** The upload at its own opacity and colour (Design) rather than a faint grey trace (landing, review). */
  underlayTrue?: boolean;
  /** Fixtures take a light tint of their zone's colour. */
  tintFixtures?: boolean;
  /** Metric grid on the floor (Design's Grid setting). */
  grid?: { minor: number; major: number } | null;
  /** Fixtures outside every zone: drawn faded with a dashed edge. */
  idleIds?: ReadonlySet<string>;
  /** Items being dragged or resized on the Design canvas: drawn there by the editor instead. */
  hiddenIds?: ReadonlySet<string>;
  /** Names of freestanding fixtures (when zoomed in on Design). */
  showNames?: boolean;
  /** Walkpath corridors (preferred, restricted, blocked), as the simulation uses them. */
  showPaths?: boolean;
  /** Zones as outlines only (no wash), drawn over the `beneath` layer, e.g. so a heatmap shows through; tags still show. */
  zoneLines?: boolean;
  /** Small previews (thumbnails): the plan only, without dimensions, grid bubbles, room tags or entrance names. */
  minimal?: boolean;
}

const PATH_INK: Record<'preferred' | 'restricted' | 'blocked', string> = { preferred: '#1f8a5b', restricted: '#d17a00', blocked: '#c0392b' };

type OpeningTag = { label: string; lw: number; ay: number; start: number; box: { x: number; y: number; w: number; h: number } };
const NAMED = new Set(['door', 'entrance', 'exit']);
/**
 * Where each opening's name goes, all laid out together: `ay` along the opening's local y and `start` the text's left
 * edge from the flow arrow, drawn upright whatever the wall's angle; `box` is the tag (arrow included) in plan metres.
 * An entrance's name tries beside its arrow inside the store (right, then left, then a row further in), then outside the wall, and takes the
 * spot that covers the least fixture and no other name. A door's name is centred inside.
 */
function openingTags(fp: FloorPlan, u: number): Map<string, OpeningTag> {
  const fs = 11 * u;
  const fixtures = fp.objects.filter((q) => q.visible && FIXTURES.has(q.kind)).map(boxOf);
  // the overall dimension lines below and to the right of the plan are kept clear too
  const off = 26 * u;
  fixtures.push({ minX: -1, maxX: fp.widthM + 1, minY: fp.depthM + off - fs, maxY: fp.depthM + off + fs * 1.6 });
  fixtures.push({ minX: fp.widthM + off - fs, maxX: fp.widthM + off + fs * 1.6, minY: -1, maxY: fp.depthM + 1 });
  const placed: OpeningTag['box'][] = [];
  const area = (b: OpeningTag['box'], k: { minX: number; maxX: number; minY: number; maxY: number }) => Math.max(0, Math.min(b.x + b.w, k.maxX) - Math.max(b.x, k.minX)) * Math.max(0, Math.min(b.y + b.h, k.maxY) - Math.max(b.y, k.minY));
  const out = new Map<string, OpeningTag>();
  for (const o of fp.objects.filter((q) => q.visible && NAMED.has(q.kind))) {
    const label = openingLabel(o);
    const lw = label.length * fs * 0.85 * 0.74;
    const inner = inwardSide(o, fp) * (Math.max(o.depth, 0.2) / 2 + 16 * u);
    const t = (o.rotation * Math.PI) / 180;
    const make = (ay: number, start: number): OpeningTag => {
      const cx = o.x - Math.sin(t) * ay, cy = o.y + Math.cos(t) * ay;
      const x0 = o.kind === 'door' ? start : Math.min(start, -8 * u), x1 = o.kind === 'door' ? start + lw : Math.max(start + lw, 8 * u);
      return { label, lw, ay, start, box: { x: cx + x0 - 3 * u, y: cy - fs * 0.62, w: x1 - x0 + 6 * u, h: fs * 1.24 } };
    };
    const options = o.kind === 'door'
      ? [make(inner, -lw / 2)]
      : [make(inner, 10 * u), make(inner, -10 * u - lw), make(inner + Math.sign(inner) * fs * 1.5, 10 * u), make(inner + Math.sign(inner) * fs * 1.5, -10 * u - lw), make(-inner, 10 * u), make(-inner, -10 * u - lw)];
    const score = (c: OpeningTag, k: number) => fixtures.reduce((a, f) => a + area(c.box, f), 0) + 50 * placed.reduce((a, b) => a + area(c.box, { minX: b.x, maxX: b.x + b.w, minY: b.y, maxY: b.y + b.h }), 0) + k * 1e-4;
    const best = options.map((c, k) => ({ c, s: score(c, k) })).sort((a, b) => a.s - b.s)[0].c;
    placed.push(best.box);
    out.set(o.id, best);
  }
  return out;
}

function Opening({ o, fp, u, name, labelled = true }: { o: FloorPlanObject; fp: FloorPlan; u: number; name?: OpeningTag; labelled?: boolean }) {
  const w = o.width, d = Math.max(o.depth, 0.2);
  const side = inwardSide(o, fp);
  const fs = 11 * u;
  // Cut the wall: paper over the opening, then the jambs.
  const cut = <rect x={-w / 2} y={-d / 2 - 0.06} width={w} height={d + 0.12} fill={PAPER} />;
  const jambs = <g stroke={INK} strokeWidth={1.4}><line x1={-w / 2} y1={-d / 2} x2={-w / 2} y2={d / 2} vectorEffect={NS} /><line x1={w / 2} y1={-d / 2} x2={w / 2} y2={d / 2} vectorEffect={NS} /></g>;
  if (o.kind === 'window') {
    return (
      <g transform={place(o)}>
        {cut}{jambs}
        <g stroke={LINE} fill="none">
          <line x1={-w / 2} y1={-d / 2} x2={w / 2} y2={-d / 2} strokeWidth={0.8} vectorEffect={NS} />
          <line x1={-w / 2} y1={d / 2} x2={w / 2} y2={d / 2} strokeWidth={0.8} vectorEffect={NS} />
          <line x1={-w / 2} y1={0} x2={w / 2} y2={0} strokeWidth={1.4} vectorEffect={NS} />
        </g>
      </g>
    );
  }
  // The name (laid out with the others by openingTags), upright whatever the wall's angle.
  const { label, lw, ay, start } = name ?? { label: openingLabel(o), lw: 0, ay: side * (d / 2 + 16 * u), start: 10 * u };
  const tag = (x: number, anchor: 'start' | 'middle') => labelled && (
    <g transform={`rotate(${-o.rotation} 0 ${ay})`}>
      <rect x={(anchor === 'middle' ? x - lw / 2 : x) - 3 * u} y={ay - fs * 0.62} width={lw + 6 * u} height={fs * 1.24} fill={PAPER} opacity={0.92} />
      <text x={x} y={ay + fs * 0.33} fontSize={fs * 0.85} fontFamily={SANS} fontWeight={600} letterSpacing={fs * 0.1} textAnchor={anchor} fill={o.kind === 'door' ? LINE : INK}>{label}</text>
    </g>
  );
  if (o.kind === 'door') {
    // One leaf, hinged at the left jamb, drawn open at 90° with its swing arc.
    const y0 = (side * d) / 2;
    return (
      <g transform={place(o)}>
        {cut}{jambs}
        <line x1={-w / 2} y1={y0} x2={-w / 2} y2={y0 + side * w} stroke={LINE} strokeWidth={1.2} vectorEffect={NS} />
        <path d={`M ${-w / 2} ${y0 + side * w} A ${w} ${w} 0 0 ${side > 0 ? 0 : 1} ${w / 2} ${y0}`} fill="none" stroke={THIN} strokeWidth={0.8} strokeDasharray="4 3" vectorEffect={NS} />
        {tag(0, 'middle')}
      </g>
    );
  }
  // Entrance / exit: a clear opening with a threshold, and a flow arrow in front of its name (in for an entrance, out for an exit).
  const into = o.kind === 'entrance' ? side : -side;
  const tip = ay + into * 7 * u, tail = ay - into * 7 * u, head = 4.5 * u;
  return (
    <g transform={place(o)}>
      {cut}{jambs}
      <line x1={-w / 2} y1={0} x2={w / 2} y2={0} stroke={THIN} strokeWidth={0.8} strokeDasharray="5 4" vectorEffect={NS} />
      {tag(start, 'start')}
      {labelled && <line x1={0} y1={tail} x2={0} y2={tip - into * head} stroke={INK} strokeWidth={1.4} vectorEffect={NS} />}
      {labelled && <path d={`M ${-head} ${tip - into * head * 1.4} L 0 ${tip} L ${head} ${tip - into * head * 1.4} Z`} fill={INK} />}
    </g>
  );
}

function Fixture({ o, fill, idle }: { o: FloorPlanObject; fill: string; idle: boolean }) {
  const w = o.width, d = o.depth;
  const long = w >= d;
  // Gondolas keep their oval (pill) symbol; everything else is its footprint.
  const r = o.kind === 'gondola' ? Math.min(w, d) / 2 : 0;
  const body = <rect x={-w / 2} y={-d / 2} width={w} height={d} rx={r} ry={r} fill={fill} stroke={LINE} strokeWidth={1} strokeDasharray={idle ? '5 3' : undefined} vectorEffect={NS} />;
  const detail = (() => {
    switch (o.kind) {
      case 'gondola': // double-sided: a spine between the centres of the rounded ends
        return long ? <line x1={-w / 2 + r} y1={0} x2={w / 2 - r} y2={0} vectorEffect={NS} /> : <line x1={0} y1={-d / 2 + r} x2={0} y2={d / 2 - r} vectorEffect={NS} />;
      case 'shelf': // wall shelf: the shelf front, a third of the way out
        return long ? <line x1={-w / 2} y1={-d / 2 + d * 0.38} x2={w / 2} y2={-d / 2 + d * 0.38} vectorEffect={NS} /> : <line x1={-w / 2 + w * 0.38} y1={-d / 2} x2={-w / 2 + w * 0.38} y2={d / 2} vectorEffect={NS} />;
      case 'counter':
        return <rect x={-w / 2 + 0.07} y={-d / 2 + 0.07} width={Math.max(w - 0.14, 0)} height={Math.max(d - 0.14, 0)} fill="none" vectorEffect={NS} />;
      case 'checkout':
        return <rect x={w / 2 - Math.min(w, d) * 0.55} y={-Math.min(w, d) * 0.25} width={Math.min(w, d) * 0.4} height={Math.min(w, d) * 0.5} fill="none" vectorEffect={NS} />;
      case 'table':
        return null;
      default: // freestanding display: a box crossed corner to corner
        return <g><line x1={-w / 2} y1={-d / 2} x2={w / 2} y2={d / 2} vectorEffect={NS} /><line x1={-w / 2} y1={d / 2} x2={w / 2} y2={-d / 2} vectorEffect={NS} /></g>;
    }
  })();
  return <g transform={place(o)} opacity={idle ? 0.45 : 1}>{body}{detail && <g stroke={LINE} strokeWidth={0.75} fill="none">{detail}</g>}</g>;
}

/**
 * The store drawn as an architectural plan, in plan metres (inside an <svg> or a transformed <g>): poché walls, cut
 * openings with door swings and glazing, outlined fixtures tinted by zone, room tags with areas, a structural grid
 * through the pillars and overall dimensions. Shared by the landing page and the Design canvas, so both look the same.
 */
export const PlanDrawing = memo(function PlanDrawing({ fp, cats = [], opts, children, beneath }: { fp: FloorPlan; cats?: Category[]; opts: PlanDrawingOptions; children?: ReactNode; /** Above the floor and zone washes, under fixtures and walls (e.g. a heatmap), in plan metres. */ beneath?: ReactNode }) {
  const { u, showZones = true, showArchitecture = true, showDimensions: dims = true, showFixtures = true, showUnderlay = true, underlayTrue = false, tintFixtures = true, grid = null, idleIds, hiddenIds, showNames = false, showPaths = false, zoneLines = false, minimal = false } = opts;
  const showDimensions = dims && !minimal;
  const tagsShown = (showZones || zoneLines) && !minimal;
  const catColour = useMemo(() => new Map(cats.map((c) => [c.id, c.color])), [cats]);
  const zoneColour = (z: Zone) => (z.categoryId && catColour.get(z.categoryId)) || z.color || THIN;
  const fixtureFill = (o: FloorPlanObject) => {
    const z = tintFixtures ? fixtureZone(o, fp.zones) : null;
    const c = z && ((z.categoryId && catColour.get(z.categoryId)) || z.color);
    return c ? tintToward(c, '#ffffff', FIXTURE_TINT) : TONE;
  };
  const W = fp.widthM, D = fp.depthM;
  const fs = 11 * u;
  const objects = fp.objects.filter((o) => o.visible && !hiddenIds?.has(o.id));
  const walls = showArchitecture ? objects.filter((o) => o.kind === 'wall') : [];
  const pillars = showArchitecture ? objects.filter((o) => o.kind === 'pillar') : [];
  const openings = showArchitecture ? objects.filter((o) => OPENINGS.has(o.kind)) : [];
  const fixtures = showFixtures ? objects.filter((o) => FIXTURES.has(o.kind)) : [];
  const allPillars = fp.objects.filter((o) => o.visible && o.kind === 'pillar');
  const gx = showArchitecture && !minimal ? pillarGridLines(allPillars.map((p) => p.x)) : [];
  const gy = showArchitecture && !minimal ? pillarGridLines(allPillars.map((p) => p.y)) : [];
  const r = 9.5 * u, bubble = -40 * u, off = 26 * u, tick = 5 * u;
  const zones = showZones ? fp.zones.filter((z) => !hiddenIds?.has(z.id)) : [];

  const names = useMemo(() => openingTags(fp, u), [fp, u]);
  // Room tags: the middle of the zone when nothing is under it, else the spot covering the least fixture (30 cm search),
  // nearest the middle; tags never sit on one another. Recomputed only when the plan or the tag size changes.
  const tags = useMemo(() => {
    if (!tagsShown) return [];
    const nameBoxes = showArchitecture ? [...names.values()].map((n) => n.box) : [];
    const blockers = [
      ...fp.objects.filter((o) => o.visible && (FIXTURES.has(o.kind) || o.kind === 'pillar')).map(boxOf),
      // entrance and door names count double: a room tag must never cover one
      ...nameBoxes.flatMap((b) => { const k = { minX: b.x, maxX: b.x + b.w, minY: b.y, maxY: b.y + b.h }; return [k, k]; }),
    ];
    const items = fp.zones.map((z) => {
      const name = (z.name.trim() || 'Zone').toUpperCase();
      const area = `${zoneArea(z).toFixed(1)} m²`;
      const tw = Math.max(name.length * fs * 0.9 * 0.72, area.length * fs * 0.8 * 0.62) + 10 * u;
      const th = fs * 2.55;
      const b = zoneBox(z);
      const mid = innerPoint(z);
      const centre = { x: mid.x - tw / 2, y: mid.y - th / 2 };
      const cover = (x: number, y: number) => blockers.reduce((a, k) => a + Math.max(0, Math.min(x + tw, k.maxX) - Math.max(x, k.minX)) * Math.max(0, Math.min(y + th, k.maxY) - Math.max(y, k.minY)), 0);
      const spots: { x: number; y: number; c: number; d: number }[] = [];
      const add = (x: number, y: number) => { if (pointInZone({ x: x + tw / 2, y: y + th / 2 }, z)) spots.push({ x, y, c: cover(x, y), d: Math.hypot(x - centre.x, y - centre.y) }); };
      add(centre.x, centre.y);
      for (let y = b.minY + 0.1; y + th <= b.maxY - 0.05; y += 0.3) for (let x = b.minX + 0.1; x + tw <= b.maxX - 0.05; x += 0.3) add(x, y);
      spots.sort((a, k) => (Math.abs(a.c - k.c) > 1e-6 ? a.c - k.c : a.d - k.d));
      return { z, name, area, w: tw, h: th, mustShow: true, cands: spots.length ? spots.slice(0, 10) : [centre] };
    });
    // Entrance names are placed first (fixed), so the room tags are laid out around them.
    const fixed = nameBoxes.map((b) => ({ w: b.w, h: b.h, cands: [{ x: b.x, y: b.y }], mustShow: true }));
    const at = placeLabels([...fixed, ...items], 3 * u).slice(fixed.length);
    return items.map((it, i) => ({ ...it, at: at[i]! }));
  }, [fp, names, tagsShown, showArchitecture, fs, u]);

  return (
    <g>
      <rect x={0} y={0} width={W} height={D} fill={PAPER} />
      {showUnderlay && fp.underlay && (
        <image href={fp.underlay.dataUrl} x={fp.underlay.offsetX} y={fp.underlay.offsetY} width={fp.underlay.widthM} height={(fp.underlay.widthM * fp.underlay.pxHeight) / fp.underlay.pxWidth}
          opacity={underlayTrue ? fp.underlay.opacity : Math.min(fp.underlay.opacity, 0.45)} style={underlayTrue ? undefined : { filter: 'grayscale(1)' }} preserveAspectRatio="none" />
      )}

      {/* metric grid on the floor (Design's Grid setting) */}
      {grid && (() => {
        const minor: string[] = [], major: string[] = [];
        const every = Math.round(grid.major / grid.minor);
        for (let i = 1; i * grid.minor < W - 1e-9; i++) (i % every === 0 ? major : minor).push(`M${i * grid.minor} 0V${D}`);
        for (let i = 1; i * grid.minor < D - 1e-9; i++) (i % every === 0 ? major : minor).push(`M0 ${i * grid.minor}H${W}`);
        return (
          <g fill="none">
            <path d={minor.join('')} stroke="#f0f0ed" strokeWidth={1} vectorEffect={NS} />
            <path d={major.join('')} stroke="#e4e4e0" strokeWidth={1} vectorEffect={NS} />
          </g>
        );
      })()}

      {/* structural grid through the pillars, numbered across and lettered down */}
      {gx.length > 1 && gx.map((x, i) => (
        <g key={`gx${x}`}>
          <line x1={x} y1={bubble + r} x2={x} y2={D + 12 * u} stroke={THIN} strokeWidth={0.8} strokeDasharray="12 3 2 3" vectorEffect={NS} />
          <circle cx={x} cy={bubble} r={r} fill={PAPER} stroke={LINE} strokeWidth={1} vectorEffect={NS} />
          <text x={x} y={bubble + fs * 0.36} fontSize={fs} fontFamily={SANS} fontWeight={600} textAnchor="middle" fill={INK}>{i + 1}</text>
        </g>
      ))}
      {gy.length > 1 && gy.map((y, i) => (
        <g key={`gy${y}`}>
          <line x1={bubble + r} y1={y} x2={W + 12 * u} y2={y} stroke={THIN} strokeWidth={0.8} strokeDasharray="12 3 2 3" vectorEffect={NS} />
          <circle cx={bubble} cy={y} r={r} fill={PAPER} stroke={LINE} strokeWidth={1} vectorEffect={NS} />
          <text x={bubble} y={y + fs * 0.36} fontSize={fs} fontFamily={SANS} fontWeight={600} textAnchor="middle" fill={INK}>{String.fromCharCode(65 + (i % 26))}</text>
        </g>
      ))}

      {zones.map((z) => {
        const c = zoneColour(z);
        const style = { fill: c, fillOpacity: 0.12, stroke: c, strokeWidth: 1.2, strokeDasharray: '5 3', vectorEffect: NS } as const;
        return z.polygon
          ? <polygon key={z.id} points={z.polygon.map((q) => `${q.x},${q.y}`).join(' ')} {...style} />
          : <rect key={z.id} x={z.x - z.width / 2} y={z.y - z.depth / 2} width={z.width} height={z.depth} {...style} />;
      })}

      {beneath}
      {zoneLines && !showZones && fp.zones.map((z) => {
        const c = zoneColour(z);
        const shape = (style: Record<string, unknown>) => z.polygon
          ? <polygon points={z.polygon.map((q) => `${q.x},${q.y}`).join(' ')} fill="none" vectorEffect={NS} {...style} />
          : <rect x={z.x - z.width / 2} y={z.y - z.depth / 2} width={z.width} height={z.depth} fill="none" vectorEffect={NS} {...style} />;
        return <g key={`zl${z.id}`} pointerEvents="none">{shape({ stroke: '#ffffff', strokeOpacity: 0.85, strokeWidth: 3 })}{shape({ stroke: c, strokeWidth: 1.4, strokeDasharray: '5 3' })}</g>;
      })}

      {showPaths && fp.walkpaths.map((w) => (
        <polyline key={w.id} points={w.nodes.map((n) => `${n.x},${n.y}`).join(' ')} fill="none" stroke={PATH_INK[w.mode]} strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round"
          strokeDasharray={w.mode === 'preferred' ? '8 5' : w.mode === 'restricted' ? '3 4' : undefined} opacity={0.85} vectorEffect={NS} />
      ))}

      {fixtures.map((o) => <Fixture key={o.id} o={o} fill={fixtureFill(o)} idle={!!idleIds?.has(o.id)} />)}
      {walls.map((o) => <rect key={o.id} x={-o.width / 2} y={-o.depth / 2} width={o.width} height={o.depth} transform={place(o)} fill={INK} />)}
      {pillars.map((o) => <rect key={o.id} x={-o.width / 2} y={-o.depth / 2} width={o.width} height={o.depth} transform={place(o)} fill={INK} />)}
      {openings.map((o) => <Opening key={o.id} o={o} fp={fp} u={u} name={names.get(o.id)} labelled={!minimal} />)}

      {/* fixture names: the till's, and freestanding fixtures' when zoomed in */}
      {!minimal && fixtures.filter((o) => o.kind === 'checkout' || (showNames && o.kind === 'fixture' && o.name)).map((o) => (
        <text key={`n${o.id}`} x={o.x} y={o.y + fs * 0.3} fontSize={fs * (o.kind === 'checkout' ? 0.78 : 0.85)} fontFamily={SANS} fontWeight={o.kind === 'checkout' ? 700 : 500} letterSpacing={o.kind === 'checkout' ? fs * 0.06 : 0} textAnchor="middle" fill={LINE}>
          {o.kind === 'checkout' ? 'CHECKOUT' : o.name}
        </text>
      ))}

      {/* overall dimensions, below and to the right */}
      {showDimensions && (
        <>
          <g stroke={LINE} strokeWidth={1} fill="none">
            <line x1={0} y1={D + 8 * u} x2={0} y2={D + off + 6 * u} vectorEffect={NS} /><line x1={W} y1={D + 8 * u} x2={W} y2={D + off + 6 * u} vectorEffect={NS} />
            <line x1={-6 * u} y1={D + off} x2={W + 6 * u} y2={D + off} vectorEffect={NS} />
            <line x1={W + 8 * u} y1={0} x2={W + off + 6 * u} y2={0} vectorEffect={NS} /><line x1={W + 8 * u} y1={D} x2={W + off + 6 * u} y2={D} vectorEffect={NS} />
            <line x1={W + off} y1={-6 * u} x2={W + off} y2={D + 6 * u} vectorEffect={NS} />
          </g>
          <g stroke={INK} strokeWidth={1.6} fill="none">
            <line x1={-tick} y1={D + off + tick} x2={tick} y2={D + off - tick} vectorEffect={NS} /><line x1={W - tick} y1={D + off + tick} x2={W + tick} y2={D + off - tick} vectorEffect={NS} />
            <line x1={W + off - tick} y1={tick} x2={W + off + tick} y2={-tick} vectorEffect={NS} /><line x1={W + off - tick} y1={D + tick} x2={W + off + tick} y2={D - tick} vectorEffect={NS} />
          </g>
          <g fontSize={fs * 1.02} fontFamily={MONO} fill={LINE} textAnchor="middle">
            <text x={W / 2} y={D + off + fs * 1.3}>{W.toFixed(2)}</text>
            <text transform={`translate(${W + off + fs * 1.3} ${D / 2}) rotate(90)`}>{D.toFixed(2)}</text>
          </g>
        </>
      )}

      {/* extra layers (shoppers walking, hover areas): above the plan, under the room tags so names stay readable */}
      {children}

      {/* room tags: name, a rule in the zone's colour, and the area, on a paper ground */}
      {tags.filter((t) => !hiddenIds?.has(t.z.id)).map(({ z, name, area, w, h, at }) => {
        const cx = at.x + w / 2;
        return (
          <g key={`tag${z.id}`} pointerEvents="none">
            <rect x={at.x} y={at.y} width={w} height={h} fill={PAPER} opacity={0.92} />
            <text x={cx} y={at.y + fs * 1.05} fontSize={fs * 0.9} fontFamily={SANS} fontWeight={650} letterSpacing={fs * 0.07} textAnchor="middle" fill={tintToward(zoneColour(z), INK, 0.35)}>{name}</text>
            <line x1={at.x + 5 * u} y1={at.y + fs * 1.38} x2={at.x + w - 5 * u} y2={at.y + fs * 1.38} stroke={zoneColour(z)} strokeWidth={1.2} vectorEffect={NS} />
            <text x={cx} y={at.y + fs * 2.25} fontSize={fs * 0.8} fontFamily={MONO} textAnchor="middle" fill={LINE}>{area}</text>
          </g>
        );
      })}
    </g>
  );
});

/** Stand-alone drawing (landing page, import review): the plan in its own <svg>, fitted to the element, with zoom. */
export function ArchPlan({ fp, cats = [], showZones = true, showPaths = false, zoneLines = false, minimal = false, beneath, view, className, children }: {
  fp: FloorPlan;
  /** Zones as outlines only over `beneath` (a heatmap). */
  zoneLines?: boolean;
  /** A thumbnail: the plan without dimensions, grid bubbles or labels. */
  minimal?: boolean;
  /** Drawn above the floor, under fixtures and walls (e.g. a heatmap), in plan metres. */
  beneath?: ReactNode;
  /** Walkpath corridors (the simulation view). */
  showPaths?: boolean;
  /** Zone colours come from their category (else the zone's own colour), as everywhere else in the app. */
  cats?: Category[];
  showZones?: boolean;
  view?: { zoom: number; cx: number; cy: number };
  className?: string;
  children?: ReactNode;
}) {
  const W = fp.widthM, D = fp.depthM;
  // Annotations scale with the drawing here: text about 1/68 of the plan's longer side, within 20-34 cm.
  const u = Math.min(0.34, Math.max(0.2, Math.max(W, D) / 68)) / 11;
  const opts = useMemo<PlanDrawingOptions>(() => ({ u, showZones, showPaths, zoneLines, minimal }), [u, showZones, showPaths, zoneLines, minimal]);
  return (
    <svg
      viewBox={
        view && view.zoom > 1
          ? `${view.cx - (W + 2 * M) / view.zoom / 2} ${view.cy - (D + 2 * M) / view.zoom / 2} ${(W + 2 * M) / view.zoom} ${(D + 2 * M) / view.zoom}`
          : `${-M} ${-M} ${W + 2 * M} ${D + 2 * M}`
      }
      className={className}
      role="img"
      aria-label={`Floor plan of ${fp.name}, ${W.toFixed(1)} by ${D.toFixed(1)} metres`}
    >
      <PlanDrawing fp={fp} cats={cats} opts={opts} beneath={beneath}>{children}</PlanDrawing>
    </svg>
  );
}
