import type { View2D } from '../editor/viewTransform';
import { create } from 'zustand';
import type { FloorPlan, StageId, WalkpathMode } from '../domain/types';
import type { GondolaFinish, GondolaSize } from '../domain/gondola';
import type { ZoneShape } from '../domain/zoneShape';
import { isDoorKind, type DoorKind } from '../domain/doorTypes';

export type Tool =
  | 'select' | 'move' | 'pan' | 'wall' | 'entrance' | 'exit' | 'door' | 'window'
  | 'shelf' | 'gondola' | 'table' | 'checkout' | 'pillar' | 'zone' | 'walkpath' | 'measure';

export type SelectionKind = 'object' | 'zone' | 'path';
export interface Selection { kind: SelectionKind; ids: string[] }
export type CameraPreset = 'iso' | 'top' | 'eye';

export interface Layers {
  architecture: boolean;
  fixtures: boolean;
  zones: boolean;
  walkpaths: boolean;
  underlay: boolean;
  dimensions: boolean;
  categoryColours: boolean;
}

interface EditorState {
  stage: StageId;
  setStage: (s: StageId) => void;
  tool: Tool;
  setTool: (t: Tool) => void;
  selection: Selection;
  select: (sel: Selection) => void;
  clearSelection: () => void;
  view: '2d' | '3d';
  setView: (v: '2d' | '3d') => void;
  snap: boolean;
  grid: boolean;
  /** 3D: walls and the imported model's shell are drawn see-through. */
  seeThrough: boolean;
  toggle: (k: 'snap' | 'grid' | 'seeThrough') => void;
  layers: Layers;
  toggleLayer: (k: keyof Layers) => void;
  camera: 'perspective' | 'orthographic';
  setCamera: (c: 'perspective' | 'orthographic') => void;
  cameraPreset: { name: CameraPreset; nonce: number };
  applyCameraPreset: (n: CameraPreset) => void;
  fitNonce: number;
  /** 2D view transform (shared: Canvas2D writes it, the scale bar reads it). */
  view2d: View2D;
  setView2d: (v: View2D) => void;
  fit: () => void;
  /** A step zoom from the toolbar (×factor about the canvas centre); Canvas2D applies it when `n` changes. */
  zoomReq: { factor: number; n: number };
  zoomBy: (factor: number) => void;
  /** The scale Fit last chose, so the toolbar can show the zoom as a percentage of the whole plan (100% = fitted). */
  fitScale: number;
  setFitScale: (s: number) => void;
  pathMode: WalkpathMode;
  setPathMode: (m: WalkpathMode) => void;
  /** Walkpath currently being drawn (new nodes only when extending). */
  draftPath: { x: number; y: number }[];
  setDraftPath: (n: { x: number; y: number }[]) => void;
  /** Path the draft is appended to, or null when drawing a new path. */
  extendPathId: string | null;
  /** Walkpath tool continuing from the last node of an existing path. */
  startExtend: (id: string) => void;
  /** Clear the draft and commit it (a new path of 2+ nodes, or nodes appended to extendPathId), selecting the path. Returns its id, or null if nothing was committed. */
  finishDraft: () => string | null;
  /** Hovered ids (one from a canvas, several from a catalogue kind); 2D and 3D show the hover look on each. */
  /** The Draw zone tool's shape, and a free shape's corners while it is being drawn (metres). */
  zoneShape: ZoneShape;
  setZoneShape: (s: ZoneShape) => void;
  zoneDraft: { x: number; y: number }[];
  setZoneDraft: (pts: { x: number; y: number }[]) => void;
  hoverIds: string[];
  setHover: (id: string | null) => void;
  setHoverIds: (ids: string[]) => void;
  /** Angle (0..315, 45° steps) the Shelf/Gondola/Fixture tool places at; read by placement(); 0 on every tool change (PLAN-9). */
  placeRotation: number;
  setPlaceRotation: (deg: number) => void;
  /** Size and finish the Gondola tool places (PLAN-7 G4: L, light). */
  gondolaPick: { size: GondolaSize; finish: GondolaFinish };
  /** The door type the Door tool places (the last one picked); the Door tool is the tool of that kind. */
  doorKind: DoorKind;
  setGondolaPick: (p: Partial<{ size: GondolaSize; finish: GondolaFinish }>) => void;
  /** Drop selected ids that no longer exist (after undo/redo/delete; PLAN-7 G10). */
  pruneSelection: (fp: Pick<FloorPlan, 'objects' | 'zones' | 'walkpaths'>) => void;
}

