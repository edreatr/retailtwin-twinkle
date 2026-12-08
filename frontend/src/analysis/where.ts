/**
 * Plain location words for a point on the plan, as seen walking in through the entrance: "back left", "front",
 * "middle right". People find "the display at the back left of men's grooming" faster than "Display 22".
 */
import type { FloorPlan } from '../domain/types';

export function placeWords(p: { x: number; y: number }, fp: FloorPlan): string {
  const W = fp.widthM;
  const D = fp.depthM;
  const doors = fp.objects.filter((o) => o.visible !== false && (o.kind === 'entrance' || o.kind === 'exit'));
  const d = doors.length ? { x: doors.reduce((s, o) => s + o.x, 0) / doors.length, y: doors.reduce((s, o) => s + o.y, 0) / doors.length } : { x: W / 2, y: D };
  // The wall the entrance is on, and from there: how deep into the store (0 front … 1 back) and how far to the left.
  const side = [
    { s: 'bottom', dist: D - d.y },
    { s: 'top', dist: d.y },
    { s: 'left', dist: d.x },
    { s: 'right', dist: W - d.x },
  ].sort((a, b) => a.dist - b.dist)[0].s;
  const depth = side === 'bottom' ? 1 - p.y / D : side === 'top' ? p.y / D : side === 'left' ? p.x / W : 1 - p.x / W;
  const across = side === 'bottom' ? p.x / W : side === 'top' ? 1 - p.x / W : side === 'left' ? p.y / D : 1 - p.y / D;
  const front = depth < 1 / 3 ? 'front' : depth > 2 / 3 ? 'back' : 'middle';
  const lr = across < 1 / 3 ? 'left' : across > 2 / 3 ? 'right' : '';
  return lr ? `${front} ${lr}` : front;
}
