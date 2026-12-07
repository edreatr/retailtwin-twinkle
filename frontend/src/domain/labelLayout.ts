/** Labels on the 2D plan that must not sit on top of each other (zone names, entrance and door names). */
export interface LBox { x: number; y: number; w: number; h: number }

export const boxesHit = (a: LBox, b: LBox) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

/**
 * Greedy placement: each label takes its first candidate spot that is clear of the labels placed before it. With no
 * clear spot, `mustShow` labels (zone names) take their first candidate anyway; the others are left out (null).
 */
export function placeLabels<T extends { cands: { x: number; y: number }[]; w: number; h: number; mustShow?: boolean }>(
  items: T[],
  gap = 0,
): ({ x: number; y: number } | null)[] {
  const placed: LBox[] = [];
  return items.map((it) => {
    const free = it.cands.find((c) => !placed.some((p) => boxesHit(p, { x: c.x - gap, y: c.y - gap, w: it.w + 2 * gap, h: it.h + 2 * gap })));
    const at = free ?? (it.mustShow ? it.cands[0] : undefined);
    if (!at) return null;
    placed.push({ ...at, w: it.w, h: it.h });
    return at;
  });
}

/** A default name says nothing the kind label doesn't ("Entrance", "Main entrance", "Door 4"): every entrance is an entrance
 *  and exit, so it is labelled that way; a given name ("Escalator TO L4") still shows. */
const GENERIC = /^((main|front|back|rear|side|shop|store|secondary|primary) )?(entrance|exit|door|staff door|entrance & exit|entrance and exit)( \d+)?( \(check\))?$/i;
export function openingLabel(o: { kind: string; name?: string }): string {
  const kind = o.kind === 'entrance' ? 'ENTRANCE & EXIT' : o.kind === 'door' ? 'STAFF DOOR' : 'EXIT';
  const name = (o.name ?? '').trim();
  return name && !GENERIC.test(name) ? name.toUpperCase() : kind;
}
