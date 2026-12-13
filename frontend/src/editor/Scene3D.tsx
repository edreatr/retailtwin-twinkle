import { reviewZoneColour } from '../components/FloorPlanPreview';
import { Canvas, useThree, type ThreeEvent } from '@react-three/fiber';
import { Edges, Grid, Html, Line, OrbitControls, OrthographicCamera, PerspectiveCamera } from '@react-three/drei';
import { memo, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { MeshBasicMaterial, MeshStandardMaterial, MOUSE, Plane, Shape, Vector2, Vector3, type Group, type OrthographicCamera as OrthoCam } from 'three';

const FLOOR_PLANE = new Plane(new Vector3(0, 1, 0), 0);
const FLOOR_HIT = new Vector3();
import { findInvalidObjectIds, fixtureZone, rad, snapPt } from '../domain/geometry';
import { closesOutline, ellipsePoints, polygonArea } from '../domain/zoneShape';
import { FIXTURE_KINDS } from '../domain/catalogue';
import { finishZoneShape } from './actions';
import type { FloorPlan, FloorPlanObject, Zone } from '../domain/types';
import { useEditor, type Selection, type SelectionKind, type Tool } from '../store/editorStore';
import { useProject } from '../store/projectStore';
import { GondolaModel } from './GondolaModel';
import { tintToward } from '../domain/gondola';
import { CLICK_PX, DRAG_KINDS, handlePt, resizableZone, useDrag3D, useZoneEdit3D, useZonePreview, ZONE_HANDLES, type ZoneHandle } from './Drag3D';
import { HALO_3D, INVALID_COLOR, OUTLINE_PX, SEL_COLOR } from './highlightStyle';
import { PathLine, WalkpathTool } from './Walkpath3D';
import { DimLabels3D } from './DimLabels3D';
import { RotateRing3D } from './Rotate3D';
import { DrawTool3D, ghostify, isDrawTool3D, useDraw3D } from './Draw3D';
import { blockedPress, useMarkerFade } from './occlusion';
import { Walker } from './Walk3D';
import { ImportedBody, ModelAssetContext, ModelShell } from './ImportedMesh';

// Walkpath mode: tiles take every click (Walkpath3D listens on the canvas), so meshes neither select nor hover.
const walking = () => useEditor.getState().tool === 'walkpath';
// Wall and place tools: Draw3D's canvas listener takes the click, so meshes don't hover either (G9).
const noHover = () => walking() || isDrawTool3D(useEditor.getState().tool);

/** Object outline: invalid wins, then selected or hovered (PLAN-6 T5); null draws none. */
export const outlineColor = (selected: boolean, hovered: boolean, invalid: boolean) => (invalid ? INVALID_COLOR : selected || hovered ? SEL_COLOR : null);
/** The selected halo shell: the object's box grown HALO_3D.grow on every side. */
export const haloArgs = (w: number, h: number, d: number): [number, number, number] => [w + 2 * HALO_3D.grow, h + 2 * HALO_3D.grow, d + 2 * HALO_3D.grow];
const noRay = () => null;

/** Centre height of the hit/outline/halo box: a window's box is its frame, from the sill up (D2); others stand on the floor. */
export const hitCentreY = (o: Pick<FloorPlanObject, 'kind' | 'height'>) => (o.kind === 'window' ? WINDOW_SILL : 0) + o.height / 2;

export { DIM_LABEL_CLASS } from './DimLabels3D';

/** A click on an object or zone: ignored at the end of a drag or orbit, in Walkpath mode, under Pan (B1, G11) and under the Wall and place tools (PLAN-8 G9); Shift toggles. */
export function clickSelect(kind: SelectionKind, id: string, e: { delta: number; shiftKey: boolean }) {
  const { tool, selection: cur, select } = useEditor.getState();
  if (e.delta > CLICK_PX || tool === 'walkpath' || tool === 'pan' || isDrawTool3D(tool)) return;
  select({ kind, ids: e.shiftKey && cur.kind === kind ? (cur.ids.includes(id) ? cur.ids.filter((i) => i !== id) : [...cur.ids, id]) : [id] });
}

/** OrbitControls buttons: Pan drags the view with the left button (right still orbits); under the Wall tool the left button draws (-1 = no action); other tools keep the defaults. */
const PAN_BUTTONS = { LEFT: MOUSE.PAN, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.ROTATE };
const WALL_BUTTONS = { LEFT: -1 as MOUSE, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.ROTATE };
const ORBIT_BUTTONS = { LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN };
export const orbitButtons = (tool: Tool) => (tool === 'pan' ? PAN_BUTTONS : tool === 'wall' ? WALL_BUTTONS : ORBIT_BUTTONS);

/** Perspective camera field of view (degrees). */
export const ISO_FOV = 42;

/**
 * Iso preset (B2): the camera along (1,1,1) from the plan centre (azimuth 45°, elevation 35.26°). The room box (walls `h`
 * high) is fitted with a 10% margin, symmetric about the centre so it stays centred: ortho by zoom, perspective by distance.
 */
export function isoPose(W: number, D: number, size: { width: number; height: number }, ortho: boolean, h = 3) {
  const M = 0.9;
  const ty = Math.tan(rad(ISO_FOV) / 2);
  const tx = (ty * size.width) / size.height;
  let zoom = Infinity;
  let dist = 0;
  // camera axes for this direction: right (1,0,-1)/√2, up (-1,2,-1)/√6, back (1,1,1)/√3
  for (const x of [-W / 2, W / 2])
    for (const y of [0, h])
      for (const z of [-D / 2, D / 2]) {
        const sx = Math.abs(x - z) / Math.SQRT2;
        const sy = Math.abs(2 * y - x - z) / Math.sqrt(6);
        const sz = (x + y + z) / Math.sqrt(3);
        zoom = Math.min(zoom, (M * size.width) / 2 / sx, (M * size.height) / 2 / sy);
        dist = Math.max(dist, sz + sx / (M * tx), sz + sy / (M * ty));
      }
  // Perspective: near corners look bigger, so slide the view in the screen plane until the projected floor corners average to the centre.
  let a = 0;
  let b = 0;
  if (!ortho) {
    let n = 0;
    for (const [x, z] of [[-W / 2, -D / 2], [W / 2, -D / 2], [-W / 2, D / 2], [W / 2, D / 2]]) {
      const inv = 1 / (dist - (x + z) / Math.sqrt(3));
      a += ((x - z) / Math.SQRT2) * inv;
      b += (-(x + z) / Math.sqrt(6)) * inv;
      n += inv;
    }
    a /= n;
    b /= n;
  }
  const t: [number, number, number] = [W / 2 + a / Math.SQRT2 - b / Math.sqrt(6), (2 * b) / Math.sqrt(6), D / 2 - a / Math.SQRT2 - b / Math.sqrt(6)];
  const k = dist / Math.sqrt(3);
  return { position: [t[0] + k, t[1] + k, t[2] + k] as [number, number, number], target: t, zoom: ortho ? zoom : 1 };
}

/** Wall fade (B3, G8): 0.25 in the orthographic camera while any fixture is selected, else 1. */
export const wallOpacity = (camera: 'perspective' | 'orthographic', sel: Selection, objects: FloorPlanObject[]) =>
  camera === 'orthographic' && sel.kind === 'object' && objects.some((o) => sel.ids.includes(o.id) && DRAG_KINDS.includes(o.kind)) ? 0.25 : 1;

/** Translucent selection shell around a box of the given size (same centre); never takes clicks or hover. */
function Halo({ w, h, d, position }: { w: number; h: number; d: number; position: [number, number, number] }) {
  return (
    <mesh position={position} raycast={noRay}>
      <boxGeometry args={haloArgs(w, h, d)} />
      <meshBasicMaterial color={SEL_COLOR} transparent opacity={HALO_3D.opacity} depthWrite={false} />
    </mesh>
  );
}

/* ------------------------------------------------------------------ */
/* Wall decomposition: cut openings (doors/windows) out of walls       */
/* ------------------------------------------------------------------ */
interface Part {
  a: number; // local start along wall
  b: number;
  y0: number;
  y1: number;
}

const WINDOW_SILL = 0.9;

/** The span (local, along the wall) that opening `o` cuts from wall `w`; null when it is turned across or off the wall. */
function cutSpan(w: FloorPlanObject, o: FloorPlanObject): { a: number; b: number } | null {
  const dRot = Math.abs((((o.rotation - w.rotation) % 180) + 180) % 180);
  if (dRot > 5 && dRot < 175) return null;
  const dir = { x: Math.cos(rad(w.rotation)), y: Math.sin(rad(w.rotation)) };
  const dx = o.x - w.x;
  const dy = o.y - w.y;
  const along = dx * dir.x + dy * dir.y;
  const perp = -dx * dir.y + dy * dir.x;
  if (Math.abs(perp) > w.depth / 2 + 0.25) return null;
  const a = Math.max(-w.width / 2, along - o.width / 2);
  const b = Math.min(w.width / 2, along + o.width / 2);
  return b - a > 0.05 ? { a, b } : null;
}

export function wallParts(w: FloorPlanObject, openings: FloorPlanObject[]): Part[] {
  const H = w.height;
  const cuts: { a: number; b: number; o: FloorPlanObject }[] = [];
  for (const o of openings) {
    const s = cutSpan(w, o);
    if (s) cuts.push({ ...s, o });
  }
  cuts.sort((p, q) => p.a - q.a);
  const parts: Part[] = [];
  let cur = -w.width / 2;
  for (const c of cuts) {
    if (c.a > cur + 0.01) parts.push({ a: cur, b: c.a, y0: 0, y1: H });
    if (c.o.kind === 'window') {
      parts.push({ a: c.a, b: c.b, y0: 0, y1: Math.min(WINDOW_SILL, H) });
      const top = WINDOW_SILL + c.o.height;
      if (top < H) parts.push({ a: c.a, b: c.b, y0: top, y1: H });
    } else if (c.o.height < H) {
      parts.push({ a: c.a, b: c.b, y0: c.o.height, y1: H });
    }
    cur = Math.max(cur, c.b);
  }
  if (cur < w.width / 2 - 0.01) parts.push({ a: cur, b: w.width / 2, y0: 0, y1: H });
  return parts;
}

/** T1: the preview hole a window ghost cuts in wall `w` (sill to head); null when the ghost is no window on this wall. */
export function ghostHole(w: FloorPlanObject, g: FloorPlanObject | null): Part | null {
  const s = g?.kind === 'window' ? cutSpan(w, g) : null;
  return s && g && { ...s, y0: Math.min(WINDOW_SILL, w.height), y1: Math.min(WINDOW_SILL + g.height, w.height) };
}
/** Selector: a primitive key while the window ghost cuts `w`, so only that wall re-renders, and only when the snapped spot changes. */
export const ghostKey = (w: FloorPlanObject) => (s: { ghost: FloorPlanObject | null }) => {
  const g = s.ghost;
  return g && ghostHole(w, g) ? `${g.x},${g.y},${g.rotation},${g.width},${g.height}` : null;
};

/* ------------------------------------------------------------------ */
/* Materials / colours                                                 */
/* ------------------------------------------------------------------ */
/** Architectural presentation model: matte white volumes with graphite edge lines, a warm white floor on paper, pale glass,
 *  and fixtures in a light tint of their zone's colour (as on the 2D drawing). */
const C = {
  wall: '#f7f6f2',
  wallCap: '#e9e7e1',
  floor: '#f1f0ec',
  ground: '#e9e8e3',
  frame: '#dedcd6',
  board: '#f6f5f1',
  pillar: '#f3f2ee',
  glass: '#cfe1ea',
  neutralProduct: '#dcdad4',
  fixture: '#e9e7e1',
  fixtureTop: '#f7f6f2',
};
/** Ink for the edge lines that give every volume a drawn outline. */
const EDGE = '#2a2c30';
/** A fine graphite outline on a volume, or the selection / hover / invalid outline when there is one. */
export function Ink({ outline }: { outline?: string | null }) {
  return outline ? <Edges color={outline} lineWidth={OUTLINE_PX} threshold={15} /> : <Edges color={EDGE} lineWidth={1} threshold={20} transparent opacity={0.62} />;
}
/** How far a zone colour is mixed toward white for the fixtures standing in it (shelves' goods, tables, gondolas). */
export const FIXTURE_TINT_3D = 0.4;

/** Shared wall, window and door materials, faded together by `setWallFade` (no per-mesh state). Pillars and floor stay solid (G8). */
export const WALL_MAT = new MeshStandardMaterial({ color: C.wall, roughness: 0.9 });
const WINDOW_GLASS_MAT = new MeshStandardMaterial({ color: C.glass, transparent: true, opacity: 0.32, depthWrite: false, roughness: 0.05, metalness: 0 });
const DOOR_FRAME_MAT = new MeshStandardMaterial({ color: '#3c3e42', metalness: 0, roughness: 0.6 });
const DOOR_LEAF_MAT = new MeshStandardMaterial({ color: '#efede8', roughness: 0.8 });
const DOOR_GLASS_MAT = new MeshStandardMaterial({ color: C.glass, transparent: true, opacity: 0.12, depthWrite: false, roughness: 0.05 });
/** Wall opacity with "see-through walls" on (same as the simulation view). */
export const SEE_THROUGH_WALLS = 0.28;
export const FADE_MATS = [WALL_MAT, WINDOW_GLASS_MAT, DOOR_FRAME_MAT, DOOR_LEAF_MAT, DOOR_GLASS_MAT];
const BASE_OPACITY = FADE_MATS.map((m) => m.opacity);

/** Scale the shared set's opacity by `f`; the shader recompiles only when `transparent` flips. */
export function setWallFade(f: number) {
  FADE_MATS.forEach((m, i) => {
    const t = BASE_OPACITY[i] * f < 1;
    m.opacity = BASE_OPACITY[i] * f;
    m.depthWrite = f === 1 && BASE_OPACITY[i] === 1; // glass never writes depth, so markers behind it stay drawn (decision 9)
    if (m.transparent !== t) {
      m.transparent = t;
      m.needsUpdate = true;
    }
  });
}

interface RenderObjectProps {
  o: FloorPlanObject;
  productColor: string;
  selected: boolean;
  hovered: boolean;
  invalid: boolean;
  /** A shelf, gondola, table or counter outside every zone: shoppers never use it, so its footprint is marked. */
  idle?: boolean;
  /** Group registry so a 3D drag can move transforms directly. */
  groups: Map<string, Group>;
  onDown: (o: FloorPlanObject, e: ThreeEvent<PointerEvent>) => void;
}

// memo: a hover or invalid-set change re-renders only the objects whose props changed.
const RenderObject = memo(function RenderObject({ o, productColor, selected, hovered, invalid, idle, groups, onDown }: RenderObjectProps) {
  const setHover = useEditor.getState().setHover;
  const outline = outlineColor(selected, hovered, invalid);
  const cy = hitCentreY(o);
  return (
    <group
      ref={(g) => (g ? groups.set(o.id, g) : groups.delete(o.id))}
      position={[o.x, 0, o.y]}
      rotation={[0, -rad(o.rotation), 0]}
      onPointerDown={(e) => onDown(o, e)}
      onClick={(e) => {
        e.stopPropagation();
        clickSelect('object', o.id, e);
      }}
      onPointerOver={(e) => {
        e.stopPropagation();
        if (!noHover()) setHover(o.id);
      }}
      onPointerOut={() => setHover(null)}
    >
      <Body o={o} productColor={productColor} />
      {/* invisible hit/outline volume; it also hides dimension labels behind it (glass windows don't) */}
      <mesh position={[0, cy, 0]} userData={{ occ: o.kind !== 'window' }}>
        <boxGeometry args={[o.width, o.height, o.depth]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
        {outline && <Edges color={outline} lineWidth={OUTLINE_PX} threshold={15} />}
      </mesh>
      {selected && <Halo w={o.width} h={o.height} d={o.depth} position={[0, cy, 0]} />}
      {idle && (() => {
        const hw = o.width / 2 + 0.12, hd = o.depth / 2 + 0.12;
        return <Line points={[[-hw, 0.025, -hd], [hw, 0.025, -hd], [hw, 0.025, hd], [-hw, 0.025, hd], [-hw, 0.025, -hd]]} color="#b07a2a" lineWidth={1.5} dashed dashSize={0.15} gapSize={0.1} raycast={() => null} />;
      })()}
    </group>
  );
});

/** Zone overlay: click/Shift-click selects; drag moves (see useZoneEdit3D); with a place tool a click places on it. */
const ZoneMesh = memo(function ZoneMesh({ z, color, selected, hovered, onDown }: { z: Zone; color: string; selected: boolean; hovered: boolean; onDown: (z: Zone, e: ThreeEvent<PointerEvent>) => void }) {
  const off = useZonePreview((s) => (s.ids?.has(z.id) ? s.d : null));
  const r = useZonePreview((s) => (s.rect?.id === z.id ? s.rect : null)) ?? z;
  const shape = useMemo(() => z.polygon && new Shape(z.polygon.map((q) => new Vector2(q.x, -q.y))), [z.polygon]);
  const dx = off?.x ?? 0;
  const dy = off?.y ?? 0;
  return (
    // Polygon zones: shape drawn at (x, -y) so the -90° X rotation lands it at plan (x, y). Rectangles: a unit plane scaled to size.
    <mesh
      rotation={[-Math.PI / 2, 0, 0]}
      position={shape ? [dx, 0.012, dy] : [r.x + dx, 0.012, r.y + dy]}
      scale={shape ? 1 : [r.width, r.depth, 1]}
      onPointerDown={(e) => onDown(z, e)}
      onClick={(e) => {
        e.stopPropagation();
        if (e.delta > CLICK_PX || walking() || isDrawTool3D(useEditor.getState().tool) || useEditor.getState().tool === 'zone') return;
        clickSelect('zone', z.id, e);
      }}
      onPointerOver={(e) => {
        e.stopPropagation();
        if (!noHover()) useEditor.getState().setHover(z.id);
      }}
      onPointerOut={() => useEditor.getState().setHover(null)}
    >
      {shape ? <shapeGeometry args={[shape]} /> : <planeGeometry args={[1, 1]} />}
      <meshBasicMaterial color={color} transparent opacity={selected ? 0.55 : hovered ? 0.36 : 0.18} depthWrite={false} />
      <Edges color={selected ? '#2563eb' : hovered ? '#4f617f' : color} lineWidth={selected ? 3.5 : hovered ? 2 : 1.4} threshold={15} />
    </mesh>
  );
});

/** Corner and edge handles on the selected rectangle zone: flat white squares with a #4f617f rim (the 2D Transformer anchors' look). */
function ZoneHandles({ z, size, onDown }: { z: Zone; size: number; onDown: (z: Zone, h: ZoneHandle, e: ThreeEvent<PointerEvent>) => void }) {
  const off = useZonePreview((s) => (s.ids?.has(z.id) ? s.d : null));
  const r = useZonePreview((s) => (s.rect?.id === z.id ? s.rect : null)) ?? z;
  return (
    <>
      {ZONE_HANDLES.map((h) => {
        const p = handlePt(r, h);
        return (
          <group key={`${h.hx},${h.hy}`} position={[p.x + (off?.x ?? 0), 0.03, p.y + (off?.y ?? 0)]} rotation={[-Math.PI / 2, 0, 0]} userData={{ marker: true }}>
            <mesh renderOrder={10} onPointerDown={(e) => !blockedPress(e) && onDown(z, h, e)} onClick={(e) => e.stopPropagation()}>
              <planeGeometry args={[size, size]} />
              <meshBasicMaterial color="#4f617f" depthWrite={false} transparent />
            </mesh>
            <mesh renderOrder={11} raycast={() => null}>
              <planeGeometry args={[size * 0.7, size * 0.7]} />
              <meshBasicMaterial color="#ffffff" depthWrite={false} transparent />
            </mesh>
          </group>
        );
      })}
    </>
  );
}

/** Zone-tool draft: the 2D preview's tint, dashed outline and size label (rectangle, ellipse or free shape). */
function ZoneDraft() {
  const d = useZonePreview((s) => s.draft);
  const cursor = useZonePreview((s) => s.cursor);
  const cursorRaw = useZonePreview((s) => s.cursorRaw);
  const shape = useEditor((s) => s.zoneShape);
  const tool = useEditor((s) => s.tool);
  const pts = useEditor((s) => s.zoneDraft);
  if (tool === 'zone' && shape === 'polygon') {
    const closing = !!cursorRaw && closesOutline(pts, cursorRaw, 0.35);
    const outline = [...pts, ...(cursor && !closing ? [cursor] : [])];
    if (!outline.length) return null;
    const ring = closing ? [...outline, outline[0]] : outline;
    return (
      <>
        {outline.length >= 2 && <Line points={ring.map((q) => [q.x, 0.02, q.y] as [number, number, number])} color="#4f617f" lineWidth={1.5} dashed dashSize={0.25} gapSize={0.15} raycast={() => null} />}
        {pts.map((q, i) => (
          <mesh key={i} position={[q.x, 0.03, q.y]} rotation={[-Math.PI / 2, 0, 0]} raycast={() => null}>
            <circleGeometry args={[i === 0 && closing ? 0.16 : 0.09, 20]} />
            <meshBasicMaterial color={i === 0 ? '#ffffff' : '#4f617f'} depthWrite={false} />
          </mesh>
        ))}
        {cursor && pts.length >= 2 && (
          <Html position={[cursor.x, 0.02, cursor.y]} zIndexRange={[10, 0]} style={{ pointerEvents: 'none' }}>
            <div className="whitespace-nowrap pl-2 pt-2 text-[11px] font-semibold text-[#4f617f]">{closing ? 'Close the shape' : `${polygonArea(outline).toFixed(1)} m² · Enter to finish`}</div>
          </Html>
        )}
      </>
    );
  }
  if (!d) return null;
  const { a, b } = d;
  const w = Math.abs(b.x - a.x);
  const h = Math.abs(b.y - a.y);
  if (shape === 'ellipse') {
    const ring = ellipsePoints(a, b, 48);
    return (
      <>
        <Line points={[...ring, ring[0]].map((q) => [q.x, 0.02, q.y] as [number, number, number])} color="#4f617f" lineWidth={1.2} dashed dashSize={0.25} gapSize={0.15} raycast={() => null} />
        <Html position={[b.x, 0.02, b.y]} zIndexRange={[10, 0]} style={{ pointerEvents: 'none' }}>
          <div className="whitespace-nowrap pl-2 pt-2 text-[11px] font-semibold text-[#4f617f]">{`${w.toFixed(1)} × ${h.toFixed(1)} m`}</div>
        </Html>
      </>
    );
  }
  return (
    <>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[(a.x + b.x) / 2, 0.016, (a.y + b.y) / 2]} scale={[Math.max(w, 1e-3), Math.max(h, 1e-3), 1]} raycast={() => null}>
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial color="#4f617f" transparent opacity={0.12} depthWrite={false} />
      </mesh>
      <Line points={[[a.x, 0.02, a.y], [b.x, 0.02, a.y], [b.x, 0.02, b.y], [a.x, 0.02, b.y], [a.x, 0.02, a.y]]} color="#4f617f" lineWidth={1} dashed dashSize={0.25} gapSize={0.15} raycast={() => null} />
      <Html position={[b.x, 0.02, b.y]} zIndexRange={[10, 0]} style={{ pointerEvents: 'none' }}>
        <div className="whitespace-nowrap pl-2 pt-2 text-[11px] font-semibold text-[#4f617f]">{`${w.toFixed(1)} × ${h.toFixed(1)} m`}</div>
      </Html>
    </>
  );
}

/** An object's 3D body: its real mesh when it came from a 3D model (catalogue body while that loads), else the catalogue body. */
export function Body({ o, productColor }: { o: FloorPlanObject; productColor: string }) {
  const catalogue = <CatalogueBody o={o} productColor={productColor} />;
  return o.mesh ? <ImportedBody o={o} fallback={catalogue} /> : catalogue;
}

/** An AI fixture idea, built from its simple parts (x along the width, y along the depth, z up from the floor). */
function IdeaBody({ o, productColor }: { o: FloorPlanObject; productColor: string }) {
  const product = productColor === C.neutralProduct ? '#c9b8a6' : productColor;
  const look = (f: string) =>
    f === 'top' ? { color: C.fixtureTop, roughness: 0.5 }
    : f === 'product' ? { color: product, roughness: 0.7 }
    : f === 'glass' ? { color: '#bcd3e0', roughness: 0.1, metalness: 0.3, transparent: true, opacity: 0.55 }
    : f === 'light' ? { color: '#fff4d6', emissive: '#fff1c9', emissiveIntensity: 0.6, roughness: 0.4 }
    : f === 'dark' ? { color: '#3c3e42', roughness: 0.6 }
    : { color: C.fixture, roughness: 0.85 };
  return (
    <group>
      {o.idea!.parts.map((p, i) => (
        <mesh key={i} position={[p.x, p.z + p.h / 2, p.y]} castShadow receiveShadow>
          {p.shape === 'cylinder' ? <cylinderGeometry args={[p.w / 2, p.w / 2, p.h, 24]} /> : <boxGeometry args={[p.w, p.h, p.d]} />}
          <meshStandardMaterial {...look(p.finish)} />
          {p.finish !== 'glass' && <Ink />}
        </mesh>
      ))}
    </group>
  );
}

function CatalogueBody({ o, productColor }: { o: FloorPlanObject; productColor: string }) {
  if (o.idea?.parts.length) return <IdeaBody o={o} productColor={productColor} />;
  switch (o.kind) {
    case 'pillar':
      return (
        <group>
          <mesh position={[0, o.height / 2, 0]} castShadow receiveShadow>
            <boxGeometry args={[o.width, o.height, o.depth]} />
            <meshStandardMaterial color={C.pillar} roughness={0.9} />
            <Ink />
          </mesh>
          <mesh position={[0, 0.06, 0]} castShadow receiveShadow>
            <boxGeometry args={[o.width + 0.06, 0.12, o.depth + 0.06]} />
            <meshStandardMaterial color={C.wallCap} roughness={0.9} />
            <Ink />
          </mesh>
        </group>
      );
    case 'window':
      return (
        <mesh position={[0, WINDOW_SILL + o.height / 2, 0]} material={WINDOW_GLASS_MAT}>
          <boxGeometry args={[o.width, o.height, 0.04]} />
        </mesh>
      );
    case 'door':
    case 'entrance':
    case 'exit': {
      const mat = o.kind === 'entrance' ? '#cfe3d6' : o.kind === 'exit' ? '#f0e0c2' : '#e9e7e1'; // pale threshold mats, as on the drawing
      return (
        <group>
          {[-1, 1].map((s) => (
            <mesh key={s} position={[(s * (o.width - 0.06)) / 2, o.height / 2, 0]} castShadow material={DOOR_FRAME_MAT}>
              <boxGeometry args={[0.06, o.height, o.depth]} />
              <Ink />
            </mesh>
          ))}
          <mesh position={[0, o.height - 0.03, 0]} castShadow material={DOOR_FRAME_MAT}>
            <boxGeometry args={[o.width, 0.06, o.depth]} />
          </mesh>
          {o.kind === 'door' ? (
            <mesh position={[0, (o.height - 0.06) / 2, 0]} castShadow material={DOOR_LEAF_MAT}>
              <boxGeometry args={[o.width - 0.1, o.height - 0.08, 0.04]} />
            </mesh>
          ) : (
            <mesh position={[0, (o.height - 0.06) / 2, 0]} material={DOOR_GLASS_MAT}>
              <boxGeometry args={[o.width - 0.12, o.height - 0.1, 0.02]} />
            </mesh>
          )}
          {o.kind !== 'door' && (
            <mesh position={[0, 0.012, o.depth / 2 + 0.35]} rotation={[-Math.PI / 2, 0, 0]}>
              <planeGeometry args={[o.width - 0.2, 0.7]} />
              <meshStandardMaterial color={mat} roughness={0.9} />
            </mesh>
          )}
        </group>
      );
    }
    case 'gondola':
      return <GondolaModel o={o} productColor={productColor} tint={productColor === C.neutralProduct ? undefined : productColor} />;
    case 'shelf': {
      const levels = Math.max(2, Math.min(6, Math.round(o.height / 0.38)));
      const gap = (o.height - 0.12) / levels;
      return (
        <group>
          {/* base plinth */}
          <mesh position={[0, 0.06, 0]} castShadow receiveShadow>
            <boxGeometry args={[o.width, 0.12, o.depth]} />
            <meshStandardMaterial color={C.frame} roughness={0.8} />
            <Ink />
          </mesh>
          {/* back panel: local -y */}
          <mesh position={[0, o.height / 2, -o.depth / 2 + 0.015]} castShadow receiveShadow>
            <boxGeometry args={[o.width, o.height, 0.03]} />
            <meshStandardMaterial color={C.frame} roughness={0.8} />
            <Ink />
          </mesh>
          {/* end uprights */}
          {[-1, 1].map((s) => (
            <mesh key={s} position={[(s * (o.width - 0.04)) / 2, o.height / 2, 0]} castShadow>
              <boxGeometry args={[0.04, o.height, o.depth]} />
              <meshStandardMaterial color={C.frame} roughness={0.8} />
              <Ink />
            </mesh>
          ))}
          {Array.from({ length: levels }, (_, i) => {
            const y = 0.12 + gap * i + 0.015;
            return (
              <group key={`1-${i}`}>
                <mesh position={[0, y, 0]} receiveShadow>
                  <boxGeometry args={[o.width - 0.08, 0.03, o.depth - 0.02]} />
                  <meshStandardMaterial color={C.board} roughness={0.5} />
                </mesh>
                <mesh position={[0, y + 0.015 + (gap * 0.55) / 2, 0.02]}>
                  <boxGeometry args={[o.width - 0.14, gap * 0.55, o.depth * 0.62]} />
                  <meshStandardMaterial color={productColor} roughness={0.85} />
                </mesh>
              </group>
            );
          })}
        </group>
      );
    }
    case 'checkout':
      return (
        <group>
          <mesh position={[0, (o.height - 0.05) / 2, 0]} castShadow receiveShadow>
            <boxGeometry args={[o.width - 0.08, o.height - 0.05, o.depth - 0.08]} />
            <meshStandardMaterial color={C.fixture} roughness={0.85} />
            <Ink />
          </mesh>
          <mesh position={[0, o.height - 0.025, 0]} castShadow receiveShadow>
            <boxGeometry args={[o.width, 0.05, o.depth]} />
            <meshStandardMaterial color={C.fixtureTop} roughness={0.6} />
            <Ink />
          </mesh>
          {/* the till */}
          <mesh position={[o.width * 0.25, o.height + 0.12, 0]} castShadow>
            <boxGeometry args={[0.35, 0.22, 0.3]} />
            <meshStandardMaterial color="#3c3e42" roughness={0.6} />
          </mesh>
        </group>
      );
    case 'fixture':
    case 'table':
    case 'counter':
      return (
        <group>
          <mesh position={[0, (o.height - 0.05) / 2, 0]} castShadow receiveShadow>
            <boxGeometry args={[o.width - 0.08, o.height - 0.05, o.depth - 0.08]} />
            <meshStandardMaterial color={productColor === C.neutralProduct ? C.fixture : productColor} roughness={0.85} />
            <Ink />
          </mesh>
          <mesh position={[0, o.height - 0.025, 0]} castShadow receiveShadow>
            <boxGeometry args={[o.width, 0.05, o.depth]} />
            <meshStandardMaterial color={C.fixtureTop} roughness={0.6} />
            <Ink />
          </mesh>
        </group>
      );
    default:
      return null;
  }
}

/** Walls under an imported model's shell: invisible, but still clickable and outlined, so they can be selected and edited. */
const SHELL_HIT = new MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });

function WallMesh({ o, openings, selected, hovered, invalid, shell = false }: { o: FloorPlanObject; openings: FloorPlanObject[]; selected: boolean; hovered: boolean; invalid: boolean; shell?: boolean }) {
  const setHover = useEditor.getState().setHover;
  const ghost = useDraw3D(ghostKey(o)) ? useDraw3D.getState().ghost : null; // a key means the current ghost cuts this wall
  const parts = wallParts(o, ghost ? [...openings, ghost] : openings);
  const hole = ghostHole(o, ghost);
  const outline = outlineColor(selected, hovered, invalid);
  return (
    <group
      position={[o.x, 0, o.y]}
      rotation={[0, -rad(o.rotation), 0]}
      onClick={(e) => {
        e.stopPropagation();
        clickSelect('object', o.id, e);
      }}
      onPointerOver={(e) => {
        e.stopPropagation();
        if (!noHover()) setHover(o.id);
      }}
      onPointerOut={() => setHover(null)}
    >
      {parts.map((p, i) => (
        <mesh key={i} position={[(p.a + p.b) / 2, (p.y0 + p.y1) / 2, 0]} castShadow={!shell} receiveShadow={!shell} material={shell ? SHELL_HIT : WALL_MAT} userData={{ occ: true, wall: true }}>
          <boxGeometry args={[p.b - p.a, p.y1 - p.y0, o.depth]} />
          {shell ? outline && <Edges color={outline} lineWidth={OUTLINE_PX} threshold={15} /> : <Ink outline={outline} />}
        </mesh>
      ))}
      {/* invisible but raycastable: the pointer still hits the wall through the preview hole, so the ghost can't flicker off */}
      {hole && (
        <mesh position={[(hole.a + hole.b) / 2, (hole.y0 + hole.y1) / 2, 0]} visible={false} userData={{ wall: true }}>
          <boxGeometry args={[hole.b - hole.a, hole.y1 - hole.y0, o.depth]} />
        </mesh>
      )}
      {selected && parts.map((p, i) => <Halo key={i} w={p.b - p.a} h={p.y1 - p.y0} d={o.depth} position={[(p.a + p.b) / 2, (p.y0 + p.y1) / 2, 0]} />)}
    </group>
  );
}

