import { useThree, type ThreeEvent } from '@react-three/fiber';
import { Grid, Line } from '@react-three/drei';
import { useEffect, useMemo, useRef } from 'react';
import { DataTexture, MeshBasicMaterial, NearestFilter, NotEqualStencilFunc, Raycaster, ReplaceStencilOp, RGBAFormat, SRGBColorSpace, Vector2, type Mesh, type Object3D } from 'three';
import { create } from 'zustand';
import type { Pt } from '../domain/geometry';
import { canPick, pickPoint, TILE, tileCentre, tileMapFor, tileOf, tileState, type PlanLike, type TileMap } from '../domain/tiles';
import type { Walkpath, WalkpathMode } from '../domain/types';
import { useEditor } from '../store/editorStore';
import { useProject } from '../store/projectStore';
import { addDraftPoint, finishWalkpath, insertPathNodeAt, movePathNode, removePathNode } from './actions';
import { CLICK_PX, floorPt } from './Drag3D';
import { HOVER_TILE_OPACITY, hoverTileColor, PATH_COLOR, PATH_WIDTH_3D } from './highlightStyle';
import { pointerPlan } from './Draw3D';
import { blockedPress } from './occlusion';

/* ------------------------------------------------------------------ */
/* Pure helpers (unit-testable)                                        */
/* ------------------------------------------------------------------ */
/** Pointer travel (client px, down to up) at or below which a walkpath press is a click; more was an orbit (PLAN-5 C2). */
export const WALK_CLICK_PX = 4;
export const isWalkClick = (dx: number, dy: number) => Math.hypot(dx, dy) <= WALK_CLICK_PX;

/** A walkpath click in 3D: add the point; a second click on the last point's tile finishes the path (G2). */
export function walkClick(raw: Pt, finish = finishWalkpath) {
  const r = addDraftPoint(raw);
  if (r === 'repeat') finish();
  return r;
}

/** RGBA texels, one per tile, red where occupied. Rows are flipped: texture row 0 lies at the plane's max plan y. */
export function tintData(m: TileMap): Uint8Array {
  const d = new Uint8Array(m.cols * m.rows * 4);
  for (let j = 0; j < m.rows; j++)
    for (let i = 0; i < m.cols; i++) {
      if (m.state[j * m.cols + i] !== 1) continue;
      d.set([192, 57, 43, 90], ((m.rows - 1 - j) * m.cols + i) * 4);
    }
  return d;
}

/** One flat hit strip per segment: its midpoint, length and plan angle (radians). */
export const segmentStrips = (nodes: Pt[]) =>
  nodes.slice(1).map((b, k) => {
    const a = nodes[k];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, len: Math.hypot(b.x - a.x, b.y - a.y), angle: Math.atan2(b.y - a.y, b.x - a.x) };
  });

/** The draft preview's points: the extended path's end, the draft, then the hovered tile centre. */
export const draftPoints = (draft: Pt[], ext: Pick<Walkpath, 'nodes'> | undefined, hover: Pt | null): Pt[] => [
  ...(ext ? ext.nodes.slice(-1) : []),
  ...draft,
  ...(hover ? [hover] : []),
];

/** Where a dragged node would land (the path's mode decides what is pickable); a refused tile previews the raw point. */
export function previewNode(id: string, raw: Pt): { p: Pt; ok: boolean } {
  const fp = useProject.getState().project.floorPlan;
  const w = fp.walkpaths.find((q) => q.id === id);
  const p = w && pickPoint(raw, fp, w.mode, useEditor.getState().snap);
  return p ? { p, ok: true } : { p: raw, ok: false };
}

/** The hovered tile's centre under plan point `p`; null off the tile map. */
export function hoverCentre(p: Pt | null, plan: PlanLike): Pt | null {
  const t = p && tileOf(p);
  return t && tileState(t, plan) !== null ? tileCentre(t) : null;
}

/** The hovered tile's fill for the current path type: null (hidden) with no tile or an unpickable one. */
export const hoverTileFill = (c: Pt | null, plan: PlanLike, mode: WalkpathMode) => (c ? hoverTileColor(mode, canPick(tileOf(c), plan, mode)) : null);

