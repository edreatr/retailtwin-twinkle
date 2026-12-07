import { Box, Check, Eye, Grid3x3, Layers as LayersIcon, Magnet, Maximize, Redo2, RotateCcw, SlidersHorizontal, Square as SquareIcon, Undo2, ZoomIn } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Badge, Button, IconButton, Segmented, cx } from '../components/ui';
import { findInvalidObjectIds, fixturesOutsideZones } from '../domain/geometry';
import { ZONE_SHAPES } from '../domain/zoneShape';
import { isDoorKind } from '../domain/doorTypes';
import { ZoneShapePicker } from '../editor/DesignFlow';
import { DoorTypePicker } from '../editor/DoorTypePicker';
import { Canvas2D, useCursor } from '../editor/Canvas2D';
import { DesignFlow } from '../editor/DesignFlow';
import { Inspector } from '../editor/Inspector';
import { ScaleBar } from '../editor/ScaleBar';
import { PlanRulers } from '../editor/PlanRulers';
import { Scene3D } from '../editor/Scene3D';
import { isWalkKey } from '../editor/Walk3D';
import { entryTool, LAYER_LABELS, TOOL_HINT, TOOL_KEYS, TOOLS, toolInfo } from '../editor/ToolPanel';
import { cancelZoneShape, finishZoneShape, zoneDraftOpen, canRotate, deleteSelection, duplicateSelection, endWallChain, finishWalkpath, nudgeSelection, removeLastDraftPoint, rotateSelection, wallChainOpen } from '../editor/actions';
import { unreachableZones } from '../domain/progress';
import { useEditor } from '../store/editorStore';
import { useProject } from '../store/projectStore';

/**
 * Design: the guided steps on the left (editor/DesignFlow.tsx), the plan in the middle, and a properties panel on the
 * right only while something is selected or being placed. The canvas keeps just the view controls, the four
 * navigation tools, and a note of the active tool with how to stop it; drawing tools live in their steps.
 */

function StatusBar() {
  const pt = useCursor((s) => s.pt);
  const fp = useProject((s) => s.project.floorPlan);
  const sel = useEditor((s) => s.selection);
  const snap = useEditor((s) => s.snap);
  const view = useEditor((s) => s.view);
  return (
    <div className="arch-statusbar" role="status">
      <div className="arch-statusbar-wide"><span>Cursor</span><strong className="tnum">{view === '2d' && pt ? `X ${pt.x.toFixed(2)}   Y ${pt.y.toFixed(2)} m` : '—'}</strong></div>
      <div><span>Snap</span><strong>{snap ? 'On' : 'Off'}</strong></div>
      <div className="arch-statusbar-wide"><span>Selection</span><strong>{sel.ids.length ? `${sel.ids.length} ${sel.kind}${sel.ids.length > 1 ? 's' : ''}` : 'Nothing selected'}</strong></div>
      <div><span>Footprint</span><strong className="tnum">{fp.widthM.toFixed(1)} × {fp.depthM.toFixed(1)} m</strong></div>
      <div><span>Area</span><strong className="tnum">{(fp.widthM * fp.depthM).toFixed(0)} m²</strong></div>
      <div><span>Objects</span><strong className="tnum">{fp.objects.length}</strong></div>
      <div><span>Zones</span><strong className="tnum">{fp.zones.length}</strong></div>
    </div>
  );
}