/** The architectural model's light: a bright sky, a warm ground bounce and one sun for soft shadows (Design, Simulation,
 *  Analysis and New layout all use it, so the model looks the same everywhere). */
export function ModelLights({ W, D }: { W: number; D: number }) {
  const span = Math.max(W, D);
  return (
    <>
      <hemisphereLight args={['#ffffff', '#e6e3dc', 1.7]} />
      <ambientLight intensity={0.55} />
      <directionalLight
        position={[W * 0.7, span * 1.1, D * 0.2]}
        intensity={1.5}
        castShadow
        shadow-radius={4}
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-span}
        shadow-camera-right={span}
        shadow-camera-top={span}
        shadow-camera-bottom={-span}
        shadow-camera-near={1}
        shadow-camera-far={span * 4}
        shadow-bias={-0.0004}
        shadow-normalBias={0.03}
        target-position={[W / 2, 0, D / 2]}
      />
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Scene                                                               */
/* ------------------------------------------------------------------ */
export const StoreScene = memo(function StoreScene({ fp, paletteZones = false }: { fp: FloorPlan; paletteZones?: boolean }) {
  const cats = useProject((s) => s.project.context.categories);
  const layers = useEditor((s) => s.layers);
  const selection = useEditor((s) => s.selection);
  const hoverIds = useEditor((s) => s.hoverIds);
  const showGrid = useEditor((s) => s.grid);
  const W = fp.widthM;
  const D = fp.depthM;
  const span = Math.max(W, D);
  const catColor = useMemo(() => new Map(cats.map((c) => [c.id, c.color])), [cats]);
  const groups = useRef(new Map<string, Group>()).current;
  const drag = useDrag3D(groups);
  const zoneEdit = useZoneEdit3D();
  const tool = useEditor((s) => s.tool);
  const handleZone = layers.zones ? resizableZone(fp.zones, selection, tool) : null;
  const stored = useMemo(() => findInvalidObjectIds(fp.objects, W, D), [fp.objects, W, D]);
  const invalid = drag.previewInvalid ?? stored;
  const openings = useMemo(() => fp.objects.filter((o) => o.visible && ['door', 'entrance', 'exit', 'window'].includes(o.kind)), [fp.objects]);
  const isArch = (o: FloorPlanObject) => ['wall', 'door', 'entrance', 'exit', 'window', 'pillar'].includes(o.kind);
  const seeThrough = useEditor((s) => s.seeThrough);
  const fade = Math.min(wallOpacity(useEditor((s) => s.camera), selection, fp.objects), seeThrough ? SEE_THROUGH_WALLS : 1);
  const shell = !!fp.model3d?.showShell; // the model's own shell is drawn: traced walls become invisible hit boxes
  useEffect(() => setWallFade(fade), [fade]);
  useMarkerFade(fade < 1 ? FADE_MATS : null);

  return (
    <>
      <ModelLights W={W} D={D} />

      {/* ground + floor */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[W / 2, -0.02, D / 2]} receiveShadow>
        <planeGeometry args={[span * 4, span * 4]} />
        {/* unlit paper, so the model sits on the page like a presentation maquette */}
        <meshBasicMaterial color="#f4f4f1" />
      </mesh>
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[W / 2, shell ? -0.01 : 0, D / 2]}
        receiveShadow
        onPointerDown={zoneEdit.onFloorDown}
        onPointerMove={(e) => {
          const ed = useEditor.getState();
          if (ed.tool !== 'zone' || ed.zoneShape !== 'polygon') return;
          const p = e.ray.intersectPlane(FLOOR_PLANE, FLOOR_HIT);
          if (p) useZonePreview.setState({ cursor: snapPt({ x: p.x, y: p.z }, ed.snap), cursorRaw: { x: p.x, y: p.z } });
        }}
        onPointerLeave={() => useZonePreview.getState().cursor && useZonePreview.setState({ cursor: null })}
        onDoubleClick={() => useEditor.getState().tool === 'zone' && useEditor.getState().zoneShape === 'polygon' && finishZoneShape()}
        onClick={(e) => {
          if (e.delta > CLICK_PX || walking() || isDrawTool3D(useEditor.getState().tool)) return; // Draw3D places on its own canvas listener
          useEditor.getState().clearSelection();
        }}
      >
        <planeGeometry args={[W, D]} />
        <meshStandardMaterial color={C.floor} roughness={0.9} />
      </mesh>
      {showGrid && (
        <Grid position={[W / 2, shell ? 0.012 : 0.004, D / 2]} args={[W, D]} cellSize={1} sectionSize={5} cellColor="#e2e0da" sectionColor="#cdcac2" cellThickness={0.6} sectionThickness={1} fadeDistance={200} infiniteGrid={false} />
      )}

      {/* category zone overlays */}
      {layers.zones &&
        fp.zones.map((z) => (
          <ZoneMesh
            key={z.id}
            z={z}
            color={(z.categoryId && catColor.get(z.categoryId)) || (paletteZones ? reviewZoneColour(fp.zones.indexOf(z)) : z.color) || '#8a93a1'}
            selected={selection.kind === 'zone' && selection.ids.includes(z.id)}
            hovered={hoverIds.includes(z.id)}
            onDown={zoneEdit.onZoneDown}
          />
        ))}
      {paletteZones && layers.zones && fp.zones.map((z, i) => {
        const pts = z.polygon ?? [{ x: z.x - z.width / 2, y: z.y - z.depth / 2 }, { x: z.x + z.width / 2, y: z.y + z.depth / 2 }];
        const cx = z.polygon ? pts.reduce((a, q) => a + q.x, 0) / pts.length : z.x;
        const cy = z.polygon ? pts.reduce((a, q) => a + q.y, 0) / pts.length : z.y;
        const c = (z.categoryId && catColor.get(z.categoryId)) || reviewZoneColour(i);
        return (
          <Html key={`lbl-${z.id}`} position={[cx, 0.05, cy]} center zIndexRange={[5, 0]} style={{ pointerEvents: 'none' }}>
            <span className="z3-label" style={{ borderColor: c }}><b style={{ background: c }}>{i + 1}</b>{z.name}</span>
          </Html>
        );
      })}
      {handleZone && <ZoneHandles z={handleZone} size={Math.min(0.45, Math.max(0.18, span / 90))} onDown={zoneEdit.onHandleDown} />}
      <RotateRing3D track={zoneEdit.track} />
      <ZoneDraft />

      {/* walkpaths */}
      {layers.walkpaths &&
        fp.walkpaths.map((w) => (
          <PathLine
            key={w.id}
            w={w}
            selected={selection.kind === 'path' && selection.ids.includes(w.id)}
            editable={tool === 'select' || tool === 'move'}
            handle={Math.min(0.45, Math.max(0.18, span / 90))}
            track={zoneEdit.track}
          />
        ))}
      {tool === 'walkpath' && <WalkpathTool fp={fp} />}

      {/* the imported model's building shell, as drawn in SketchUp (not pickable) */}
      {shell && layers.architecture && fp.model3d && <ModelShell asset={fp.model3d.asset} opacity={fade} />}

      {/* objects */}
      {fp.objects.map((o) => {
        if (!o.visible) return null;
        if (isArch(o) ? !layers.architecture : !layers.fixtures) return null;
        const sel = selection.kind === 'object' && selection.ids.includes(o.id);
        const hov = hoverIds.includes(o.id);
        if (o.kind === 'wall') return <WallMesh key={o.id} o={o} openings={openings} selected={sel} hovered={hov && !sel} invalid={invalid.has(o.id)} shell={shell} />;
        const catId = layers.categoryColours ? fixtureZone(o, fp.zones)?.categoryId : null;
        const zc = catId && catColor.get(catId);
        const pc = zc ? tintToward(zc, '#ffffff', FIXTURE_TINT_3D) : C.neutralProduct;
        const idle = layers.zones && fp.zones.length > 0 && FIXTURE_KINDS.includes(o.kind) && !fixtureZone(o, fp.zones);
        return <RenderObject key={o.id} o={o} productColor={pc} selected={sel} hovered={hov && !sel} invalid={invalid.has(o.id)} idle={idle} groups={groups} onDown={drag.onPointerDown} />;
      })}

    </>
  );
});

