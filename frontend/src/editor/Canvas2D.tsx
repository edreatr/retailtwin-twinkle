import Konva from 'konva';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Circle, Ellipse, Group, Image as KImage, Label, Layer, Line, Rect, Shape, Stage, Tag, Text, Transformer } from 'react-konva';
import { clamp, dist, findInvalidObjectIds, fixtureZone, pointInZone, type Pt } from '../domain/geometry';
import { openingLabel, placeLabels } from '../domain/labelLayout';
import { innerPoint } from '../domain/zoneLabel';
import { boxOf, snapBox, snapCtx, snapPoint, zoneBox, type Guide } from '../domain/snap';
import { OFF_WALL_KINDS, clampPoint, footprint, insideShift, unionBox, wallClearShift } from '../domain/bounds';
import type { FloorPlanObject, Walkpath, Zone } from '../domain/types';
import { useEditor, type Tool } from '../store/editorStore';
import { useProject } from '../store/projectStore';
import { snapWallPoint, wallClickPoint, wallEnd } from './wallDraw';
import { addZoneCorner, addZoneShape, finishZoneShape, copyMoved, OPENING_KINDS, openingOnWall, patchObjects, addDraftPoint, addWall, finishWalkpath, insertPathNodeAt, moveObjects, moveZones, movePathNode, patchObjectsEach, placeObject, placement, removePathNode, useWallChain, wallClick } from './actions';
import { CATALOGUE, FIXTURE_KINDS } from '../domain/catalogue';
import { closesOutline, polygonArea } from '../domain/zoneShape';
import { zoneLabelSpot } from '../domain/zoneLabel';
import { GONDOLA_SIZES } from '../domain/gondola';
import { canPick, tileCentre, tileMapFor, tileOf, tileState, TILE } from '../domain/tiles';
import { drawGondola2d } from './gondola2d';
import { tileLineRange, tilesVisible, tintPixels } from './tileOverlay';
import { create } from 'zustand';
import { gridStep, PPM } from './viewTransform';
import { HALO_2D, hoverTileColor, HOVER_TILE_OPACITY, INVALID_COLOR, OUTLINE_PX, PATH_COLOR, PATH_WIDTH_2D, SEL_COLOR } from './highlightStyle';

const MIN_ZOOM = 0.03;

export const pathWidth2d = (sel: boolean) => (sel ? PATH_WIDTH_2D.selected : PATH_WIDTH_2D.normal);
/** Object outline: invalid wins, then selected/hovered, else the kind's stroke. */
export const objectLook = (sel: boolean, hov: boolean, bad: boolean, kindStroke: string) => ({
  stroke: bad ? INVALID_COLOR : sel || hov ? SEL_COLOR : kindStroke,
  strokeWidth: sel || hov ? OUTLINE_PX : bad ? 2 : 1,
});
/** One rectangle per object (centre-offset, rotated like the object Rect), filled once so a single shadow makes the halo. */
export function drawHalo(ctx: Konva.Context, shape: Konva.Shape, objs: Pick<FloorPlanObject, 'x' | 'y' | 'width' | 'depth' | 'rotation'>[]) {
  ctx.beginPath();
  for (const o of objs) {
    ctx.save();
    ctx.translate(o.x * PPM, o.y * PPM);
    ctx.rotate((o.rotation * Math.PI) / 180);
    ctx.rect((-o.width * PPM) / 2, (-o.depth * PPM) / 2, o.width * PPM, o.depth * PPM);
    ctx.restore();
  }
  ctx.fillStrokeShape(shape);
}

export { PPM } from './viewTransform';

export const useCursor = create<{ pt: Pt | null; set: (p: Pt | null) => void }>((set) => ({ pt: null, set: (pt) => set({ pt }) }));

const PLACE_TOOLS: Tool[] = ['entrance', 'door', 'window', 'shelf', 'gondola', 'table', 'checkout', 'pillar'];
/** Konva drag threshold: a still click never starts a drag (G12). */
export const DRAG_DISTANCE = 3;
/** Pan and Move/Select drag the stage; only Move/Select edit (drag objects, zones, path handles). Pan edits nothing (B1). */
export const toolCaps = (tool: Tool) => ({ stageDrag: ['select', 'move', 'pan'].includes(tool), edit: tool === 'select' || tool === 'move' });
/** Measure label: plain bold text, no box (D3). */
export const measureLabelProps = (m: { a: Pt; b: Pt }, inv: number, fs: number) => ({
  x: ((m.a.x + m.b.x) / 2) * PPM + 10 * inv,
  y: ((m.a.y + m.b.y) / 2) * PPM - 14 * inv,
  text: `${dist(m.a, m.b).toFixed(2)} m`,
  fontSize: fs * 1.05,
  fill: '#4a4f57',
  fontStyle: 'bold',
});

function useImage(src: string | undefined) {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  useEffect(() => {
    if (!src) return setImg(null);
    const i = new window.Image();
    i.onload = () => setImg(i);
    i.src = src;
  }, [src]);
  return img;
}

const KIND_STYLE: Record<string, { fill: string; stroke: string }> = {
  wall: { fill: '#2b303b', stroke: '#2b303b' },
  pillar: { fill: '#5b6270', stroke: '#3b4250' },
  window: { fill: '#a9d2ea', stroke: '#5a9cc2' },
  door: { fill: '#c9a77c', stroke: '#8a6f4f' },
  entrance: { fill: '#2fa36b', stroke: '#1f8a5b' },
  exit: { fill: '#e0a23a', stroke: '#b7791f' },
  shelf: { fill: '#cfd5de', stroke: '#8a93a1' },
  gondola: { fill: '#cfd5de', stroke: '#8a93a1' },
  fixture: { fill: '#e3e6eb', stroke: '#8a93a1' },
  table: { fill: '#e3e6eb', stroke: '#8a93a1' },
  counter: { fill: '#e3e6eb', stroke: '#8a93a1' },
  checkout: { fill: '#f3e3c3', stroke: '#9a6b1f' },
};