/** A small menu of view settings (grid, snap, camera, see-through, layers), kept out of the way of the plan. */
function ViewMenu() {
  const ed = useEditor();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
    document.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('pointerdown', down, true); window.removeEventListener('keydown', key, true); };
  }, [open]);
  const Row = ({ on, label, icon, onClick }: { on: boolean; label: string; icon?: ReactNode; onClick: () => void }) => (
    <button role="menuitemcheckbox" aria-checked={on} onClick={onClick} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12.5px] text-ink-2 hover:bg-sunken">
      <span className="w-4 text-mute">{icon}</span>
      <span className="flex-1">{label}</span>
      {on && <Check size={14} strokeWidth={2.5} className="text-accent" />}
    </button>
  );
  return (
    <div ref={root} className="relative">
      <Button size="sm" variant="ghost" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} active={open}>
        <SlidersHorizontal size={13} /> View
      </Button>
      {open && (
        <div role="menu" className="dp-menu absolute right-0 top-full z-30 mt-1.5 w-60 rounded-xl border border-line bg-panel p-1.5 shadow-panel">
          {ed.view === '3d' && (
            <div className="px-2 pb-2 pt-1">
              <div className="mb-1.5 text-[11px] font-medium text-mute">Camera</div>
              <Segmented size="sm" block value={ed.camera} onChange={ed.setCamera} options={[{ value: 'perspective', label: 'Perspective' }, { value: 'orthographic', label: 'Orthographic' }]} />
            </div>
          )}
          <Row on={ed.grid} label="Grid" icon={<Grid3x3 size={14} />} onClick={() => ed.toggle('grid')} />
          {ed.view === '2d' && <Row on={ed.snap} label="Snap to grid, edges and centres" icon={<Magnet size={14} />} onClick={() => ed.toggle('snap')} />}
          {ed.view === '3d' && <Row on={ed.seeThrough} label="See-through walls" icon={<Eye size={14} />} onClick={() => ed.toggle('seeThrough')} />}
          <div className="mx-2 my-1.5 border-t border-line" />
          <div className="flex items-center gap-1.5 px-2 pb-1 text-[11px] font-medium text-mute"><LayersIcon size={12} /> Show on the plan</div>
          {LAYER_LABELS.map((l) => <Row key={l.key} on={ed.layers[l.key]} label={l.label} onClick={() => ed.toggleLayer(l.key)} />)}
        </div>
      )}
    </div>
  );
}

function CanvasToolbar({ inspectorShown, inspectorOpen, onToggleInspector }: { inspectorShown: boolean; inspectorOpen: boolean; onToggleInspector: () => void }) {
  const ed = useEditor();
  const { undo, redo } = useProject.getState();
  const canUndo = useProject((s) => s.past.length > 0);
  const canRedo = useProject((s) => s.future.length > 0);
  const bar = 'editor-bar pointer-events-auto flex items-center gap-1 rounded-xl border border-line bg-panel p-1 shadow-panel';
  return (
    <div className="editor-view-toolbar pointer-events-none absolute inset-x-3 top-3 z-10 flex flex-wrap items-start justify-between gap-2">
      <div className={bar}>
        <Segmented size="sm" value={ed.view} onChange={ed.setView} options={[{ value: '2d', label: '2D plan' }, { value: '3d', label: '3D view' }]} />
        <span className="mx-0.5 h-5 w-px bg-line" />
        <IconButton className="soft-button-quiet" title="Undo (Ctrl+Z)" disabled={!canUndo} onClick={undo}><Undo2 size={15} /></IconButton>
        <IconButton className="soft-button-quiet" title="Redo (Ctrl+Shift+Z)" disabled={!canRedo} onClick={redo}><Redo2 size={15} /></IconButton>
      </div>
      <div className={cx(bar, 'flex-wrap justify-end')}>
        {ed.view === '2d' ? (
          <Button size="sm" variant="ghost" onClick={ed.fit}><Maximize size={13} /> Fit</Button>
        ) : (
          <>
            <Button size="sm" variant="ghost" active={ed.cameraPreset.name === 'iso'} onClick={() => ed.applyCameraPreset('iso')}><Box size={13} /> Iso</Button>
            <Button size="sm" variant="ghost" active={ed.cameraPreset.name === 'top'} onClick={() => ed.applyCameraPreset('top')}><SquareIcon size={13} /> Top-down</Button>
            <Button size="sm" variant="ghost" active={ed.cameraPreset.name === 'eye'} onClick={() => { ed.setCamera('perspective'); ed.applyCameraPreset('eye'); }}><ZoomIn size={13} /> Eye level</Button>
            <IconButton className="soft-button-quiet" title="Reset camera" onClick={() => ed.applyCameraPreset(ed.cameraPreset.name)}><RotateCcw size={15} /></IconButton>
          </>
        )}
        <span className="mx-0.5 h-5 w-px bg-line" />
        <ViewMenu />
        {inspectorShown && (
          <IconButton className="editor-mobile-panel-button soft-button-quiet" title={inspectorOpen ? 'Hide properties' : 'Show properties'} active={inspectorOpen} aria-expanded={inspectorOpen} onClick={onToggleInspector}>
            <SlidersHorizontal size={15} />
          </IconButton>
        )}
      </div>
    </div>
  );
}