/** The see-through copy of what a place tool would add (T6). Kept mounted (hidden) so its material clones are reused, not leaked. */
function PlaceGhost() {
  const g = useDraw3D((s) => s.ghost);
  const last = useRef(g);
  if (g) last.current = g;
  const ref = useRef<Group>(null);
  useLayoutEffect(() => void (ref.current && ghostify(ref.current)));
  const o = last.current;
  if (!o) return null;
  return (
    <group ref={ref} visible={!!g} position={[o.x, 0, o.y]} rotation={[0, -rad(o.rotation), 0]}>
      <Body o={o} productColor={C.neutralProduct} />
    </group>
  );
}

function CameraRig({ W, D, refit = false }: { W: number; D: number; /** Fit again whenever the view is resized (a read-only look, where nobody has moved the camera yet). */ refit?: boolean }) {
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const controls = useThree((s) => s.controls) as unknown as { target: { set: (...a: number[]) => void }; update: () => void } | null;
  const preset = useEditor((s) => s.cameraPreset);
  const mode = useEditor((s) => s.camera);

  useEffect(() => {
    const cx = W / 2;
    const cz = D / 2;
    const span = Math.max(W, D);
    const ortho = (camera as OrthoCam).isOrthographicCamera;
    let { position: pos, target, zoom } = isoPose(W, D, size, ortho);
    if (preset.name === 'top') {
      pos = [cx, span * 1.8, cz + 0.001];
      target = [cx, 0, cz]; // the iso target can sit off-centre (perspective fit); top-down looks straight down at the centre
      zoom = Math.min(size.width / (W * 1.35), size.height / (D * 1.35));
    }
    if (preset.name === 'eye') {
      // eye 1.6 m up, looking slightly down; the target sits just ahead so a drag turns the head instead of orbiting the room
      pos = [cx, 1.6, D - 0.6];
      target = [cx, 1.6 - 0.05, D - 0.6 - 0.2];
      zoom = Math.min(size.width / (W * 1.35), size.height / (D * 1.7));
    }
    camera.position.set(...pos);
    if (ortho) {
      const oc = camera as OrthoCam;
      oc.zoom = zoom;
      oc.updateProjectionMatrix();
    }
    controls?.target.set(...target);
    controls?.update();
    // size is left out on purpose: a window resize must not reset the user's view
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset.nonce, mode, camera, controls, W, D, refit ? `${size.width}x${size.height}` : '']);
  return null;
}