/** A path line's look: always its type colour; selection only widens it. */
export const pathLineStyle = (mode: WalkpathMode, selected: boolean) => ({ color: PATH_COLOR[mode], lineWidth: selected ? PATH_WIDTH_3D.selected : PATH_WIDTH_3D.normal });

/** A path's corridor band (C2): its width along its nodes, in the type colour at the 2D opacity, over zone tints and under the line. */
const BAND_OPACITY = 0.1; // as the 2D corridor
export const pathBand = (w: Pick<Walkpath, 'mode' | 'width' | 'nodes'>) => ({ color: PATH_COLOR[w.mode], opacity: BAND_OPACITY, width: w.width, y: 0.014, strips: segmentStrips(w.nodes), discs: w.nodes });

// One material per type. The stencil lets each pixel take the band once, so the round joins (strip + disc overlaps) don't darken.
const BAND_MAT = Object.fromEntries(
  (Object.keys(PATH_COLOR) as WalkpathMode[]).map((m) => [m, new MeshBasicMaterial({ color: PATH_COLOR[m], transparent: true, opacity: BAND_OPACITY, depthWrite: false, stencilWrite: true, stencilRef: 1, stencilFunc: NotEqualStencilFunc, stencilZPass: ReplaceStencilOp })]),
) as Record<WalkpathMode, MeshBasicMaterial>;

/** Hovered tile centre in Walkpath mode; set only when the tile changes. */
const useWalkHover = create<{ c: Pt | null }>(() => ({ c: null }));
/** Node-drag preview (no project writes until the drop). */
const usePathPreview = create<{ id: string | null; index: number; p: Pt; ok: boolean }>(() => ({ id: null, index: -1, p: { x: 0, y: 0 }, ok: true }));

/* ------------------------------------------------------------------ */
/* Walkpath tool: tile overlay, picking, draft preview (T3)           */
/* ------------------------------------------------------------------ */
const noRay = () => null;

export function WalkpathTool({ fp }: { fp: PlanLike }) {
  const get = useThree((s) => s.get);
  const map = tileMapFor(fp);
  const W = map.cols * TILE;
  const D = map.rows * TILE;

  // Picking listens on the canvas (not on meshes) so a gondola or wall never takes the click and orbit stays on.
  useEffect(() => {
    const el = get().gl.domElement;
    const caster = new Raycaster();
    const ndc = new Vector2();
    let down: { x: number; y: number } | null = null;
    const at = (ev: PointerEvent) => {
      const r = el.getBoundingClientRect();
      ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
      const { camera, scene } = get();
      caster.setFromCamera(ndc, camera);
      const walls: Object3D[] = [];
      scene.traverse((o) => o.userData.wall && walls.push(o));
      return pointerPlan(caster, walls); // P7: a wall face aims at the tile at its foot, as the Wall and place tools do
    };
    const onDown = (ev: PointerEvent) => void (down = ev.button === 0 ? { x: ev.clientX, y: ev.clientY } : null);
    const onMove = (ev: PointerEvent) => {
      const c = hoverCentre(at(ev), useProject.getState().project.floorPlan);
      const s = useWalkHover.getState();
      if (c?.x !== s.c?.x || c?.y !== s.c?.y) useWalkHover.setState({ c });
    };
    const onUp = (ev: PointerEvent) => {
      const d = down;
      down = null;
      if (!d || ev.button !== 0 || !isWalkClick(ev.clientX - d.x, ev.clientY - d.y)) return;
      const p = at(ev);
      // finish after this click's R3F handlers run, or the floor / missed handler sees Select and clears the new selection
      if (p) walkClick(p, () => setTimeout(finishWalkpath));
    };
    const onLeave = () => useWalkHover.setState({ c: null });
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointerleave', onLeave);
    return () => {
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointerleave', onLeave);
      useWalkHover.setState({ c: null });
    };
  }, [get]);

  const tex = useMemo(() => {
    const t = new DataTexture(tintData(map), map.cols, map.rows, RGBAFormat);
    t.magFilter = t.minFilter = NearestFilter;
    t.colorSpace = SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  }, [map]);
  useEffect(() => () => tex.dispose(), [tex]);

  if (!map.cols || !map.rows) return null;
  return (
    <>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[W / 2, 0.006, D / 2]} raycast={noRay}>
        <planeGeometry args={[W, D]} />
        <meshBasicMaterial map={tex} transparent depthWrite={false} />
      </mesh>
      <Grid position={[W / 2, 0.008, D / 2]} args={[W, D]} cellSize={TILE} sectionSize={TILE} cellColor="#9c968b" sectionColor="#9c968b" cellThickness={0.6} sectionThickness={0.6} fadeDistance={45} fadeStrength={1.5} infiniteGrid={false} raycast={noRay} />
      <HoverTile />
      <DraftPreview />
    </>
  );
}

