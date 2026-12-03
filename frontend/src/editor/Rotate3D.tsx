/** On-canvas rotation in 3D: a ring on the floor around the selected fixtures. Drag the ring to turn them (15° steps
 *  with Snap on, 1° with it off), or use the ⟲ / ⟳ 45° buttons beside it. One undo step per turn, as in 2D. */
import { Html } from '@react-three/drei';
import type { ThreeEvent } from '@react-three/fiber';
import { useState } from 'react';
import { corners, type Pt } from '../domain/geometry';
import type { FloorPlanObject } from '../domain/types';
import { useEditor } from '../store/editorStore';
import { useProject } from '../store/projectStore';
import { canRotate, rotateGroup, rotateSelected } from './actions';
import { SEL_COLOR } from './highlightStyle';

type Track = (e: ThreeEvent<PointerEvent>, onMove: (p: Pt) => void, end: (commit: boolean, active: boolean) => void) => void;

/** Centre and radius of the ring around the unlocked rotatable objects among `ids`. */
export function ringFor(objects: FloorPlanObject[], ids: string[]): { cx: number; cy: number; r: number } | null {
  const turn = objects.filter((o) => ids.includes(o.id) && !o.locked && ['shelf', 'gondola', 'fixture', 'table', 'counter', 'checkout'].includes(o.kind));
  if (!turn.length) return null;
  const pts = turn.flatMap((o) => corners(o));
  const x0 = Math.min(...pts.map((p) => p.x)), x1 = Math.max(...pts.map((p) => p.x));
  const y0 = Math.min(...pts.map((p) => p.y)), y1 = Math.max(...pts.map((p) => p.y));
  return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, r: Math.hypot(x1 - x0, y1 - y0) / 2 + 0.45 };
}

/** Degrees turned (clockwise on the plan, which is y-down) from grab point `a` to `b` about (cx, cy), snapped to `step`. */
export function turnAngle(cx: number, cy: number, a: Pt, b: Pt, step: number): number {
  const deg = ((Math.atan2(b.y - cy, b.x - cx) - Math.atan2(a.y - cy, a.x - cx)) * 180) / Math.PI;
  const wrapped = ((deg + 540) % 360) - 180;
  return step > 0 ? Math.round(wrapped / step) * step : Math.round(wrapped);
}

export function RotateRing3D({ track }: { track: Track }) {
  const objects = useProject((s) => s.project.floorPlan.objects);
  const selection = useEditor((s) => s.selection);
  const tool = useEditor((s) => s.tool);
  const [turning, setTurning] = useState<number | null>(null);
  if (tool !== 'select' && tool !== 'move') return null;
  if (!canRotate(selection, objects, 'select')) return null;
  const ring = ringFor(objects, selection.ids);
  if (!ring) return null;
  const { cx, cy, r } = ring;

  const down = (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0) return;
    const grab = { x: e.point.x, y: e.point.z };
    const st = useProject.getState();
    const original = st.project.floorPlan.objects;
    const ids = useEditor.getState().selection.ids;
    const step = useEditor.getState().snap ? 15 : 0;
    let last = 0;
    setTurning(0);
    track(
      e,
      (p) => {
        const a = turnAngle(cx, cy, grab, p, step);
        if (a === last) return;
        last = a;
        setTurning(a);
        // Live preview without history, always from the original positions (no drift).
        st.editLayout((l) => ({ ...l, objects: rotateGroup(original, ids, a) }), { history: false });
      },
      (commit, active) => {
        setTurning(null);
        // Put the originals back without history, then apply the final turn as one undo step.
        st.editLayout((l) => ({ ...l, objects: original }), { history: false });
        if (commit && active && last) st.editLayout((l) => ({ ...l, objects: rotateGroup(original, ids, last) }));
      },
    );
  };

  return (
    <group position={[cx, 0.035, cy]}>
      {/* visible ring */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} renderOrder={5}>
        <ringGeometry args={[r - 0.05, r + 0.05, 96]} />
        <meshBasicMaterial color={SEL_COLOR} transparent opacity={turning === null ? 0.75 : 1} depthTest={false} />
      </mesh>
      {/* wider invisible grab band */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} onPointerDown={down} onPointerOver={() => (document.body.style.cursor = 'grab')} onPointerOut={() => (document.body.style.cursor = '')}>
        <ringGeometry args={[r - 0.3, r + 0.3, 96]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
      {/* knob */}
      <mesh position={[r, 0, 0]} onPointerDown={down}>
        <sphereGeometry args={[0.14, 20, 14]} />
        <meshBasicMaterial color={SEL_COLOR} depthTest={false} />
      </mesh>
      <Html position={[0, 0.05, r + 0.55]} center zIndexRange={[20, 0]}>
        {turning === null ? (
          <div className="flex gap-1 rounded-full bg-white/95 px-1.5 py-1 text-[11px] font-medium text-ink-2 shadow">
            <button className="rounded-full px-2 py-0.5 hover:bg-sunken" title="Rotate 45° anticlockwise (R)" onPointerDown={(e) => e.stopPropagation()} onClick={() => rotateSelected(-45)}>⟲ 45°</button>
            <button className="rounded-full px-2 py-0.5 hover:bg-sunken" title="Rotate 45° clockwise (Shift+R)" onPointerDown={(e) => e.stopPropagation()} onClick={() => rotateSelected(45)}>⟳ 45°</button>
          </div>
        ) : (
          <div className="tnum rounded-full bg-ink px-2.5 py-1 text-[11px] font-semibold text-white shadow">{turning > 0 ? '+' : ''}{turning}°</div>
        )}
      </Html>
    </group>
  );
}
