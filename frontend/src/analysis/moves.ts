/**
 * Candidate moves for the layout search: small, concrete changes the app can try and simulate. Each has a plain
 * description, the objects or zones it touches, and how to apply it. Moves respect the brief's locks; whether a move
 * overlaps something or blocks a fixture is checked when it is tried (analysis/generate.ts, acceptable()).
 */
import { fixtureZone, rad } from '../domain/geometry';
import type { Category, FloorPlan, FloorPlanObject, SimulationResult, Zone } from '../domain/types';
import { fixtureStats, topCells } from './analysis';
import { fixtureBlockMoves } from './bold';
import type { Brief } from './brief';
import { objName, patchObj, similarSize, swapPlaces, swapZoneCategories } from './generate';
import { placeWords } from './where';

export interface Cand {
  id: string;
  /** What it does, in plain words. */
  text: string;
  kind: 'swap-zones' | 'swap-fixtures' | 'turn' | 'nudge' | 'rearrange' | 'block' | 'design';
  /** Moves of the same family replace each other when kept (a refined angle replaces the first try). */
  family?: string;
  /** Finer versions to try next once this one is kept. */
  refine?: () => Cand[];
  /** Objects and zones it touches. */
  ids: string[];
  apply: (fp: FloorPlan) => FloorPlan;
  /** How relevant it is to the brief, for the app's own order (higher first). */
  relevance: number;
}

const MERCH = ['shelf', 'gondola', 'fixture', 'table', 'counter'];
const isMerch = (o: FloorPlanObject) => o.visible !== false && MERCH.includes(o.kind);
const MAX_CANDS = 160;

