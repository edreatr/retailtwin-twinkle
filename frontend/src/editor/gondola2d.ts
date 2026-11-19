import type Konva from 'konva';
import type { FloorPlanObject } from '../domain/types';
import { PPM } from './viewTransform';

/**
 * Plan symbol of the oval gondola for a Konva `Shape` sceneFunc, in the same local frame as the object `Rect`
 * (origin top-left, width × depth in px, offset/rotation set on the Shape). The pill takes the Shape's own fill and
 * stroke (so selection/invalid looks still apply); the centre spine is drawn 1 px in `colours.stroke`.
 */
export function drawGondola2d(ctx: Konva.Context, shape: Konva.Shape, o: Pick<FloorPlanObject, 'width' | 'depth'>, colours: { fill: string; stroke: string }) {
  const w = o.width * PPM;
  const h = o.depth * PPM;
  const r = Math.min(w, h) / 2;
  ctx.beginPath();
  if (w >= h) {
    ctx.moveTo(r, 0);
    ctx.lineTo(w - r, 0);
    ctx.arc(w - r, r, r, -Math.PI / 2, Math.PI / 2, false);
    ctx.lineTo(r, h);
    ctx.arc(r, r, r, Math.PI / 2, (3 * Math.PI) / 2, false);
  } else {
    ctx.moveTo(w, r);
    ctx.lineTo(w, h - r);
    ctx.arc(r, h - r, r, 0, Math.PI, false);
    ctx.lineTo(0, r);
    ctx.arc(r, r, r, Math.PI, 2 * Math.PI, false);
  }
  ctx.closePath();
  ctx.fillStrokeShape(shape);
  // spine along the long axis, between the centres of the two rounded ends
  ctx.beginPath();
  if (w >= h) {
    ctx.moveTo(r, h / 2);
    ctx.lineTo(w - r, h / 2);
  } else {
    ctx.moveTo(w / 2, r);
    ctx.lineTo(w / 2, h - r);
  }
  ctx.setAttr('strokeStyle', colours.stroke);
  ctx.setAttr('lineWidth', 1 / shape.getAbsoluteScale().x);
  ctx.stroke();
}