/** Turn, zoom or fit the view from buttons outside the canvas: send `view3d(action)`. */
export type View3DAction = 'left' | 'right' | 'in' | 'out' | 'fit';
export const view3d = (action: View3DAction) => window.dispatchEvent(new CustomEvent('retailtwin:view3d', { detail: action }));

function ViewButtons({ W, D }: { W: number; D: number }) {
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const controls = useThree((s) => s.controls) as unknown as { target: Vector3; update: () => void } | null;
  useEffect(() => {
    const on = (e: Event) => {
      const a = (e as CustomEvent<View3DAction>).detail;
      if (!controls) return;
      const ortho = (camera as OrthoCam).isOrthographicCamera;
      if (a === 'fit') {
        const p = isoPose(W, D, size, ortho);
        camera.position.set(...p.position);
        controls.target.set(...p.target);
        if (ortho) { (camera as OrthoCam).zoom = p.zoom; (camera as OrthoCam).updateProjectionMatrix(); }
      } else if (a === 'left' || a === 'right') {
        // Turn the camera a quarter-ish step around the point it looks at.
        const off = camera.position.clone().sub(controls.target);
        off.applyAxisAngle(new Vector3(0, 1, 0), (a === 'left' ? 1 : -1) * Math.PI / 8);
        camera.position.copy(controls.target).add(off);
      } else {
        const f = a === 'in' ? 0.8 : 1.25;
        if (ortho) { (camera as OrthoCam).zoom /= f; (camera as OrthoCam).updateProjectionMatrix(); }
        else camera.position.copy(controls.target).add(camera.position.clone().sub(controls.target).multiplyScalar(f));
      }
      controls.update();
    };
    window.addEventListener('retailtwin:view3d', on);
    return () => window.removeEventListener('retailtwin:view3d', on);
  }, [camera, controls, size, W, D]);
  return null;
}