type Pt = { x: number; y: number };
type DraftCommit = (nodes: Pt[], extendPathId: string | null, mode: WalkpathMode) => string | null;
let commitDraft: DraftCommit = () => null;
/** Wired up by editor/actions.ts; the store cannot import the actions without loading the project store. */
export const setDraftCommit = (f: DraftCommit) => void (commitDraft = f);

const STAGE_IDS: StageId[] = ['import', 'editor', 'context', 'scenario', 'simulation', 'results'];
function initialStage(): StageId {
  const h = (typeof window !== 'undefined' ? window.location.hash : '').replace('#/', '') as StageId;
  return STAGE_IDS.includes(h) ? h : 'import';
}

export const useEditor = create<EditorState>((set, get) => ({
  stage: initialStage(),
  setStage: (stage) => set({ stage }),
  tool: 'select',
  // Leaving the Walkpath tool keeps the draft as a path (Esc clears the draft first to cancel it).
  setTool: (tool) => {
    if (get().tool === 'walkpath' && tool !== 'walkpath') get().finishDraft();
    set({ tool, draftPath: [], extendPathId: null, placeRotation: 0, zoneDraft: [], ...(isDoorKind(tool) ? { doorKind: tool } : {}) });
  },
  selection: { kind: 'object', ids: [] },
  select: (selection) => set({ selection }),
  clearSelection: () => set({ selection: { kind: 'object', ids: [] } }),
  view: '2d',
  setView: (view) => {
    if (view !== get().view) get().finishDraft();
    set({ view, zoneDraft: [] });
  },
  snap: true,
  grid: true,
  seeThrough: false,
  toggle: (k) => set((s) => ({ [k]: !s[k] }) as Partial<EditorState>),
  layers: { architecture: true, fixtures: true, zones: true, walkpaths: true, underlay: false, dimensions: true, categoryColours: true },
  toggleLayer: (k) => set((s) => ({ layers: { ...s.layers, [k]: !s.layers[k] } })),
  camera: 'perspective',
  setCamera: (camera) => set({ camera }),
  cameraPreset: { name: 'iso', nonce: 0 },
  applyCameraPreset: (name) => set((s) => ({ cameraPreset: { name, nonce: s.cameraPreset.nonce + 1 } })),
  fitNonce: 0,
  fit: () => set((s) => ({ fitNonce: s.fitNonce + 1 })),
  zoomReq: { factor: 1, n: 0 },
  zoomBy: (factor) => set((s) => ({ zoomReq: { factor, n: s.zoomReq.n + 1 } })),
  fitScale: 1,
  setFitScale: (fitScale) => set({ fitScale }),
  view2d: { scale: 1, x: 40, y: 60 },
  setView2d: (view2d) => set({ view2d }),
  pathMode: 'preferred',
  setPathMode: (pathMode) => set({ pathMode }),
  draftPath: [],
  setDraftPath: (draftPath) => set({ draftPath }),
  extendPathId: null,
  startExtend: (id) => {
    if (get().tool === 'walkpath') get().finishDraft();
    set({ tool: 'walkpath', draftPath: [], extendPathId: id }); // stays in the current view (PLAN-5 C5)
  },
  finishDraft: () => {
    const { draftPath, extendPathId, pathMode } = get();
    set({ draftPath: [], extendPathId: null });
    return commitDraft(draftPath, extendPathId, pathMode);
  },
  zoneShape: 'rect',
  setZoneShape: (zoneShape) => set({ zoneShape, zoneDraft: [] }),
  zoneDraft: [],
  setZoneDraft: (zoneDraft) => set({ zoneDraft }),
  hoverIds: [],
  setHover: (id) => set({ hoverIds: id ? [id] : [] }),
  setHoverIds: (hoverIds) => set({ hoverIds }),
  placeRotation: 0,
  setPlaceRotation: (deg) => set({ placeRotation: ((deg % 360) + 360) % 360 }),
  gondolaPick: { size: 'L', finish: 'light' },
  doorKind: 'entrance',
  setGondolaPick: (p) => set((s) => ({ gondolaPick: { ...s.gondolaPick, ...p } })),
  pruneSelection: (fp) => {
    const { selection } = get();
    const list = selection.kind === 'object' ? fp.objects : selection.kind === 'zone' ? fp.zones : fp.walkpaths;
    const ids = selection.ids.filter((id) => list.some((x) => x.id === id));
    if (ids.length !== selection.ids.length) set({ selection: { kind: selection.kind, ids } });
  },
}));
