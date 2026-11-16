import type { View2D } from '../editor/viewTransform';
import { create } from 'zustand';
import type { StageId, WalkpathMode } from '../domain/types';

export type Tool =
  | 'select' | 'move' | 'pan' | 'wall' | 'entrance' | 'exit' | 'door' | 'window'
  | 'shelf' | 'gondola' | 'fixture' | 'pillar' | 'zone' | 'walkpath' | 'measure';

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
  toggle: (k: 'snap' | 'grid') => void;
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
  activeCategoryId: string | null;
  setActiveCategory: (id: string | null) => void;
  pathMode: WalkpathMode;
  setPathMode: (m: WalkpathMode) => void;
  /** Walkpath currently being drawn. */
  draftPath: { x: number; y: number }[];
  setDraftPath: (n: { x: number; y: number }[]) => void;
  hoverId: string | null;
  setHover: (id: string | null) => void;
}

const STAGE_IDS: StageId[] = ['import', 'editor', 'context', 'scenario', 'simulation', 'results'];
function initialStage(): StageId {
  const h = (typeof window !== 'undefined' ? window.location.hash : '').replace('#/', '') as StageId;
  return STAGE_IDS.includes(h) ? h : 'import';
}

export const useEditor = create<EditorState>((set) => ({
  stage: initialStage(),
  setStage: (stage) => set({ stage }),
  tool: 'select',
  setTool: (tool) => set({ tool, draftPath: [] }),
  selection: { kind: 'object', ids: [] },
  select: (selection) => set({ selection }),
  clearSelection: () => set({ selection: { kind: 'object', ids: [] } }),
  view: '2d',
  setView: (view) => set({ view }),
  snap: true,
  grid: true,
  toggle: (k) => set((s) => ({ [k]: !s[k] }) as Partial<EditorState>),
  layers: { architecture: true, fixtures: true, zones: true, walkpaths: true, underlay: false, dimensions: true, categoryColours: true },
  toggleLayer: (k) => set((s) => ({ layers: { ...s.layers, [k]: !s.layers[k] } })),
  camera: 'perspective',
  setCamera: (camera) => set({ camera }),
  cameraPreset: { name: 'iso', nonce: 0 },
  applyCameraPreset: (name) => set((s) => ({ cameraPreset: { name, nonce: s.cameraPreset.nonce + 1 } })),
  fitNonce: 0,
  fit: () => set((s) => ({ fitNonce: s.fitNonce + 1 })),
  view2d: { scale: 1, x: 40, y: 60 },
  setView2d: (view2d) => set({ view2d }),
  activeCategoryId: null,
  setActiveCategory: (activeCategoryId) => set({ activeCategoryId }),
  pathMode: 'preferred',
  setPathMode: (pathMode) => set({ pathMode }),
  draftPath: [],
  setDraftPath: (draftPath) => set({ draftPath }),
  hoverId: null,
  setHover: (hoverId) => set({ hoverId }),
}));