/** Raycasting only against this layer, which nothing is on: no object can be clicked, picked up or turned. */
const NO_PICK_LAYER = 31;

/**
 * The project's store in 3D; `plan` shows another plan instead (a plan still being checked, not yet saved).
 * `readOnly` is for looking only: orbit and zoom work, but nothing can be selected, moved, turned or drawn.
 */
export function Scene3D({ plan, readOnly = false, paletteZones = false, dragPan = false }: { plan?: FloorPlan; readOnly?: boolean; /** Zones in the 2D review palette, numbered and named, so the 3D matches the plan. */ paletteZones?: boolean; /** With paletteZones: a drag pans (hand tool) instead of turning the view. */ dragPan?: boolean } = {}) {
  const stored = useProject((s) => s.project.floorPlan);
  const fp = plan ?? stored;
  const camera = useEditor((s) => s.camera);
  const editorTool = useEditor((s) => s.tool);
  const tool = readOnly ? 'select' : editorTool;
  const draw = isDrawTool3D(tool);
  const placing = draw || tool === 'zone' || tool === 'walkpath';
  // A selection left over from Design would show its handles (the turn ring) here: drop it while looking.
  useEffect(() => { if (readOnly) useEditor.getState().clearSelection(); }, [readOnly]);
  const eye = useEditor((s) => s.cameraPreset.name === 'eye');
  return (
    <Canvas shadows="soft" flat dpr={[1, 2]} gl={{ antialias: true, stencil: true }} onCreated={({ raycaster }) => { if (readOnly) raycaster.layers.set(NO_PICK_LAYER); }} onPointerMissed={() => !walking() && !isDrawTool3D(useEditor.getState().tool) && useEditor.getState().clearSelection()} style={{ background: '#f4f4f1', cursor: placing ? 'crosshair' : undefined }}>
      {camera === 'perspective' ? (
        <PerspectiveCamera makeDefault fov={ISO_FOV} near={0.1} far={600} position={[20, 18, 28]} />
      ) : (
        <OrthographicCamera makeDefault near={-300} far={600} position={[20, 18, 28]} zoom={30} />
      )}
      <OrbitControls makeDefault mouseButtons={paletteZones ? (dragPan ? PAN_BUTTONS : ORBIT_BUTTONS) : orbitButtons(tool)} screenSpacePanning={paletteZones || tool === 'pan'} enableDamping dampingFactor={0.12} maxPolarAngle={eye ? Math.PI * 0.85 : Math.PI / 2.02} minPolarAngle={eye ? Math.PI * 0.15 : 0} minDistance={eye ? 0 : 2} maxDistance={140} enableZoom={!eye} enablePan={!eye} rotateSpeed={eye ? 0.4 : 1} target={[fp.widthM / 2, 0, fp.depthM / 2]} />
      <CameraRig W={fp.widthM} D={fp.depthM} refit={readOnly && paletteZones} />
      {paletteZones && <ViewButtons W={fp.widthM} D={fp.depthM} />}
      <Walker />
      <ModelAssetContext.Provider value={fp.model3d?.asset}><StoreScene fp={fp} paletteZones={paletteZones} /></ModelAssetContext.Provider>
      <DimLabels3D W={fp.widthM} D={fp.depthM} />
      {draw && <DrawTool3D tool={tool} />}
      {draw && tool !== 'wall' && <PlaceGhost />}
    </Canvas>
  );
}