/** The hovered tile: one quad updated through a ref, so pointer moves and path type changes cause no React render. Hidden by solids in front (C1). */
function HoverTile() {
  const ref = useRef<Mesh>(null);
  useEffect(() => {
    const apply = () => {
      const m = ref.current;
      if (!m) return;
      const { c } = useWalkHover.getState();
      const fill = hoverTileFill(c, useProject.getState().project.floorPlan, useEditor.getState().pathMode);
      m.visible = !!fill;
      if (c && fill) {
        m.position.set(c.x, 0.01, c.y);
        (m.material as MeshBasicMaterial).color.set(fill);
      }
    };
    apply();
    const offs = [useWalkHover.subscribe(apply), useEditor.subscribe((s, p) => s.pathMode !== p.pathMode && apply()), useProject.subscribe(apply)];
    return () => offs.forEach((off) => off());
  }, []);
  return (
    <mesh ref={ref} rotation={[-Math.PI / 2, 0, 0]} visible={false} raycast={noRay} renderOrder={20} userData={{ marker: true }}>
      <planeGeometry args={[TILE, TILE]} />
      <meshBasicMaterial transparent opacity={HOVER_TILE_OPACITY} depthWrite={false} />
    </mesh>
  );
}

/** Draft line and points to the hovered tile centre, drawn like 2D (dashed, pathMode colour). */
function DraftPreview() {
  const draft = useEditor((s) => s.draftPath);
  const mode = useEditor((s) => s.pathMode);
  const extId = useEditor((s) => s.extendPathId);
  const ext = useProject((s) => (extId ? s.project.floorPlan.walkpaths.find((w) => w.id === extId) : undefined));
  const active = draft.length > 0 || !!ext;
  const hover = useWalkHover((s) => (active ? s.c : null));
  const pts = draftPoints(draft, ext, hover);
  return (
    <>
      {pts.length > 1 && <Line points={pts.map((n) => [n.x, 0.06, n.y] as [number, number, number])} color={PATH_COLOR[mode]} lineWidth={2} dashed dashSize={0.3} gapSize={0.2} raycast={noRay} />}
      {draft.map((n, i) => (
        <mesh key={i} rotation={[-Math.PI / 2, 0, 0]} position={[n.x, 0.06, n.y]} raycast={noRay}>
          <circleGeometry args={[0.12, 20]} />
          <meshBasicMaterial color={PATH_COLOR[mode]} />
        </mesh>
      ))}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Paths: line, hit strips and node handles (T4)                       */
/* ------------------------------------------------------------------ */
type Track = (e: ThreeEvent<PointerEvent>, onMove: (p: Pt) => void, end: (commit: boolean, active: boolean) => void) => void;

/**
 * A walkpath line (the plain drei Line when not selected). With Select/Move each segment has an invisible hit
 * strip (click selects, double-click inserts a node); the selected path shows disc handles (drag moves a node
 * tile to tile, double-click removes one). Each edit is one shared action, so one undo step.
 */
export function PathLine({ w, selected, editable, handle, track }: { w: Walkpath; selected: boolean; editable: boolean; handle: number; track: Track }) {
  const pv = usePathPreview((s) => (s.id === w.id ? s : null));
  const nodes = pv ? w.nodes.map((n, i) => (i === pv.index ? pv.p : n)) : w.nodes;
  const col = PATH_COLOR[w.mode];
  const band = pathBand({ ...w, nodes });
  return (
    <>
      {band.strips.map((s, k) => (
        <group key={`b${k}`} position={[s.x, band.y, s.y]} rotation={[0, -s.angle, 0]}>
          <mesh rotation={[-Math.PI / 2, 0, 0]} material={BAND_MAT[w.mode]} renderOrder={1} raycast={noRay}>
            <planeGeometry args={[s.len, band.width]} />
          </mesh>
        </group>
      ))}
      {band.discs.map((n, k) => (
        <mesh key={`d${k}`} position={[n.x, band.y, n.y]} rotation={[-Math.PI / 2, 0, 0]} material={BAND_MAT[w.mode]} renderOrder={1} raycast={noRay}>
          <circleGeometry args={[band.width / 2, 32]} />
        </mesh>
      ))}
      <Line points={nodes.map((n) => [n.x, 0.05, n.y] as [number, number, number])} {...pathLineStyle(w.mode, selected)} dashed={w.mode !== 'blocked'} dashSize={0.4} gapSize={0.25} />
      {editable &&
        segmentStrips(w.nodes).map((s, k) => (
          <group key={k} position={[s.x, 0.05, s.y]} rotation={[0, -s.angle, 0]}>
            <mesh
              rotation={[-Math.PI / 2, 0, 0]}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                if (e.delta > CLICK_PX) return;
                const { selection: cur, select } = useEditor.getState();
                const ids = e.shiftKey && cur.kind === 'path' ? (cur.ids.includes(w.id) ? cur.ids.filter((i) => i !== w.id) : [...cur.ids, w.id]) : [w.id];
                select({ kind: 'path', ids });
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                const cur = useEditor.getState().selection;
                const p = floorPt(e.ray);
                if (p && cur.kind === 'path' && cur.ids.includes(w.id)) insertPathNodeAt(w.id, p);
              }}
            >
              <planeGeometry args={[s.len, 0.4]} />
              <meshBasicMaterial transparent opacity={0} depthWrite={false} />
            </mesh>
          </group>
        ))}
      {editable &&
        selected &&
        nodes.map((n, i) => (
          <group key={i} position={[n.x, 0.06, n.y]} rotation={[-Math.PI / 2, 0, 0]} userData={{ marker: true }}>
            <mesh
              renderOrder={10}
              onPointerDown={(e) => {
                if (e.button !== 0 || blockedPress(e)) return;
                const grab = floorPt(e.ray);
                if (!grab) return;
                const off = { x: w.nodes[i].x - grab.x, y: w.nodes[i].y - grab.y };
                let raw: Pt | null = null;
                track(
                  e,
                  (p) => {
                    raw = { x: p.x + off.x, y: p.y + off.y };
                    const next = previewNode(w.id, raw);
                    const s = usePathPreview.getState();
                    if (s.id !== w.id || next.ok !== s.ok || next.p.x !== s.p.x || next.p.y !== s.p.y) usePathPreview.setState({ id: w.id, index: i, ...next });
                  },
                  (commit, active) => {
                    if (commit && active && raw) movePathNode(w.id, i, raw); // refused: nothing changes, the handle snaps back
                    usePathPreview.setState({ id: null, index: -1 });
                  },
                );
              }}
              onClick={(e) => e.stopPropagation()}
              onDoubleClick={(e) => {
                e.stopPropagation();
                removePathNode(w.id, i);
              }}
            >
              <circleGeometry args={[handle / 2, 24]} />
              <meshBasicMaterial color={pv?.index === i && !pv.ok ? PATH_COLOR.blocked : col} depthWrite={false} transparent />
            </mesh>
            <mesh renderOrder={11} raycast={noRay}>
              <circleGeometry args={[handle / 3, 24]} />
              <meshBasicMaterial color="#ffffff" depthWrite={false} transparent />
            </mesh>
          </group>
        ))}
    </>
  );
}