export function Canvas2D() {
  const fp = useProject((s) => s.project.floorPlan);
  const cats = useProject((s) => s.project.context.categories);
  const ed = useEditor();
  const { tool, selection, layers, snap, grid, view2d: view, setView2d: setView } = ed;

  const wrapRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<Konva.Stage>(null);
  const trRef = useRef<Konva.Transformer>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [drag, setDragState] = useState<{ a: Pt; b: Pt } | null>(null);
  const dragRef = useRef<{ a: Pt; b: Pt } | null>(null);
  const setDrag = (d: { a: Pt; b: Pt } | null) => {
    dragRef.current = d;
    setDragState(d);
  };
  /** Last walkpath click landed on the previous node: only then does a double-click finish the path (R4). */
  const repeatClick = useRef(false);
  const [measure, setMeasure] = useState<{ a: Pt; b: Pt } | null>(null);
  useEffect(() => { if (tool !== 'measure') setMeasure(null); }, [tool]); // a measurement goes when the ruler is put away
  const [cursorPt, setCursorPt] = useState<Pt | null>(null);
  /** Live snap feedback while dragging: guide lines and locked grid corners (cleared on drag end). */
  const [snapFx, setSnapFx] = useState<{ guides: Guide[]; corners: Pt[]; centre?: Pt } | null>(null);
  /** Alt / Option held (copy on drop), and what is being dragged (for the outline left at the original spot). */
  const [altHeld, setAltHeld] = useState(false);
  const [dragging, setDragging] = useState<{ kind: 'object' | 'zone'; ids: string[] } | null>(null);
  const wallChain = useWallChain();
  const shiftRef = useRef(false);
  /** Press-drag-release already made a wall: the click that follows must not start a chain. */
  const dragged = useRef(false);

  const tileMap = useMemo(() => (tool === 'walkpath' ? tileMapFor(fp) : null), [tool, fp.objects, fp.widthM, fp.depthM]);
  const tintCanvas = useMemo(() => {
    if (!tileMap || !tileMap.cols || !tileMap.rows || typeof document === 'undefined') return null;
    const c = document.createElement('canvas');
    c.width = tileMap.cols;
    c.height = tileMap.rows;
    c.getContext('2d')!.putImageData(new ImageData(tintPixels(tileMap), tileMap.cols, tileMap.rows), 0, 0);
    return c;
  }, [tileMap]);

  const catColor = useMemo(() => new Map(cats.map((c) => [c.id, c.color])), [cats]);
  const invalid = useMemo(() => findInvalidObjectIds(fp.objects, fp.widthM, fp.depthM), [fp.objects, fp.widthM, fp.depthM]);
  const underlayImg = useImage(fp.underlay?.dataUrl);

  // Resize observer
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  // Render at the measured device-pixel size (PLAN-2D-r2 §3.1): DPR (or devicePixelContentBoxSize) × pinch zoom, capped for Safari
  useEffect(() => {
    const el = wrapRef.current!;
    let mq: MediaQueryList;
    let measured: number | null = null; // device px per CSS px from devicePixelContentBoxSize (Chrome/Firefox); includes page zoom
    // Scene canvases only; the hit canvas stays at Konva's default ratio of 1 (it is never shown).
    const sync = () => {
      const want = (measured ?? devicePixelRatio) * (visualViewport?.scale ?? 1);
      const r = Math.min(want, Math.sqrt(16_777_216 / Math.max(1, el.clientWidth * el.clientHeight))); // Safari's max canvas area
      if (Konva.pixelRatio !== r) {
        Konva.pixelRatio = r;
        stageRef.current?.getLayers().forEach((l) => {
          l.getCanvas().setPixelRatio(r);
          l.batchDraw();
        });
      }
      if (mq.matches) return;
      mq.removeEventListener('change', sync);
      arm();
    };
    const arm = () => {
      mq = matchMedia(`(resolution: ${devicePixelRatio}dppx)`);
      mq.addEventListener('change', sync);
    };
    arm();
    let ro: ResizeObserver | undefined;
    if (typeof ResizeObserverEntry !== 'undefined' && 'devicePixelContentBoxSize' in ResizeObserverEntry.prototype) {
      ro = new ResizeObserver(([e]) => {
        if (e.contentRect.width > 0) measured = e.devicePixelContentBoxSize[0].inlineSize / e.contentRect.width;
        sync();
      });
      ro.observe(el, { box: 'device-pixel-content-box' });
    }
    sync(); // the page may have changed screens before this mounted
    window.addEventListener('resize', sync); // browser zoom also fires resize; some engines skip the media event
    visualViewport?.addEventListener('resize', sync); // pinch-zoom
    return () => {
      mq.removeEventListener('change', sync);
      window.removeEventListener('resize', sync);
      visualViewport?.removeEventListener('resize', sync);
      ro?.disconnect();
    };
  }, []);

  // Fit to view on mount, on request, and when plan size changes
  const sized = size.w > 0 && size.h > 0;
  useEffect(() => {
    if (!sized) return;
    // Clear of the overlays: the toolbars and the plan notices along the top, the scale bar and legend at the bottom.
    // No lower zoom limit that stops a large store (an 80 m mall unit) from fitting.
    const top = 112, bottom = 72, side = 70;
    const s = Math.min((size.w - 2 * side) / (fp.widthM * PPM), (size.h - top - bottom) / (fp.depthM * PPM));
    const scale = clamp(s, MIN_ZOOM, 6);
    setView({ scale, x: (size.w - fp.widthM * PPM * scale) / 2, y: top + (size.h - top - bottom - fp.depthM * PPM * scale) / 2 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ed.fitNonce, fp.widthM, fp.depthM, sized]);

  // Transformer follows selection (select tool only)
  const selKey = selection.ids.join(',');
  useEffect(() => {
    const tr = trRef.current;
    const stage = stageRef.current;
    if (!tr || !stage) return;
    if (tool !== 'select' || selection.kind === 'path') return void tr.nodes([]);
    const nodes = selection.ids
      .map((id) => stage.findOne<Konva.Rect>('#' + CSS.escape(id)))
      .filter((n): n is Konva.Rect => !!n && n.draggable() && !fp.zones.find((z) => z.id === n.id())?.polygon); // polygon zones: move only, no resize handles
    tr.nodes(nodes);
    tr.getLayer()?.batchDraw();
  }, [selKey, selection.kind, tool, fp.objects, fp.zones]);

  const worldPt = (): Pt | null => {
    const st = stageRef.current;
    const p = st?.getPointerPosition();
    if (!st || !p) return null;
    return { x: (p.x - view.x) / view.scale / PPM, y: (p.y - view.y) / view.scale / PPM };
  };
  // Magnetic snapping (domain/snap.ts): within ~10 screen px (under half a grid cell), edges, centres and points lock
  // onto the visible grid or line up with other objects, zones and the plan edge. Snap off = free movement.
  const minorStep = gridStep(view).minor;
  const cornerGrid = { stepM: minorStep, radiusM: Math.min(10 / (view.scale * PPM), minorStep * 0.45) };
  const ctxFor = (exclude?: Set<string>) => snapCtx(fp, cornerGrid.stepM, cornerGrid.radiusM, exclude);
  const pointSnap = (p: Pt, fineM?: number) => (snap ? snapPoint(p, ctxFor(), fineM) : null);
  const snapPt = (p: Pt): Pt => pointSnap(p)?.pt ?? p;
  const measurePt = (p: Pt): Pt => pointSnap(p, 0)?.pt ?? p;

  const interactive = toolCaps(tool).edit;
  const pathTool = interactive || tool === 'walkpath'; // path lines and nodes respond in these tools
  const extending = ed.extendPathId ? fp.walkpaths.find((w) => w.id === ed.extendPathId) : undefined;
  const objVisible = (o: FloorPlanObject) =>
    o.visible && (['wall', 'door', 'entrance', 'exit', 'window', 'pillar'].includes(o.kind) ? layers.architecture : layers.fixtures);

  /* ---------------- Pointer handling ---------------- */
  const onWheel = (e: Konva.KonvaEventObject<WheelEvent>) => {
    e.evt.preventDefault();
    const st = stageRef.current!;
    const p = st.getPointerPosition()!;
    const factor = Math.exp(-e.evt.deltaY * (e.evt.ctrlKey ? 0.01 : 0.0015));
    const ns = clamp(view.scale * factor, MIN_ZOOM, 8);
    const wx = (p.x - view.x) / view.scale;
    const wy = (p.y - view.y) / view.scale;
    setView({ scale: ns, x: p.x - wx * ns, y: p.y - wy * ns });
  };

  const place = (tool: Tool, raw: Pt) => placeObject(tool as FloorPlanObject['kind'], raw, ctxFor());

  const onDown = (e: Konva.KonvaEventObject<MouseEvent>) => {
    if (e.evt.button !== 0) return;
    const raw = worldPt();
    if (!raw) return;
    if (tool === 'wall' && wallChain.last) return; // a chain is open: the click finishes the wall
    if (tool === 'wall' || (tool === 'zone' && ed.zoneShape !== 'polygon') || tool === 'measure') {
      const a = tool === 'measure' ? measurePt(raw) : clampPoint(tool === 'wall' ? snapWallPoint(raw, fp, wallOpts()).pt : snapPt(raw), fp);
      setDrag({ a, b: a });
    }
  };

  const onMove = () => {
    const raw = worldPt();
    if (!raw) return;
    useCursor.getState().set(raw);
    setCursorPt(raw);
    const d = dragRef.current;
    if (d) setDrag({ a: d.a, b: endPoint(d.a, raw) });
  };

  /** Wall snap options: ~10 screen px in metres (PLAN-8 decision 4). */
  const wallOpts = () => ({ snap, radiusM: 10 / (view.scale * PPM), shift: shiftRef.current, grid: cornerGrid });
  /** Drag end-point: measure is raw, walls use the shared rules (wallDraw.ts), zones snap to the grid. */
  const endPoint = (a: Pt, raw: Pt): Pt => (tool === 'measure' ? measurePt(raw) : clampPoint(tool === 'wall' ? wallEnd(a, raw, fp, wallOpts()).pt : snapPt(raw), fp));

  const onUp = () => {
    const d = dragRef.current;
    if (!d) return;
    const raw = worldPt();
    const a = d.a;
    const b = raw ? endPoint(a, raw) : d.b;
    setDrag(null);
    const len = dist(a, b);
    if (tool === 'measure') return void setMeasure(len > 0.05 ? { a, b } : null);
    if (tool === 'wall') dragged.current = addWall(a, b);
    else if (tool === 'zone') addZoneShape(ed.zoneShape === 'ellipse' ? 'ellipse' : 'rect', a, b);
  };

  const cornerClick = useRef<{ t: number; x: number; y: number } | null>(null);
  const onStageClick = (e: Konva.KonvaEventObject<MouseEvent>) => {
    if (e.evt.button !== 0) return;
    const raw = worldPt();
    if (!raw) return;
    if (tool === 'wall') {
      if (dragged.current) return void (dragged.current = false);
      return void wallClick(clampPoint(wallClickPoint(wallChain, raw, fp, wallOpts()).pt, fp));
    }
    if (PLACE_TOOLS.includes(tool)) return place(tool, raw);
    // Free-shape zone: each click is a corner; a click on the first corner closes it (~10 screen px reach). A second
    // click on the same spot within 400 ms is a double-click and finishes the shape. (Konva's own dblclick fires for
    // any two quick clicks, even far apart, so it would end a shape drawn with quick clicks.)
    if (tool === 'zone' && ed.zoneShape === 'polygon') {
      const sp = stageRef.current?.getPointerPosition();
      const now = performance.now();
      const prev = cornerClick.current;
      cornerClick.current = sp ? { t: now, x: sp.x, y: sp.y } : null;
      if (prev && sp && now - prev.t < 400 && Math.hypot(sp.x - prev.x, sp.y - prev.y) < 6) return void finishZoneShape();
      // Closing is judged on the pointer itself (snapping could move it off the first corner it is on).
      if (closesOutline(ed.zoneDraft, raw, 12 / (view.scale * PPM))) return void finishZoneShape();
      return addZoneCorner(clampPoint(snapPt(raw), fp), 0);
    }
    if (tool === 'walkpath') {
      repeatClick.current = addDraftPoint(raw) === 'repeat'; // a click on the last point's tile: a double-click now finishes (R4)
      return;
    }
    if (interactive) ed.clearSelection();
  };

  /** Double-click on a selected path's line: insert a node on the nearest segment. */
  const insertNodeAt = (w: Walkpath, e: Konva.KonvaEventObject<MouseEvent>) => {
    if (tool !== 'select') return;
    e.cancelBubble = true;
    const raw = worldPt();
    if (raw) insertPathNodeAt(w.id, raw);
  };

  // keyboard: track shift (Enter is global in EditorPage)
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input,textarea,select')) return;
      if (e.key === 'Shift') shiftRef.current = true;
      if (e.key === 'Alt') setAltHeld(true);
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === 'Shift') shiftRef.current = false;
      if (e.key === 'Alt') setAltHeld(false);
    };
    const blur = () => setAltHeld(false);
    window.addEventListener('blur', blur);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('blur', blur);
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  });

  /* ---------------- Object interaction ---------------- */
  const clickSelect = (kind: 'object' | 'zone' | 'path', id: string, e: Konva.KonvaEventObject<MouseEvent>) => {
    e.cancelBubble = true;
    const multi = e.evt.shiftKey && selection.kind === kind;
    const ids = multi ? (selection.ids.includes(id) ? selection.ids.filter((i) => i !== id) : [...selection.ids, id]) : [id];
    ed.select({ kind, ids });
  };

  const dragSet = (id: string, kind: 'object' | 'zone') => new Set(selection.kind === kind && selection.ids.includes(id) ? selection.ids : [id]);
  /** Objects: the rotated footprint's edges and centre snap; the node moves by the snap shift. */
  const onObjDragMove = (o: FloorPlanObject, e: Konva.KonvaEventObject<DragEvent>) => {
    const n = e.target;
    if (!snap) return void keepGroupOn(n, o.x, o.y, 'object', o.id);
    // A window, door or entrance dragged on its own clips into the nearest wall and turns with it.
    if (dragSet(o.id, 'object').size === 1) {
      const w = openingOnWall(o, { x: n.x() / PPM, y: n.y() / PPM }, fp);
      if (w) {
        n.position({ x: w.x * PPM, y: w.y * PPM });
        n.rotation(w.rotation);
        setSnapFx({ guides: [], corners: [w] });
        return;
      }
      if (OPENING_KINDS.includes(o.kind)) n.rotation(o.rotation);
    }
    const set = dragSet(o.id, 'object');
    const r = snapBox(boxOf({ ...o, x: n.x() / PPM, y: n.y() / PPM }), ctxFor(set));
    n.position({ x: n.x() + r.dx * PPM, y: n.y() + r.dy * PPM });
    let guides = r.guides;
    // A freestanding item dragged onto a wall rests flush against its nearer face.
    if (set.size === 1 && OFF_WALL_KINDS.includes(o.kind)) {
      const w = wallClearShift(boxOf({ ...o, x: n.x() / PPM, y: n.y() / PPM }), fp, set);
      if (w.dx || w.dy) {
        n.position({ x: n.x() + w.dx * PPM, y: n.y() + w.dy * PPM });
        guides = [...guides.filter((g) => !w.guides.some((h) => h.axis === g.axis)), ...w.guides];
      }
    }
    keepGroupOn(n, o.x, o.y, 'object', o.id);
    setSnapFx({ guides, corners: guides === r.guides ? r.corners : [], centre: guides === r.guides ? r.centre : undefined });
  };
  /** While dragging: shift the dragged node so the whole selection it moves with stays on the plan's grid. */
  const keepGroupOn = (n: Konva.Node, x0: number, y0: number, kind: 'object' | 'zone', id: string) => {
    const ids = dragSet(id, kind);
    const ddx = n.x() / PPM - x0, ddy = n.y() / PPM - y0;
    const boxes = kind === 'object'
      ? fp.objects.filter((q) => ids.has(q.id) && !q.locked).map((q) => footprint({ ...q, x: q.x + ddx, y: q.y + ddy }))
      : fp.zones.filter((q) => ids.has(q.id)).map((q) => { const b = zoneBox(q); return { minX: b.minX + ddx, maxX: b.maxX + ddx, minY: b.minY + ddy, maxY: b.maxY + ddy }; });
    const u = unionBox(boxes);
    if (!u) return;
    const k = insideShift(u, fp);
    if (k.dx || k.dy) n.position({ x: n.x() + k.dx * PPM, y: n.y() + k.dy * PPM });
  };
  /** Zones: rectangles by their centre node, polygons by the drag offset (they are drawn at 0,0). */
  const onZoneDragMove = (z: Zone, e: Konva.KonvaEventObject<DragEvent>) => {
    const n = e.target;
    const x0 = z.polygon ? 0 : z.x, y0 = z.polygon ? 0 : z.y; // polygon zones are drawn at node (0,0)
    if (!snap) return void keepGroupOn(n, x0, y0, 'zone', z.id);
    const b0 = zoneBox(z);
    const ox = n.x() / PPM - x0, oy = n.y() / PPM - y0;
    const r = snapBox({ minX: b0.minX + ox, maxX: b0.maxX + ox, minY: b0.minY + oy, maxY: b0.maxY + oy }, { ...ctxFor(dragSet(z.id, 'zone')), fineM: 0 });
    n.position({ x: n.x() + r.dx * PPM, y: n.y() + r.dy * PPM });
    keepGroupOn(n, x0, y0, 'zone', z.id);
    setSnapFx({ guides: r.guides, corners: r.corners, centre: r.centre });
  };
  /** Walkpath nodes: a point snap. */
  const onNodeDragMove = (e: Konva.KonvaEventObject<DragEvent>) => {
    if (!snap) return;
    const n = e.target;
    const r = snapPoint({ x: n.x() / PPM, y: n.y() / PPM }, ctxFor());
    n.position({ x: r.pt.x * PPM, y: r.pt.y * PPM });
    setSnapFx({ guides: r.guides, corners: r.corner ? [r.pt] : [] });
  };
  const endSnapFx = () => setSnapFx(null);
  /** Resize handles snap too (only for unrotated boxes, where a handle's position is an edge). */
  const anchorBound = (_old: Konva.Vector2d, pos: Konva.Vector2d): Konva.Vector2d => {
    const tr = trRef.current;
    if (!snap || !tr || tr.getActiveAnchor() === 'rotater' || tr.nodes().some((n) => Math.round(n.rotation()) % 90 !== 0)) return pos;
    const w = { x: (pos.x - view.x) / view.scale / PPM, y: (pos.y - view.y) / view.scale / PPM };
    const r = snapPoint(w, ctxFor(new Set(selection.ids)), 0);
    setSnapFx({ guides: r.guides, corners: r.corner ? [r.pt] : [] });
    return { x: r.pt.x * PPM * view.scale + view.x, y: r.pt.y * PPM * view.scale + view.y };
  };

  /** Alt / Option-drag copies: put the dragged nodes back where the store has them (the originals stay put). */
  const resetNodes = (ids: string[], kind: 'object' | 'zone') => {
    const st = stageRef.current;
    for (const id of ids) {
      const n = st?.findOne('#' + CSS.escape(id));
      const it = kind === 'object' ? fp.objects.find((q) => q.id === id) : fp.zones.find((q) => q.id === id);
      if (!n || !it) continue;
      if (kind === 'zone' && (it as Zone).polygon) n.position({ x: 0, y: 0 });
      else n.position({ x: it.x * PPM, y: it.y * PPM });
      if (kind === 'object') n.rotation((it as FloorPlanObject).rotation);
    }
    n0Redraw();
  };
  const n0Redraw = () => stageRef.current?.batchDraw();
  const isAlt = (e: Konva.KonvaEventObject<DragEvent>) => !!(e.evt as unknown as MouseEvent | undefined)?.altKey || altHeld;
  const startDrag = (kind: 'object' | 'zone', id: string) => setDragging({ kind, ids: [...dragSet(id, kind)] });

  const onObjDragEnd = (o: FloorPlanObject, e: Konva.KonvaEventObject<DragEvent>) => {
    endSnapFx();
    setDragging(null);
    const copy = isAlt(e);
    if (snap && OPENING_KINDS.includes(o.kind) && dragSet(o.id, 'object').size === 1) {
      const w = openingOnWall(o, { x: e.target.x() / PPM, y: e.target.y() / PPM }, fp);
      if (w && copy) {
        resetNodes([o.id], 'object');
        copyMoved('object', [o.id], 0, 0, { x: w.x, y: w.y, rotation: w.rotation });
        return;
      }
      if (w) {
        patchObjects([o.id], { x: w.x, y: w.y, rotation: w.rotation });
        if (!selection.ids.includes(o.id)) ed.select({ kind: 'object', ids: [o.id] });
        return;
      }
    }
    const nx = e.target.x() / PPM;
    const ny = e.target.y() / PPM;
    const dx = nx - o.x;
    const dy = ny - o.y;
    const ids = selection.kind === 'object' && selection.ids.includes(o.id) ? selection.ids : [o.id];
    if (copy) {
      resetNodes(ids, 'object');
      copyMoved('object', ids, dx, dy);
      return;
    }
    moveObjects(ids, dx, dy);
    if (!selection.ids.includes(o.id)) ed.select({ kind: 'object', ids: [o.id] });
  };

  const onTransformEnd = () => {
    endSnapFx();
    const tr = trRef.current;
    if (!tr) return;
    const objPatch: Record<string, Partial<FloorPlanObject>> = {};
    const { edit } = { edit: useProject.getState().editLayout };
    const zonePatch: Record<string, Partial<Zone>> = {};
    for (const node of tr.nodes()) {
      const sx = node.scaleX();
      const sy = node.scaleY();
      node.scaleX(1);
      node.scaleY(1);
      const id = node.id();
      const rot = ((Math.round(node.rotation() * 10) / 10) % 360 + 360) % 360;
      if (selection.kind === 'object') {
        const o = fp.objects.find((q) => q.id === id);
        if (o) objPatch[id] = { x: node.x() / PPM, y: node.y() / PPM, width: Math.max(0.1, o.width * sx), depth: Math.max(0.05, o.depth * sy), rotation: rot };
      } else {
        const z = fp.zones.find((q) => q.id === id);
        if (z) zonePatch[id] = { x: node.x() / PPM, y: node.y() / PPM, width: Math.max(0.3, z.width * sx), depth: Math.max(0.3, z.depth * sy) };
      }
    }
    if (selection.kind === 'object') patchObjectsEach(objPatch);
    else edit((l) => ({ ...l, zones: l.zones.map((z) => (zonePatch[z.id] ? { ...z, ...zonePatch[z.id] } : z)) }));
  };

  const onZoneDragEnd = (z: Zone, e: Konva.KonvaEventObject<DragEvent>) => {
    endSnapFx();
    // Polygon zones are drawn at node (0,0), so the node position is the drag delta.
    const dx = z.polygon ? e.target.x() / PPM : e.target.x() / PPM - z.x;
    const dy = z.polygon ? e.target.y() / PPM : e.target.y() / PPM - z.y;
    if (z.polygon) e.target.position({ x: 0, y: 0 });
    setDragging(null);
    const ids = selection.kind === 'zone' && selection.ids.includes(z.id) ? selection.ids : [z.id];
    if (isAlt(e)) {
      resetNodes(ids, 'zone');
      copyMoved('zone', ids, dx, dy);
      return;
    }
    moveZones(ids, dx, dy);
  };

  /* ---------------- Rendering ---------------- */
  const inv = 1 / view.scale; // keep annotation sizes constant on screen
  const fs = 11 * inv;
  // Zone labels sit top-left, or on the first grid spot inside the zone that nothing placed covers.
  const labelBlockers = fp.objects.filter((o) => o.visible !== false).map(boxOf);
  const labelAt = (z: Zone) => {
    const text = z.name.toUpperCase();
    const size = measureLabel(text, fs * 0.9);
    const w = size.width / PPM, h = size.height / PPM;
    const p = zoneLabelSpot(zoneBox(z), labelBlockers, w, h, minorStep, (6 * inv) / PPM, (5 * inv) / PPM);
    const overlaps = labelBlockers.some((b) => p.x < b.maxX && p.x + w > b.minX && p.y < b.maxY && p.y + h > b.minY);
    return { text, x: p.x * PPM, y: p.y * PPM, overlaps };
  };
  // One pass places zone names first (each must show), then entrance / door names, so none sits on another. A zone name
  // that can't find a clear spot in its corner goes to the middle of the zone (an L-shaped zone's corner can be outside it).
  const zoneLabelList = layers.zones ? fp.zones.map((z) => {
    const l = labelAt(z);
    const size = measureLabel(l.text, fs * 0.9);
    const mid = innerPoint(z);
    const c = { x: mid.x * PPM - size.width / 2, y: mid.y * PPM - size.height / 2 };
    const inside = pointInZone({ x: (l.x + size.width / 2) / PPM, y: (l.y + size.height / 2) / PPM }, z);
    const steps = [0, -1.3, 1.3, -2.6, 2.6].map((k) => ({ x: c.x, y: c.y + k * size.height }));
    return { z, l, w: size.width, h: size.height, mustShow: true, cands: inside && !l.overlaps ? [{ x: l.x, y: l.y }, ...steps] : steps };
  }) : [];
  const openingList = layers.architecture ? fp.objects.filter((o) => o.visible && (o.kind === 'entrance' || o.kind === 'exit' || o.kind === 'door')).map((o) => {
    const text = openingLabel(o);
    const size = measureLabel(text, fs * 0.85);
    const below = o.y > fp.depthM / 2;
    const cx = o.x * PPM - size.width / 2;
    const ys = (below ? [10, -22, 26, -38, 42, -54] : [-22, 10, -38, 26, -54, 42]).map((d) => o.y * PPM + d * inv);
    const all = [...ys.map((y) => ({ x: cx, y })), ...[-1, 1].map((sd) => ({ x: o.x * PPM + sd * (size.width / 2 + 14 * inv) - size.width / 2, y: o.y * PPM - size.height / 2 }))];
    // never past the plan's top or bottom edge, where the toolbars and plan notices sit
    const onPlan = all.filter((c) => c.y >= 0 && c.y + size.height <= fp.depthM * PPM);
    return { o, text, w: size.width, h: size.height, cands: onPlan.length ? onPlan : all };
  }) : [];
  const spots = placeLabels([...zoneLabelList, ...openingList], 3 * inv);
  const zoneSpots = spots.slice(0, zoneLabelList.length);
  const openingSpots = spots.slice(zoneLabelList.length);
  const cursorStyle = tool === 'pan' ? 'grab' : dragging && altHeld ? 'copy' : interactive ? 'default' : 'crosshair';

  const objFill = (o: FloorPlanObject) => {
    const st = KIND_STYLE[o.kind];
    const catId = layers.categoryColours ? fixtureZone(o, fp.zones)?.categoryId : null;
    if (catId) return catColor.get(catId) ?? st.fill;
    return st.fill;
  };

  return (
    <div ref={wrapRef} className="relative h-full w-full overflow-hidden bg-[#e1dfdc]" style={{ cursor: cursorStyle }}>
      <Stage
        ref={stageRef}
        width={size.w}
        height={size.h}
        x={view.x}
        y={view.y}
        scaleX={view.scale}
        scaleY={view.scale}
        draggable={toolCaps(tool).stageDrag}
        dragDistance={DRAG_DISTANCE}
        onDragEnd={(e) => {
          if (e.target === stageRef.current) setView({ ...view, x: e.target.x(), y: e.target.y() });
        }}
        onWheel={onWheel}
        onMouseDown={onDown}
        onMouseMove={onMove}
        onMouseUp={onUp}
        onMouseLeave={() => {
          useCursor.getState().set(null);
          setCursorPt(null);
        }}
        onClick={onStageClick}
        onDblClick={() => {
          if (tool === 'walkpath' && repeatClick.current) finishWalkpath();
        }}
      >
        <Layer>
          {/* floor */}
          <Rect x={0} y={0} width={fp.widthM * PPM} height={fp.depthM * PPM} fill="#fbfbfc" shadowColor="#101828" shadowOpacity={0.12} shadowBlur={14 * inv} shadowOffsetY={2 * inv} listening={false} />
          {layers.underlay && fp.underlay && underlayImg && (
            <KImage
              image={underlayImg}
              x={fp.underlay.offsetX * PPM}
              y={fp.underlay.offsetY * PPM}
              width={fp.underlay.widthM * PPM}
              height={(fp.underlay.widthM * PPM * fp.underlay.pxHeight) / fp.underlay.pxWidth}
              opacity={fp.underlay.opacity}
              listening={false}
              sceneFunc={(ctx, shape) => {
                ctx.setAttr('imageSmoothingQuality', 'high'); // Konva only exposes on/off; the shape's save/restore scopes this
                (shape as Konva.Image)._sceneFunc(ctx);
              }}
            />
          )}
          {grid && (
            <Shape
              listening={false}
              stroke="#dfe3e9"
              strokeWidth={1}
              strokeScaleEnabled={false}
              sceneFunc={(ctx, shape) => {
                ctx.beginPath();
                const m = 1;
                const { minor, major } = gridStep(view);
                const every = Math.round(major / minor);
                // integer indices so 0.1/0.25 steps do not drift; skip where a major line is drawn
                const lines = (len: number, at: (v: number) => void) => {
                  for (let i = Math.ceil(-m / minor); i * minor <= len + m + 1e-9; i++) {
                    if (i % every === 0 && i >= 0 && i * minor <= len + 1e-9) continue;
                    at(i * minor * PPM);
                  }
                };
                lines(fp.widthM, (x) => (ctx.moveTo(x, -m * PPM), ctx.lineTo(x, (fp.depthM + m) * PPM)));
                lines(fp.depthM, (y) => (ctx.moveTo(-m * PPM, y), ctx.lineTo((fp.widthM + m) * PPM, y)));
                ctx.strokeShape(shape);
              }}
            />
          )}
          {grid && (
            <Shape
              listening={false}
              stroke="#c9ced7"
              strokeWidth={1}
              strokeScaleEnabled={false}
              sceneFunc={(ctx, shape) => {
                ctx.beginPath();
                const { major } = gridStep(view);
                for (let i = 0; i * major <= fp.widthM + 1e-9; i++) {
                  ctx.moveTo(i * major * PPM, 0);
                  ctx.lineTo(i * major * PPM, fp.depthM * PPM);
                }
                for (let i = 0; i * major <= fp.depthM + 1e-9; i++) {
                  ctx.moveTo(0, i * major * PPM);
                  ctx.lineTo(fp.widthM * PPM, i * major * PPM);
                }
                ctx.strokeShape(shape);
              }}
            />
          )}

          {/* zones */}
          {layers.zones &&
            fp.zones.map((z) => {
              const col = (z.categoryId && catColor.get(z.categoryId)) || z.color || '#8a93a1';
              const sel = selection.kind === 'zone' && selection.ids.includes(z.id);
              // Hovered from the Design steps panel (or the catalogue): fuller fill and a solid outline in its own colour.
              const hov = !sel && ed.hoverIds.includes(z.id);
              return (
                <Group key={z.id}>
                  {z.polygon ? (
                    <Line
                      id={z.id}
                      points={z.polygon.flatMap((q) => [q.x * PPM, q.y * PPM])}
                      closed
                      fill={col}
                      opacity={sel ? 0.28 : hov ? 0.34 : 0.16}
                      stroke={sel ? '#547a65' : col}
                      strokeWidth={sel || hov ? 2 : 1}
                      strokeScaleEnabled={false}
                      dash={sel || hov ? undefined : [6, 4]}
                      listening={interactive}
                      draggable={interactive}
                      dragDistance={DRAG_DISTANCE}
                      onDragStart={() => startDrag('zone', z.id)}
                      onDragMove={(e) => onZoneDragMove(z, e)}
                      onDragEnd={(e) => onZoneDragEnd(z, e)}
                      onClick={(e) => clickSelect('zone', z.id, e)}
                      onMouseEnter={() => ed.setHover(z.id)}
                      onMouseLeave={() => ed.setHover(null)}
                    />
                  ) : (
                    <Rect
                      id={z.id}
                      x={z.x * PPM}
                      y={z.y * PPM}
                      offsetX={(z.width * PPM) / 2}
                      offsetY={(z.depth * PPM) / 2}
                      width={z.width * PPM}
                      height={z.depth * PPM}
                      fill={col}
                      opacity={sel ? 0.28 : hov ? 0.34 : 0.16}
                      stroke={sel ? '#547a65' : col}
                      strokeWidth={sel || hov ? 2 : 1}
                      strokeScaleEnabled={false}
                      dash={sel || hov ? undefined : [6, 4]}
                      listening={interactive}
                      draggable={interactive}
                      dragDistance={DRAG_DISTANCE}
                      onDragStart={() => startDrag('zone', z.id)}
                      onDragMove={(e) => onZoneDragMove(z, e)}
                      onDragEnd={(e) => onZoneDragEnd(z, e)}
                      onClick={(e) => clickSelect('zone', z.id, e)}
                      onMouseEnter={() => ed.setHover(z.id)}
                      onMouseLeave={() => ed.setHover(null)}
                    />
                  )}
                </Group>
              );
            })}

          {/* walkpath tiles: tint (one image), lines (one shape), hovered tile (one rect) */}
          {tool === 'walkpath' && tileMap && (
            <>
              {tintCanvas && (
                <Shape
                  listening={false}
                  sceneFunc={(ctx) => {
                    ctx.setAttr('imageSmoothingEnabled', false);
                    ctx._context.drawImage(tintCanvas, 0, 0, tileMap.cols * TILE * PPM, tileMap.rows * TILE * PPM);
                    ctx.setAttr('imageSmoothingEnabled', true);
                  }}
                />
              )}
              {tilesVisible(view.scale) && (
                <Shape
                  listening={false}
                  stroke="#c3c8d0"
                  strokeWidth={0.5}
                  strokeScaleEnabled={false}
                  sceneFunc={(ctx, shape) => {
                    const r = tileLineRange(view, size, tileMap.cols, tileMap.rows);
                    const t = TILE * PPM;
                    ctx.beginPath();
                    for (let i = r.i0; i <= r.i1; i++) {
                      ctx.moveTo(i * t, r.j0 * t);
                      ctx.lineTo(i * t, r.j1 * t);
                    }
                    for (let j = r.j0; j <= r.j1; j++) {
                      ctx.moveTo(r.i0 * t, j * t);
                      ctx.lineTo(r.i1 * t, j * t);
                    }
                    ctx.strokeShape(shape);
                  }}
                />
              )}
            </>
          )}

          {/* walkpath corridors */}
          {layers.walkpaths &&
            fp.walkpaths.map((w) => {
              const col = PATH_COLOR[w.mode];
              const sel = selection.kind === 'path' && selection.ids.includes(w.id);
              const pts = w.nodes.flatMap((n) => [n.x * PPM, n.y * PPM]);
              return (
                <Group key={w.id}>
                  <Line points={pts} stroke={col} opacity={0.1} strokeWidth={w.width * PPM} lineCap="round" lineJoin="round" listening={false} />
                  <Line
                    points={pts}
                    stroke={col}
                    strokeWidth={pathWidth2d(sel)}
                    strokeScaleEnabled={false}
                    dash={w.mode === 'preferred' ? [10, 6] : w.mode === 'restricted' ? [3, 5] : undefined}
                    hitStrokeWidth={14}
                    listening={pathTool}
                    onClick={(e) => {
                      if (tool === 'walkpath') return; // the Walkpath tool always draws; select paths with Select
                      clickSelect('path', w.id, e);
                    }}
                    onDblClick={(e) => sel && insertNodeAt(w, e)}
                  />
                  {(sel || tool === 'walkpath') &&
                    w.nodes.map((n, i) => (
                      <Circle
                        key={i}
                        x={n.x * PPM}
                        y={n.y * PPM}
                        radius={5 * inv}
                        fill="#fff"
                        stroke={col}
                        strokeWidth={2 * inv}
                        draggable={pathTool}
                        dragDistance={DRAG_DISTANCE}
                        listening={pathTool}
                        onDragMove={onNodeDragMove}
                        onDragEnd={(e) => {
                          endSnapFx();
                          if (!movePathNode(w.id, i, { x: e.target.x() / PPM, y: e.target.y() / PPM })) e.target.position({ x: n.x * PPM, y: n.y * PPM });
                        }}
                        onClick={(e) => {
                          // In Walkpath a click falls through to the draft; elsewhere it must not reach the Stage, which clears the selection (R3)
                          if (tool !== 'walkpath') e.cancelBubble = true;
                        }}
                        onDblClick={(e) => {
                          if (tool === 'walkpath') return;
                          e.cancelBubble = true;
                          removePathNode(w.id, i);
                        }}
                      />
                    ))}
                </Group>
              );
            })}

          {/* halo: one shape for all selected objects */}
          {selection.kind === 'object' && (
            <Shape
              listening={false}
              fill={SEL_COLOR}
              shadowColor={SEL_COLOR}
              shadowBlur={HALO_2D.blurPx * inv}
              shadowOpacity={HALO_2D.opacity}
              sceneFunc={(ctx, shape) => drawHalo(ctx, shape, fp.objects.filter((o) => objVisible(o) && selection.ids.includes(o.id)))}
            />
          )}

          {/* objects */}
          {fp.objects.filter(objVisible).map((o) => {
            const st = KIND_STYLE[o.kind];
            const sel = selection.kind === 'object' && selection.ids.includes(o.id);
            const hov = ed.hoverIds.includes(o.id);
            const bad = invalid.has(o.id);
            const look = objectLook(sel, hov, bad, st.stroke);
            // Shoppers only use fixtures inside a zone: one outside is drawn faded with a dashed edge.
            const idle = layers.zones && fp.zones.length > 0 && FIXTURE_KINDS.includes(o.kind) && !fixtureZone(o, fp.zones);
            const canDrag = interactive && !o.locked;
            const Node = (o.kind === 'gondola' ? Shape : Rect) as typeof Shape; // gondolas draw the oval symbol; the node keeps the Rect's props and id for the Transformer
            return (
              <Node
                key={o.id}
                id={o.id}
                sceneFunc={o.kind === 'gondola' ? (ctx, shape) => drawGondola2d(ctx, shape, o, st) : undefined}
                x={o.x * PPM}
                y={o.y * PPM}
                offsetX={(o.width * PPM) / 2}
                offsetY={(o.depth * PPM) / 2}
                width={o.width * PPM}
                height={o.depth * PPM}
                rotation={o.rotation}
                fill={bad ? '#f4c7c1' : objFill(o)}
                opacity={o.kind === 'window' ? 0.9 : idle && !sel && !hov ? 0.42 : 1}
                stroke={look.stroke}
                strokeWidth={look.strokeWidth}
                strokeScaleEnabled={false}
                dash={(o.locked && !o.permanent) || idle ? [5, 3] : undefined}
                draggable={canDrag}
                dragDistance={DRAG_DISTANCE}
                listening={interactive}
                onClick={(e) => clickSelect('object', o.id, e)}
                onMouseEnter={(e) => {
                  ed.setHover(o.id);
                  if (o.locked) e.target.getStage()!.container().style.cursor = 'not-allowed';
                }}
                onMouseLeave={(e) => {
                  ed.setHover(null);
                  e.target.getStage()!.container().style.cursor = cursorStyle;
                }}
                onDragStart={() => startDrag('object', o.id)}
                onDragMove={(e) => onObjDragMove(o, e)}
                onDragEnd={(e) => onObjDragEnd(o, e)}
              />
            );
          })}
          {/* hovered walkpath tile, above the objects */}
          {tool === 'walkpath' && tileMap && cursorPt && tileState(tileOf(cursorPt), fp) !== null && (() => {
            const t = tileOf(cursorPt);
            const c = hoverTileColor(ed.pathMode, canPick(t, fp, ed.pathMode));
            return c && <Rect x={t.i * TILE * PPM} y={t.j * TILE * PPM} width={TILE * PPM} height={TILE * PPM} fill={c} opacity={HOVER_TILE_OPACITY} listening={false} />;
          })()}
          {/* zone names: above the shelves, on a light backing, so a name is never hidden even when it has to overlap */}
          {layers.zones &&
            zoneLabelList.map(({ z, l }, i) => {
              const col = (z.categoryId && catColor.get(z.categoryId)) || z.color || '#8a93a1';
              const at = zoneSpots[i]!;
              const { w, h } = zoneLabelList[i];
              const over = labelBlockers.some((b) => at.x / PPM < b.maxX && (at.x + w) / PPM > b.minX && at.y / PPM < b.maxY && (at.y + h) / PPM > b.minY);
              return (
                <Label key={'zl' + z.id} x={at.x} y={at.y} listening={false}>
                  <Tag fill="#fbfbfc" opacity={over ? 0.85 : 0} cornerRadius={3 * inv} />
                  <Text text={l.text} fontSize={fs * 0.9} fontStyle="600" fill={col} opacity={0.95} padding={over ? 2 * inv : 0} />
                </Label>
              );
            })}
          {/* fixture labels */}
          {layers.fixtures &&
            view.scale > 1.1 &&
            fp.objects.filter((o) => o.visible && o.kind === 'fixture').map((o) => (
              <Text key={'l' + o.id} x={o.x * PPM - 40 * inv} y={o.y * PPM - 5 * inv} width={80 * inv} align="center" text={o.name} fontSize={fs * 0.85} fill="#3b4250" listening={false} />
            ))}

          {/* checkout counters: named, so it is clear where paying shoppers go */}
          {layers.fixtures &&
            fp.objects.filter((o) => o.visible && o.kind === 'checkout').map((o) => (
              <Text key={'k' + o.id} x={o.x * PPM - 50 * inv} y={o.y * PPM - 5 * inv} width={100 * inv} align="center" text="CHECKOUT" fontSize={fs * 0.8} fontStyle="700" fill="#9a6b1f" listening={false} />
            ))}

          {/* entrance / exit arrows */}
          {openingList.map(({ o, text }, i) => {
            const at = openingSpots[i];
            return at && <Text key={'a' + o.id} x={at.x} y={at.y} text={text} fontSize={fs * 0.85} fontStyle="700" fill={o.kind === 'entrance' ? '#1f8a5b' : o.kind === 'door' ? '#8a7a66' : '#b7791f'} listening={false} />;
          })}

          <Transformer
            ref={trRef}
            rotateEnabled
            rotationSnaps={snap ? [0, 45, 90, 135, 180, 225, 270, 315] : []}
            rotationSnapTolerance={4}
            keepRatio={false}
            ignoreStroke
            borderStroke="#547a65"
            anchorStroke="#547a65"
            anchorFill="#fff"
            anchorSize={8}
            anchorCornerRadius={2}
            anchorDragBoundFunc={anchorBound}
            boundBoxFunc={(oldB, newB) => (Math.abs(newB.width) < 6 || Math.abs(newB.height) < 4 ? oldB : newB)}
            onTransformEnd={onTransformEnd}
          />

          {/* dimension labels */}
          {layers.dimensions && (
            <Group listening={false}>
              <Line points={[0, -26 * inv, fp.widthM * PPM, -26 * inv]} stroke="#6b7381" strokeWidth={1} strokeScaleEnabled={false} />
              <Line points={[0, -31 * inv, 0, -21 * inv]} stroke="#6b7381" strokeWidth={1} strokeScaleEnabled={false} />
              <Line points={[fp.widthM * PPM, -31 * inv, fp.widthM * PPM, -21 * inv]} stroke="#6b7381" strokeWidth={1} strokeScaleEnabled={false} />
              <Text x={0} y={-46 * inv} width={fp.widthM * PPM} align="center" text={`${fp.widthM.toFixed(1)} m`} fontSize={fs * 1.1} fill="#3b4250" fontStyle="600" />
              <Line points={[-26 * inv, 0, -26 * inv, fp.depthM * PPM]} stroke="#6b7381" strokeWidth={1} strokeScaleEnabled={false} />
              <Line points={[-31 * inv, 0, -21 * inv, 0]} stroke="#6b7381" strokeWidth={1} strokeScaleEnabled={false} />
              <Line points={[-31 * inv, fp.depthM * PPM, -21 * inv, fp.depthM * PPM]} stroke="#6b7381" strokeWidth={1} strokeScaleEnabled={false} />
              <Text x={-46 * inv} y={fp.depthM * PPM} width={fp.depthM * PPM} align="center" rotation={-90} text={`${fp.depthM.toFixed(1)} m`} fontSize={fs * 1.1} fill="#3b4250" fontStyle="600" />
            </Group>
          )}

          {/* drawing previews */}
          {tool === 'wall' && (drag || (wallChain.last && cursorPt)) && (() => {
            const pv = drag ?? { a: wallChain.last!, b: endPoint(wallChain.last!, cursorPt!) };
            return (
            <>
              <Line points={[pv.a.x * PPM, pv.a.y * PPM, pv.b.x * PPM, pv.b.y * PPM]} stroke="#547a65" strokeWidth={0.2 * PPM} opacity={0.5} lineCap="butt" listening={false} />
              <Text x={pv.b.x * PPM + 8 * inv} y={pv.b.y * PPM + 8 * inv} text={`${dist(pv.a, pv.b).toFixed(2)} m`} fontSize={fs} fill="#547a65" fontStyle="600" listening={false} />
            </>
            );
          })()}
          {tool === 'wall' && cursorPt && (() => {
            const prev = drag?.a ?? wallChain.last;
            const sn = prev ? wallEnd(prev, cursorPt, fp, wallOpts()) : snapWallPoint(cursorPt, fp, wallOpts());
            const x = sn.pt.x * PPM;
            const y = sn.pt.y * PPM;
            const st = { stroke: '#547a65', strokeWidth: 1.5 * inv, listening: false };
            if (sn.kind === 'end') return <Circle x={x} y={y} radius={6 * inv} {...st} />;
            if (sn.kind === 'corner') return <CornerMark x={x} y={y} inv={inv} />;
            if (sn.kind === 'pillar') return <Rect x={x - 5 * inv} y={y - 5 * inv} width={10 * inv} height={10 * inv} {...st} />;
            if (sn.kind !== 'line') return null;
            const w = fp.objects.find((o) => o.id === sn.refId)!;
            const r = (w.rotation * Math.PI) / 180;
            return <Line points={[x - Math.sin(r) * 6 * inv, y + Math.cos(r) * 6 * inv, x + Math.sin(r) * 6 * inv, y - Math.cos(r) * 6 * inv]} {...st} />;
          })()}
          {/* hover feedback for point tools: where the point will land */}
          {(tool === 'zone' || tool === 'measure') && cursorPt && !drag && (() => {
            const r = pointSnap(cursorPt, tool === 'measure' ? 0 : undefined);
            return r ? <SnapFx guides={r.guides} corners={r.corner ? [r.pt] : []} inv={inv} /> : null;
          })()}
          {(tool === 'zone' || tool === 'measure') && drag && (() => {
            const r = pointSnap(drag.b, tool === 'measure' ? 0 : undefined);
            return r ? <SnapFx guides={r.guides} corners={r.corner ? [r.pt] : []} inv={inv} /> : null;
          })()}
          {/* placement ghost: the footprint a click would place, snapped, with its guides */}
          {PLACE_TOOLS.includes(tool) && cursorPt && (() => {
            const kind = tool as FloorPlanObject['kind'];
            const pl = placement(kind, cursorPt, fp, snap, ctxFor());
            const size = kind === 'gondola' ? GONDOLA_SIZES[ed.gondolaPick.size] : CATALOGUE[kind];
            return (
              <>
                <Rect x={pl.x * PPM} y={pl.y * PPM} offsetX={(size.width * PPM) / 2} offsetY={(pl.depth * PPM) / 2} width={size.width * PPM} height={pl.depth * PPM} rotation={pl.rotation} fill="#547a65" opacity={0.18} stroke="#547a65" strokeWidth={1.2} strokeScaleEnabled={false} dash={[4, 3]} listening={false} />
                {pl.snap && <SnapFx guides={pl.snap.guides} corners={pl.snap.corners} centre={pl.snap.centre} inv={inv} />}
                {FIXTURE_KINDS.includes(kind) && (() => {
                  // Tell the designer before they click whether shoppers will use it there.
                  const z = fixtureZone({ kind, x: pl.x, y: pl.y }, fp.zones);
                  const text = z ? `In ${z.name}` : 'Outside a zone · shoppers will ignore it';
                  return (
                    <Label x={pl.x * PPM} y={(pl.y - pl.depth / 2) * PPM - 8 * inv} listening={false}>
                      <Tag fill={z ? '#3e5c41' : '#9a6512'} cornerRadius={4 * inv} pointerDirection="down" pointerWidth={8 * inv} pointerHeight={5 * inv} opacity={0.92} />
                      <Text text={text} fontSize={fs} fill="#ffffff" fontStyle="600" padding={4 * inv} />
                    </Label>
                  );
                })()}
              </>
            );
          })()}
          {/* Alt / Option-drag: an outline stays where the originals are; the drop makes the copies */}
          {dragging && altHeld && dragging.kind === 'object' && fp.objects.filter((o) => dragging.ids.includes(o.id)).map((o) => (
            <Rect key={'alt' + o.id} x={o.x * PPM} y={o.y * PPM} offsetX={(o.width * PPM) / 2} offsetY={(o.depth * PPM) / 2} width={o.width * PPM} height={o.depth * PPM} rotation={o.rotation} stroke="#547a65" strokeWidth={1.2} strokeScaleEnabled={false} dash={[4, 3]} fill={objFill(o)} opacity={0.45} listening={false} />
          ))}
          {dragging && altHeld && dragging.kind === 'zone' && fp.zones.filter((z) => dragging.ids.includes(z.id)).map((z) => {
            const b = zoneBox(z);
            return <Rect key={'alt' + z.id} x={b.minX * PPM} y={b.minY * PPM} width={(b.maxX - b.minX) * PPM} height={(b.maxY - b.minY) * PPM} stroke="#547a65" strokeWidth={1.2} strokeScaleEnabled={false} dash={[4, 3]} listening={false} />;
          })}
          {snapFx && <SnapFx guides={snapFx.guides} corners={snapFx.corners} centre={snapFx.centre} inv={inv} />}
          {drag && tool === 'zone' && ed.zoneShape === 'ellipse' && (
            <>
              <Ellipse x={((drag.a.x + drag.b.x) / 2) * PPM} y={((drag.a.y + drag.b.y) / 2) * PPM} radiusX={(Math.abs(drag.b.x - drag.a.x) / 2) * PPM} radiusY={(Math.abs(drag.b.y - drag.a.y) / 2) * PPM} fill="#547a65" opacity={0.14} stroke="#547a65" strokeWidth={1.2} strokeScaleEnabled={false} dash={[5, 3]} listening={false} />
              <Rect x={Math.min(drag.a.x, drag.b.x) * PPM} y={Math.min(drag.a.y, drag.b.y) * PPM} width={Math.abs(drag.b.x - drag.a.x) * PPM} height={Math.abs(drag.b.y - drag.a.y) * PPM} stroke="#547a65" strokeWidth={0.75} strokeScaleEnabled={false} dash={[2, 4]} opacity={0.5} listening={false} />
              <Text x={drag.b.x * PPM + 8 * inv} y={drag.b.y * PPM + 8 * inv} text={`${Math.abs(drag.b.x - drag.a.x).toFixed(1)} × ${Math.abs(drag.b.y - drag.a.y).toFixed(1)} m`} fontSize={fs} fill="#547a65" fontStyle="600" listening={false} />
            </>
          )}
          {tool === 'zone' && ed.zoneShape === 'polygon' && (ed.zoneDraft.length > 0 || cursorPt) && (() => {
            const pts = ed.zoneDraft;
            const cur = cursorPt ? clampPoint(snapPt(cursorPt), fp) : null;
            const closing = !!cursorPt && closesOutline(pts, cursorPt, 12 / (view.scale * PPM));
            const outline = [...pts, ...(cur && !closing ? [cur] : [])];
            const area = outline.length >= 3 ? polygonArea(outline) : 0;
            return (
              <>
                {outline.length >= 3 && <Line points={outline.flatMap((q) => [q.x * PPM, q.y * PPM])} closed fill="#547a65" opacity={0.12} listening={false} />}
                {outline.length >= 2 && <Line points={outline.flatMap((q) => [q.x * PPM, q.y * PPM])} stroke="#547a65" strokeWidth={1.5} strokeScaleEnabled={false} dash={[5, 3]} closed={closing} listening={false} />}
                {pts.map((q, i) => (
                  <Circle key={i} x={q.x * PPM} y={q.y * PPM} radius={(i === 0 && closing ? 7 : 4) * inv} fill={i === 0 ? '#ffffff' : '#547a65'} stroke="#547a65" strokeWidth={i === 0 ? 2 : 0} strokeScaleEnabled={false} listening={false} />
                ))}
                {cur && !pts.length && <Circle x={cur.x * PPM} y={cur.y * PPM} radius={4 * inv} fill="#547a65" opacity={0.6} listening={false} />}
                {cur && pts.length > 0 && (
                  <Text x={cur.x * PPM + 10 * inv} y={cur.y * PPM + 10 * inv} fontSize={fs} fill="#547a65" fontStyle="600" listening={false}
                    text={closing ? `Close the shape · ${area.toFixed(1)} m²` : pts.length >= 2 ? `${area.toFixed(1)} m² · Enter to finish` : `${dist(pts[pts.length - 1], cur).toFixed(1)} m`} />
                )}
              </>
            );
          })()}
          {drag && tool === 'zone' && ed.zoneShape === 'rect' && (
            <>
              <Rect x={Math.min(drag.a.x, drag.b.x) * PPM} y={Math.min(drag.a.y, drag.b.y) * PPM} width={Math.abs(drag.b.x - drag.a.x) * PPM} height={Math.abs(drag.b.y - drag.a.y) * PPM} fill="#547a65" opacity={0.12} stroke="#547a65" strokeWidth={1} strokeScaleEnabled={false} dash={[5, 3]} listening={false} />
              <Text x={drag.b.x * PPM + 8 * inv} y={drag.b.y * PPM + 8 * inv} text={`${Math.abs(drag.b.x - drag.a.x).toFixed(1)} × ${Math.abs(drag.b.y - drag.a.y).toFixed(1)} m`} fontSize={fs} fill="#547a65" fontStyle="600" listening={false} />
            </>
          )}
          {tool === 'walkpath' && (ed.draftPath.length > 0 || extending) && (
            <>
              <Line
                points={[...(extending ? [extending.nodes[extending.nodes.length - 1]] : []), ...ed.draftPath, ...(cursorPt ? [snap ? tileCentre(tileOf(cursorPt)) : cursorPt] : [])].flatMap((n) => [n.x * PPM, n.y * PPM])}
                stroke={PATH_COLOR[ed.pathMode]}
                strokeWidth={2}
                strokeScaleEnabled={false}
                dash={[6, 4]}
                listening={false}
              />
              {ed.draftPath.map((n, i) => (
                <Circle key={i} x={n.x * PPM} y={n.y * PPM} radius={4 * inv} fill={PATH_COLOR[ed.pathMode]} listening={false} />
              ))}
            </>
          )}
          {(measure || (drag && tool === 'measure')) &&
            (() => {
              const m = drag && tool === 'measure' ? drag : measure!;
              return (
                <Group listening={false}>
                  <Line points={[m.a.x * PPM, m.a.y * PPM, m.b.x * PPM, m.b.y * PPM]} stroke="#d17a00" strokeWidth={1.5} strokeScaleEnabled={false} dash={[6, 3]} />
                  <Circle x={m.a.x * PPM} y={m.a.y * PPM} radius={3 * inv} fill="#d17a00" />
                  <Circle x={m.b.x * PPM} y={m.b.y * PPM} radius={3 * inv} fill="#d17a00" />
                  <Text {...measureLabelProps(m, inv, fs)} />
                </Group>
              );
            })()}
        </Layer>
      </Stage>
    </div>
  );
}