/** Select, Move, Pan and Measure stay on the canvas whatever step is open. */
function NavigateTools() {
  const tool = useEditor((s) => s.tool);
  const setTool = useEditor((s) => s.setTool);
  return (
    <div className="editor-bar editor-nav-tools pointer-events-auto absolute left-3 top-1/2 z-10 flex -translate-y-1/2 flex-col gap-0.5 rounded-xl border border-line bg-panel p-1 shadow-panel" role="toolbar" aria-label="Navigate" aria-orientation="vertical">
      {TOOLS.filter((t) => t.group === 'Navigate').map((t) => (
        <button
          key={t.id}
          aria-label={`${t.label} (${t.key})`}
          aria-pressed={tool === t.id}
          onClick={() => setTool(t.id)}
          className={cx('dp-tip-host relative flex h-8 w-8 items-center justify-center rounded-lg transition-[background-color,transform] duration-150 active:scale-[0.94]', tool === t.id ? 'bg-accent-soft text-accent-ink' : 'text-ink-2 hover:bg-sunken')}
        >
          {t.icon}
          <span className="dp-tip absolute left-full top-1/2 ml-2.5 flex -translate-y-1/2 items-center gap-1.5 whitespace-nowrap rounded-md bg-ink px-2 py-1 text-[11.5px] font-medium text-white shadow-panel dp-dark" aria-hidden>
            {t.label} <kbd>{t.key}</kbd>
          </span>
        </button>
      ))}
    </div>
  );
}

/** Fixtures outside every zone, said once at the top of the plan, with a way to see them. */
function OutsideZonesNotice() {
  const fp = useProject((s) => s.project.floorPlan);
  const tool = useEditor((s) => s.tool);
  if (!fp.zones.length || tool === 'zone') return null; // before any zone, everything is outside: the Zones step says so
  const outside = fixturesOutsideZones(fp.objects, fp.zones);
  const cut = unreachableZones(fp).length;
  const cutNote = cut > 0 && <span className="dp-fade-up pointer-events-none editor-plan-notice-2 absolute left-1/2 top-[96px] z-10 -translate-x-1/2 whitespace-nowrap rounded-full border border-warn/40 bg-panel px-3 py-1 text-[12px] text-ink-2 shadow-panel" role="status"><b className="font-semibold text-ink">{cut} zone{cut === 1 ? '' : 's'} can't be reached</b> from any entrance</span>;
  if (!outside.length) return cutNote || null;
  const ids = outside.map((o) => o.id);
  return (<>
    {cutNote}
    <div className="editor-plan-notice dp-fade-up pointer-events-auto absolute left-1/2 top-[60px] z-10 flex -translate-x-1/2 items-center gap-2.5 whitespace-nowrap rounded-full border border-warn/40 bg-panel py-1 pl-3 pr-1 text-[12px] text-ink-2 shadow-panel" role="status">
      <span className="h-2 w-2 shrink-0 rounded-full border border-dashed border-warn bg-warn/30" aria-hidden />
      <span><b className="font-semibold text-ink">{outside.length} fixture{outside.length === 1 ? ' is' : 's are'} outside a zone</b> · shoppers walk past {outside.length === 1 ? 'it' : 'them'}</span>
      <button
        className="rounded-full bg-sunken px-2.5 py-1 font-medium text-accent-ink transition-colors hover:bg-accent-soft"
        onMouseEnter={() => useEditor.getState().setHoverIds(ids)}
        onMouseLeave={() => useEditor.getState().setHoverIds([])}
        onClick={() => useEditor.getState().select({ kind: 'object', ids })}
      >
        Show
      </button>
    </div>
  </>);
}

/** While a drawing or placing tool is on: which one, what to do, and how to stop. */
function ActiveToolNote() {
  const tool = useEditor((s) => s.tool);
  const placeRotation = useEditor((s) => s.placeRotation);
  const zoneShape = useEditor((s) => s.zoneShape);
  if (['select', 'move', 'pan'].includes(tool)) return null;
  const t = toolInfo(tool);
  const hint = tool === 'zone' ? ZONE_SHAPES.find((z) => z.id === zoneShape)!.hint : TOOL_HINT[tool];
  return (
    <div className="dp-tool-note dp-dark pointer-events-auto absolute bottom-3 left-1/2 z-10 flex w-max max-w-[min(720px,calc(100%-2rem))] -translate-x-1/2 items-center gap-2.5 rounded-xl bg-ink/95 px-3 py-2 text-[12px] text-white shadow-[0_8px_24px_-8px_rgb(0_0_0/0.35)] backdrop-blur" role="status">
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/12 [&>svg]:h-4 [&>svg]:w-4">{t?.icon}</span>
      <span className="min-w-0 leading-snug"><b className="font-semibold">{t?.label ?? tool}{placeRotation && ['shelf', 'gondola', 'table'].includes(tool) ? ` · ${placeRotation}°` : ''}</b> <span className="text-white/80">{hint}</span></span>
      {tool === 'zone' && <span className="shrink-0"><ZoneShapePicker dark /></span>}
      {isDoorKind(tool) && <span className="shrink-0"><DoorTypePicker dark value={tool} onChange={(k) => useEditor.getState().setTool(k)} /></span>}
      <button onClick={() => useEditor.getState().setTool('select')} className="flex shrink-0 items-center gap-1.5 rounded-md bg-white/15 px-2 py-1 font-medium transition-colors hover:bg-white/25 active:scale-[0.97]" title="Back to Select">
        Done <kbd>Esc</kbd>
      </button>
    </div>
  );
}