/** bold: bigger steps too (a fixture moved a metre, not just 40 cm). */
export function candidateMoves(fp: FloorPlan, r: SimulationResult, cats: readonly Category[], brief: Brief, bold = false): Cand[] {
  const locked = new Set([...brief.lockedObjects]);
  const lockedZones = new Set(brief.lockedZones);
  const zoneOf = (o: FloorPlanObject) => fixtureZone(o, fp.zones);
  const movable = (o: FloorPlanObject) => isMerch(o) && !locked.has(o.id) && !lockedZones.has(zoneOf(o)?.id ?? '');
  const catName = (id: string | null | undefined) => cats.find((c) => c.id === id)?.name ?? 'a zone';
  const doors = fp.objects.filter((o) => o.visible !== false && (o.kind === 'entrance' || o.kind === 'exit'));
  const fromDoor = (p: { x: number; y: number }) => (doors.length ? Math.min(...doors.map((d) => Math.hypot(d.x - p.x, d.y - p.y))) : 0);
  const passes = new Map(fixtureStats(r).map((f) => [f.fixtureId, f.passes.mean]));

  // What the brief is about: fixtures named in suggestions, categories it wants more (or less) of, the busiest spot.
  const focusFix = new Map<string, number>();
  const wantCat = new Map<string, number>(); // +1 bring forward, −1 fine to move back
  for (const id of brief.noteIds) {
    const m = /^(crowd|cold)-(.+)$/.exec(id);
    if (m) focusFix.set(m[2], 3);
    if (id.startsWith('gap-')) wantCat.set(id.slice(4), 1);
  }
  for (const g of brief.goals) if (g.kind === 'more-footfall' && g.categoryId) wantCat.set(g.categoryId, 2);
  // A fixture the designer wants seen more (or stopped at more) is treated like one that is hard to find; one they
  // want less crowded or quieter like a crowded one.
  const fixGoals = brief.goals.filter((g) => g.kind === 'fixture' && g.objectId);
  const wantSeen = new Set(fixGoals.filter((g) => g.aim === 'seen' || g.aim === 'stops' || !g.aim).map((g) => g.objectId!));
  for (const g of fixGoals) focusFix.set(g.objectId!, 3);
  // Area goals: bring its category forward (seen / stops), let it go back (fewer shoppers), or give its floor room.
  for (const g of brief.goals.filter((x) => x.kind === 'zone' && x.zoneId)) {
    const z = fp.zones.find((x) => x.id === g.zoneId);
    if (!z) continue;
    if (g.aim === 'less-crowded') for (const o of fp.objects.filter((x) => isMerch(x) && zoneOf(x)?.id === z.id)) focusFix.set(o.id, Math.max(focusFix.get(o.id) ?? 0, 2));
    else if (z.categoryId) wantCat.set(z.categoryId, g.aim === 'quieter' ? -1 : 2);
  }
  const hot = brief.noteIds.includes('hotspot') || brief.goals.some((g) => g.kind === 'less-crowding') ? topCells(r, 'congestion', 1)[0] : undefined;
  if (hot) for (const o of fp.objects.filter((x) => isMerch(x) && Math.hypot(x.x - hot.x, x.y - hot.y) < 3)) focusFix.set(o.id, Math.max(focusFix.get(o.id) ?? 0, 2));
  for (const z of fp.zones) if (z.categoryId && wantCat.has(z.categoryId)) for (const o of fp.objects.filter((x) => isMerch(x) && zoneOf(x)?.id === z.id)) focusFix.set(o.id, Math.max(focusFix.get(o.id) ?? 0, 1));

  const out: Cand[] = [];
  // 1. Two zones trade categories (moves a whole category).
  // A zone holding a locked fixture keeps its category too (the fixture stays exactly as it is).
  const holdsLocked = (z: Zone) => fp.objects.some((o) => locked.has(o.id) && zoneOf(o)?.id === z.id);
  const zones = fp.zones.filter((z) => z.categoryId && !lockedZones.has(z.id) && !holdsLocked(z));
  for (let i = 0; i < zones.length; i++)
    for (let j = i + 1; j < zones.length; j++) {
      const a = zones[i];
      const b = zones[j];
      const nearer = fromDoor(a) < fromDoor(b) ? a : b;
      const farther = nearer === a ? b : a;
      // Bringing a wanted category forward is relevant; so is moving a wanted one onto a busier spot.
      const rel = (wantCat.get(farther.categoryId!) ?? 0) * 2 + (wantCat.get(nearer.categoryId!) ?? 0) * -1 + 0.5;
      out.push({
        id: `zones-${a.id}-${b.id}`,
        kind: 'swap-zones',
        text: `Swap the ${catName(a.categoryId)} and ${catName(b.categoryId)} areas (${catName(farther.categoryId)} moves to the ${placeWords(nearer, fp)})`,
        ids: [a.id, b.id],
        apply: (f) => {
          const za = f.zones.find((z) => z.id === a.id) as Zone;
          const zb = f.zones.find((z) => z.id === b.id) as Zone;
          return za && zb ? swapZoneCategories(f, za, zb) : f;
        },
        relevance: rel,
      });
    }

  // Outside the brief: the store's quietest fixtures (lift them) and the fixtures at the busiest spot (give room).
  if (brief.explore !== false) {
    const quiet = fp.objects.filter((o) => movable(o) && passes.has(o.id)).sort((a, b) => (passes.get(a.id) ?? 0) - (passes.get(b.id) ?? 0)).slice(0, 6);
    for (const o of quiet) if (!focusFix.has(o.id)) focusFix.set(o.id, 0.5);
    const busy = topCells(r, 'congestion', 1)[0];
    if (busy) for (const o of fp.objects.filter((x) => movable(x) && Math.hypot(x.x - busy.x, x.y - busy.y) < 2.5)) if (!focusFix.has(o.id)) focusFix.set(o.id, 0.4);
  }

  // 2. Focus fixtures: trade places in their zone, turn, or nudge.
  const objs = fp.objects.filter(movable);
  for (const [id, rel] of focusFix) {
    const o = objs.find((x) => x.id === id);
    if (!o) continue;
    const z = zoneOf(o);
    const peers = objs.filter((x) => x.id !== o.id && zoneOf(x)?.id === z?.id && similarSize(x, o));
    // Busier peers first for a fixture that is passed too little; quieter ones for a crowded fixture.
    const cold = brief.noteIds.includes(`cold-${id}`) || wantSeen.has(id);
    peers.sort((a, b) => (cold ? (passes.get(b.id) ?? 0) - (passes.get(a.id) ?? 0) : (passes.get(a.id) ?? 0) - (passes.get(b.id) ?? 0)));
    for (const p of peers.slice(0, 4))
      out.push({ id: `swapf-${o.id}-${p.id}`, kind: 'swap-fixtures', text: `Swap ${objName(o)} with ${objName(p)} (${placeWords(p, fp)})`, ids: [o.id, p.id], apply: (f) => {
        const a = f.objects.find((x) => x.id === o.id);
        const b = f.objects.find((x) => x.id === p.id);
        return a && b ? swapPlaces(f, a, b) : f;
      }, relevance: rel - 0.6 }); // a swap can just move the problem to the other fixture: try other moves first
    for (const turn of [180, 90, 270])
      out.push({ id: `turn-${o.id}-${turn}`, kind: 'turn', text: `Turn ${objName(o)} ${turn === 180 ? 'around' : 'a quarter turn'}`, ids: [o.id], apply: (f) => {
        const a = f.objects.find((x) => x.id === o.id);
        return a ? patchObj(f, o.id, { rotation: (a.rotation + turn) % 360 }) : f;
      }, relevance: rel - 0.2 });
    const away = hot ? { x: o.x - hot.x, y: o.y - hot.y } : null;
    const dirs = away && Math.hypot(away.x, away.y) > 0.01
      ? [{ v: away, label: 'back from the busy spot' }]
      : [{ v: { x: Math.cos(rad(o.rotation)), y: Math.sin(rad(o.rotation)) }, label: 'sideways' }, { v: { x: -Math.sin(rad(o.rotation)), y: Math.cos(rad(o.rotation)) }, label: 'forward' }];
    for (const { v, label } of dirs)
      for (const d of away ? (bold ? [0.5, 1.2] : [0.5]) : bold ? [0.4, -0.4, 1, -1] : [0.4, -0.4]) {
        const n = Math.hypot(v.x, v.y) || 1;
        out.push({ id: `nudge-${o.id}-${label}-${d}`, kind: 'nudge', text: `Move ${objName(o)} ${Math.abs(d)} m ${label}`, ids: [o.id], apply: (f) => {
          const a = f.objects.find((x) => x.id === o.id);
          return a ? patchObj(f, o.id, { x: a.x + (v.x / n) * d, y: a.y + (v.y / n) * d }) : f;
        }, relevance: rel - 0.1 });
      }
  }
  // 3. Bold: whole blocks of fixtures turned (any angle), re-spaced or shifted.
  if (bold) {
    const zoneFocus = (zid: string) => Math.max(0, ...fp.objects.filter((o) => zoneOf(o)?.id === zid).map((o) => focusFix.get(o.id) ?? 0));
    out.push(...fixtureBlockMoves(fp, cats, brief, zoneFocus));
  }
  return out.sort((a, b) => b.relevance - a.relevance).slice(0, bold ? MAX_CANDS + 80 : MAX_CANDS);
}