/** Marks the grid corner the pointer has locked onto. */
function CornerMark({ x, y, inv }: { x: number; y: number; inv: number }) {
  const st = { stroke: '#547a65', strokeWidth: 1.5 * inv, listening: false };
  return (
    <>
      <Circle x={x} y={y} radius={5 * inv} {...st} fill="rgba(84,122,101,0.18)" />
      <Line points={[x - 9 * inv, y, x + 9 * inv, y]} {...st} />
      <Line points={[x, y - 9 * inv, x, y + 9 * inv]} {...st} />
    </>
  );
}

/** Snap feedback: an edge on a grid line in the editor green; a centre in a grid cell, or centred on a zone, object or
 *  the store, as a dashed line with a square on the item's centre; alignment to another item as a pink guide (as in
 *  design tools); a crosshair on each locked grid corner. */
function SnapFx({ guides, corners, centre, inv }: { guides: Guide[]; corners: Pt[]; centre?: Pt; inv: number }) {
  const ext = 0.4; // guides run a little past what they join
  return (
    <Group listening={false}>
      {guides.map((g, i) => {
        const pts = g.axis === 'x' ? [g.v * PPM, (g.from - ext) * PPM, g.v * PPM, (g.to + ext) * PPM] : [(g.from - ext) * PPM, g.v * PPM, (g.to + ext) * PPM, g.v * PPM];
        if (g.kind === 'align') return <Line key={i} points={pts} stroke="#d6336c" strokeWidth={1} strokeScaleEnabled={false} dash={g.centre ? [2, 3] : [4, 3]} />;
        if (g.kind === 'cell' || g.centre) return <Line key={i} points={pts} stroke="#547a65" strokeWidth={1.2} strokeScaleEnabled={false} dash={[2, 3]} opacity={0.9} />;
        return <Line key={i} points={pts} stroke="#547a65" strokeWidth={1.5} strokeScaleEnabled={false} opacity={0.8} />;
      })}
      {corners.map((c, i) => <CornerMark key={i} x={c.x * PPM} y={c.y * PPM} inv={inv} />)}
      {centre && <Rect x={centre.x * PPM - 5 * inv} y={centre.y * PPM - 5 * inv} width={10 * inv} height={10 * inv} stroke="#547a65" strokeWidth={1.5 * inv} fill="rgba(84,122,101,0.25)" />}
    </Group>
  );
}

/** The on-canvas size of a zone label (Konva's default font, weight 600), in canvas units. */
let labelMeasurer: Konva.Text | null = null;
function measureLabel(text: string, fontSize: number) {
  labelMeasurer ??= new Konva.Text({ fontStyle: '600' });
  labelMeasurer.fontSize(fontSize);
  return labelMeasurer.measureSize(text);
}