/** Editor-wide shortcuts; `closePanels` is the mobile panel reset on Esc. */
export function handleEditorKey(e: KeyboardEvent, closePanels: () => void = () => {}) {
  if ((e.target as HTMLElement | null)?.closest?.('input,textarea,select,[contenteditable]')) return;
  if (isWalkKey(e)) return; // Eye level: W/A/S/D walk (Walker), so the W wall / S shelf tool keys stand aside
  const ed = useEditor.getState();
  const pr = useProject.getState();
  const mod = e.metaKey || e.ctrlKey;
  const k = e.key.toLowerCase();
  if (((mod && k === 'z' && !e.shiftKey) || e.key === 'Backspace') && removeLastDraftPoint()) {
    e.preventDefault(); // an open draft takes Ctrl+Z / Backspace: no project undo, no delete (C1)
  } else if (mod && k === 'z') {
    e.preventDefault();
    e.shiftKey ? pr.redo() : pr.undo();
  } else if (mod && k === 'y') {
    e.preventDefault();
    pr.redo();
  } else if (mod && k === 'd') {
    e.preventDefault();
    duplicateSelection();
  } else if (mod && k === 's') {
    e.preventDefault();
    pr.save();
  } else if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault();
    deleteSelection();
  } else if (e.key === 'Enter' && ed.tool === 'wall') {
    endWallChain();
  } else if (e.key === 'Enter' && zoneDraftOpen()) {
    finishZoneShape(); // a free-shape zone closes on Enter
  } else if (e.key === 'Escape' && zoneDraftOpen()) {
    cancelZoneShape(); // the first Esc drops the unfinished shape and keeps the Draw zone tool
  } else if (e.key === 'Enter' && ed.tool === 'walkpath') {
    finishWalkpath(); // both views (PLAN-5 C3)
  } else if (e.key === 'Escape' && wallChainOpen()) {
    endWallChain(); // the first Esc ends the chain and keeps the Wall tool (G6)
  } else if (e.key === 'Escape') {
    closePanels();
    ed.setDraftPath([]);
    ed.clearSelection();
    ed.setTool('select');
  } else if (e.key.startsWith('Arrow')) {
    e.preventDefault();
    const step = e.shiftKey ? 0.5 : 0.1;
    nudgeSelection(e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0, e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0);
  } else if (!mod && k === 'r' && canRotate(ed.selection, pr.project.floorPlan.objects, ed.tool)) {
    e.preventDefault();
    rotateSelection(e.shiftKey ? 45 : -45);
  } else if (!mod && TOOL_KEYS[k]) {
    ed.setTool(entryTool(TOOL_KEYS[k])); // E: the Door tool, with the last door type chosen
  }
}

export function EditorPage() {
  const view = useEditor((s) => s.view);
  const project = useProject((s) => s.project);
  const eye = useEditor((s) => s.cameraPreset.name === 'eye');
  const selection = useEditor((s) => s.selection);
  const tool = useEditor((s) => s.tool);
  const fp = project.floorPlan;
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const inspectorShown = selection.ids.length > 0 || ['shelf', 'gondola', 'table'].includes(tool);
  const invalid = view === '2d' && findInvalidObjectIds(fp.objects, fp.widthM, fp.depthM).size > 0;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => handleEditorKey(e, () => setInspectorOpen(false));
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="dp dp-root">
      <DesignFlow />
      <div className="dp-canvas-col">
        <div className="editor-workspace-row relative flex min-h-0 flex-1 gap-2.5">
          <div className="arch-ed relative min-w-0 flex-1 overflow-hidden" data-view={view}>
            <CanvasToolbar inspectorShown={inspectorShown} inspectorOpen={inspectorOpen} onToggleInspector={() => setInspectorOpen((o) => !o)} />
            {fp.objects.length === 0 && fp.zones.length === 0 && view === '2d' && (
              <div className="pointer-events-none absolute inset-0 z-[5] flex items-center justify-center">
                <div className="dp-fade-up max-w-xs rounded-xl border border-line bg-panel px-5 pb-4 pt-5 text-center text-[12.5px] leading-snug text-ink-2 shadow-panel">
                  <PlanSketch />
                  <div className="mb-1 mt-3 text-[14px] font-semibold text-ink">An empty floor plan</div>
                  Follow the steps on the left: draw the walls, then your zones. Or import a drawing.
                </div>
              </div>
            )}
            {view === '2d' ? <Canvas2D /> : <Scene3D />}
            {view === '2d' && <PlanRulers />}
            <NavigateTools />
            {view === '2d' && <ScaleBar />}
            <ActiveToolNote />
            <OutsideZonesNotice />
            {view === '3d' && eye && (
              <div className="pointer-events-none absolute right-3 bottom-3 z-10 rounded-xl border border-line bg-panel px-3 py-2 text-[11.5px] text-ink-2 shadow-panel">
                <span className="font-semibold text-ink">Walk</span> W A S D · hold Shift to walk faster · drag to look around
              </div>
            )}
            {view === '3d' && ['select', 'move', 'pan'].includes(tool) && (
              <div className="pointer-events-none absolute bottom-3 left-3 z-10 max-w-xs rounded-xl border border-line bg-panel px-3 py-2 text-[11.5px] leading-snug text-mute shadow-panel">
                <div className="mb-0.5 flex items-center gap-1.5 font-semibold text-ink-2"><Badge tone="warn">Generated</Badge> from the 2D plan</div>
                Walls {fp.wallHeight.toFixed(1)} m high; fixture heights use catalogue defaults unless edited.
              </div>
            )}
            {(invalid || (view === '2d' && fp.walkpaths.length > 0)) && (
              <div className="pointer-events-none absolute bottom-3 right-3 z-10 flex flex-col gap-1 rounded-xl border border-line bg-panel px-3 py-2 text-[11.5px] shadow-panel">
                {fp.walkpaths.length > 0 && <Legend color="#1f8a5b" label="Preferred path" dashed />}
                {fp.walkpaths.length > 0 && <Legend color="#d17a00" label="Restricted path" dashed />}
                <Legend color="#c0392b" label={fp.walkpaths.length ? 'Blocked path / invalid object' : 'Invalid object (overlaps or outside)'} />
              </div>
            )}
          </div>
          <Inspector mobileOpen={inspectorOpen} />
        </div>
        <StatusBar />
      </div>
    </div>
  );
}

/** A tiny line drawing of a shop floor for the empty plan: walls with a doorway, a fixture row and a dashed zone. */
function PlanSketch() {
  return (
    <svg viewBox="0 0 120 64" className="mx-auto h-16 w-[120px]" aria-hidden>
      <path d="M4 4 H116 V60 H70 M50 60 H4 Z" fill="none" stroke="var(--color-ink-2)" strokeWidth="2.5" strokeLinejoin="round" />
      <path d="M50 60 a20 20 0 0 1 20 -20" fill="none" stroke="var(--color-mute)" strokeWidth="1" strokeDasharray="2 2" />
      <rect x="12" y="12" width="40" height="30" rx="2" fill="var(--color-accent-soft)" stroke="var(--color-accent)" strokeWidth="1.2" strokeDasharray="4 3" />
      <rect x="18" y="18" width="6" height="18" rx="2" fill="var(--color-accent)" opacity="0.7" />
      <rect x="30" y="18" width="6" height="18" rx="2" fill="var(--color-accent)" opacity="0.7" />
      <rect x="78" y="12" width="30" height="5" rx="1.5" fill="var(--color-line-strong)" />
      <rect x="84" y="28" width="16" height="10" rx="3" fill="var(--color-line-strong)" />
    </svg>
  );
}

function Legend({ color, label, dashed }: { color: string; label: string; dashed?: boolean }) {
  return (
    <div className="flex items-center gap-2 text-ink-2">
      <span className="w-5 border-t-2" style={{ borderColor: color, borderStyle: dashed ? 'dashed' : 'solid' }} />
      {label}
    </div>
  );
}
