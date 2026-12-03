import { zoneUntold } from '../domain/zoneCategories';
import { estimateChecked } from '../domain/categoryEstimate';
import { ArrowLeft, ArrowRight, Box, Eye, Grid3x3, Magnet, Maximize, PanelLeft, Redo2, RotateCcw, SlidersHorizontal, Square as SquareIcon, Undo2, ZoomIn } from 'lucide-react';
import { StoreTypeQuestion } from '../components/StoreTypePicker';
import { useEffect, useState } from 'react';
import { Badge, Button, IconButton, PageHeader, Segmented, cx } from '../components/ui';
import { Canvas2D, useCursor } from '../editor/Canvas2D';
import { Inspector } from '../editor/Inspector';
import { ScaleBar } from '../editor/ScaleBar';
import { Scene3D } from '../editor/Scene3D';
import { StoreCategories } from '../editor/StoreCategories';
import { isWalkKey } from '../editor/Walk3D';
import { TOOL_KEYS, ToolPanel } from '../editor/ToolPanel';
import { canRotate, deleteSelection, duplicateSelection, endWallChain, finishWalkpath, nudgeSelection, removeLastDraftPoint, rotateSelection, wallChainOpen } from '../editor/actions';
import { useEditor } from '../store/editorStore';
import { useProject } from '../store/projectStore';
import { hasCategorisedZone, hasCheckout, storeTypeAnswered } from '../domain/progress';
import { goto } from '../components/AppShell';

function StatusBar() {
  const pt = useCursor((s) => s.pt);
  const fp = useProject((s) => s.project.floorPlan);
  const sel = useEditor((s) => s.selection);
  const snap = useEditor((s) => s.snap);
  const view = useEditor((s) => s.view);
  return (
    <div className="soft-panel-low mx-2 mb-2 flex min-h-[44px] shrink-0 flex-wrap items-center gap-x-4 gap-y-1 rounded-lg px-3 py-1.5 text-[11px] text-mute">
      <span className="tnum w-36">{view === '2d' && pt ? `x ${pt.x.toFixed(2)} m   y ${pt.y.toFixed(2)} m` : '—'}</span>
      <span>Units: metres</span>
      <span>Snap: {snap ? 'on (grid, edges, centres)' : 'off'}</span>
      <span>{sel.ids.length ? `${sel.ids.length} ${sel.kind}${sel.ids.length > 1 ? 's' : ''} selected` : 'No selection'}</span>
      <span className="ml-auto">
        {fp.widthM.toFixed(1)} × {fp.depthM.toFixed(1)} m · {(fp.widthM * fp.depthM).toFixed(0)} m² · {fp.objects.length} objects
      </span>
      <NextStep placement="bar" />
    </div>
  );
}

/** The way on from Design. Dull (disabled) until at least one zone has a category of products sold, with a short
 *  "still to do" hint; once one does, the hint goes and the button turns green. */
/** The way on from Design: at the top (as on the Scenario page) and in the status bar. Dull until the store-type
 *  question is answered and a zone has a category; then the app's primary green, like every other primary button. */
function NextStep({ placement }: { placement: 'top' | 'bar' }) {
  const project = useProject((s) => s.project);
  const typed = storeTypeAnswered(project.context);
  const zoned = hasCategorisedZone(project);
  const told = zoned && !project.context.categories.some(zoneUntold);
  const reviewed = estimateChecked(project.context);
  const till = hasCheckout(project);
  const ready = typed && zoned && told && reviewed && till;
  const todo = [!typed && 'answer “What type of store are you designing for?” (top)', !zoned && 'draw a zone', zoned && !told && 'name or describe every zone', !till && 'add a checkout counter (Fixtures)', told && typed && !reviewed && 'check “Demand per zone” below the plan and press Looks right'].filter(Boolean);
  const button = (
    <Button
      variant="primary"
      size={placement === 'top' ? 'md' : 'sm'}
      disabled={!ready}
      onClick={() => { useProject.getState().markDesignDone(); goto('scenario'); }}
      title={ready ? 'Set the store context, shopper mix and run conditions' : `Still to do: ${todo.join('; ')}`}
      className="shrink-0"
    >
      Continue to Scenario <ArrowRight size={14} />
    </Button>
  );
  if (placement === 'top') return button;
  return (
    <span className="flex items-center gap-2 border-l border-line pl-3">
      {!ready && <span className="text-[11.5px] text-warn">Still to do: {todo.join('; ')}</span>}
      {button}
    </span>
  );
}

function ViewToolbar({ toolsOpen, inspectorOpen, onToggleTools, onToggleInspector }: { toolsOpen: boolean; inspectorOpen: boolean; onToggleTools: () => void; onToggleInspector: () => void }) {
  const ed = useEditor();
  const { undo, redo } = useProject.getState();
  const canUndo = useProject((s) => s.past.length > 0);
  const canRedo = useProject((s) => s.future.length > 0);
  return (
    <div className="editor-view-toolbar pointer-events-none absolute inset-x-3 top-3 z-10 flex items-start justify-between gap-3">
      <div className="soft-panel-low pointer-events-auto flex items-center gap-1 rounded-[14px] p-1">
        <IconButton className="editor-mobile-panel-button" title={toolsOpen ? 'Hide tools' : 'Show tools'} active={toolsOpen} aria-expanded={toolsOpen} onClick={onToggleTools}><PanelLeft size={15} /></IconButton>
        <Segmented
          size="sm"
          value={ed.view}
          onChange={ed.setView}
          options={[
            { value: '2d', label: '2D Plan' },
            { value: '3d', label: '3D View' },
          ]}
        />
        <span className="mx-1 h-5 w-px bg-line" />
        <IconButton title="Undo (Ctrl+Z)" disabled={!canUndo} onClick={undo}><Undo2 size={15} /></IconButton>
        <IconButton title="Redo (Ctrl+Shift+Z)" disabled={!canRedo} onClick={redo}><Redo2 size={15} /></IconButton>
      </div>

      <div className="soft-panel-low pointer-events-auto flex items-center gap-1 rounded-[14px] p-1">
        <IconButton className="editor-mobile-panel-button" title={inspectorOpen ? 'Hide inspector' : 'Show inspector'} active={inspectorOpen} aria-expanded={inspectorOpen} onClick={onToggleInspector}><SlidersHorizontal size={15} /></IconButton>
        {ed.view === '2d' ? (
          <>
            <IconButton title="Toggle grid" active={ed.grid} onClick={() => ed.toggle('grid')}><Grid3x3 size={15} /></IconButton>
            <IconButton title="Toggle snapping" active={ed.snap} onClick={() => ed.toggle('snap')}><Magnet size={15} /></IconButton>
            <span className="mx-1 h-5 w-px bg-line" />
            <Button size="sm" variant="ghost" onClick={ed.fit}><Maximize size={13} /> Fit to view</Button>
          </>
        ) : (
          <>
            <Segmented
              size="sm"
              value={ed.camera}
              onChange={ed.setCamera}
              options={[
                { value: 'perspective', label: 'Perspective' },
                { value: 'orthographic', label: 'Orthographic' },
              ]}
            />
            <span className="mx-1 h-5 w-px bg-line" />
            <Button size="sm" variant="ghost" active={ed.cameraPreset.name === 'iso'} onClick={() => ed.applyCameraPreset('iso')}><Box size={13} /> Iso</Button>
            <Button size="sm" variant="ghost" active={ed.cameraPreset.name === 'top'} onClick={() => ed.applyCameraPreset('top')}><SquareIcon size={13} /> Top-down</Button>
            <Button
              size="sm"
              variant="ghost"
              active={ed.cameraPreset.name === 'eye'}
              onClick={() => {
                ed.setCamera('perspective');
                ed.applyCameraPreset('eye');
              }}
            >
              <ZoomIn size={13} /> Eye level
            </Button>
            <IconButton title="Reset camera" onClick={() => ed.applyCameraPreset(ed.cameraPreset.name)}><RotateCcw size={15} /></IconButton>
            <span className="mx-1 h-5 w-px bg-line" />
            <Button size="sm" variant="ghost" active={ed.seeThrough} title="See through walls (and the imported model's shell)" onClick={() => ed.toggle('seeThrough')}><Eye size={13} /> See-through walls</Button>
            <IconButton title="Toggle grid" active={ed.grid} onClick={() => ed.toggle('grid')}><Grid3x3 size={15} /></IconButton>
          </>
        )}
      </div>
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
    ed.setTool(TOOL_KEYS[k]);
  }
}

export function EditorPage() {
  const view = useEditor((s) => s.view);
  const project = useProject((s) => s.project);
  const eye = useEditor((s) => s.cameraPreset.name === 'eye');
  const fp = project.floorPlan;
  const [toolsOpen, setToolsOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => handleEditorKey(e, () => { setToolsOpen(false); setInspectorOpen(false); });
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="flex h-full flex-col">
      <div className="px-1 pt-1 [&>div]:mb-2">
        <PageHeader
          title="Design"
          description="Draw the store, then zone it: name each zone and say what is there. Shoppers only visit fixtures inside a zone."
          actions={
            <div className="flex gap-2">
              <Button onClick={() => goto('import')}><ArrowLeft size={14} /> Import</Button>
              <NextStep placement="top" />
            </div>
          }
        />
      </div>
      <StoreTypeQuestion />
      <div className="editor-workspace-row relative flex min-h-0 flex-1">
        <ToolPanel mobileOpen={toolsOpen} />
        <div className="soft-canvas-shell relative my-2 min-w-0 flex-1 overflow-hidden rounded-[20px] p-1">
          <ViewToolbar
            toolsOpen={toolsOpen}
            inspectorOpen={inspectorOpen}
            onToggleTools={() => { setToolsOpen((open) => !open); setInspectorOpen(false); }}
            onToggleInspector={() => { setInspectorOpen((open) => !open); setToolsOpen(false); }}
          />
          {fp.objects.length === 0 && view === '2d' && (
            <div className="pointer-events-none absolute inset-0 z-[5] flex items-center justify-center">
              <div className="soft-panel-low rounded-[16px] px-5 py-4 text-center text-[12px] text-mute">
                <div className="mb-1 text-[13px] font-semibold text-ink">Empty floor plan</div>
                Draw walls with the Wall tool (W), or load the sample from the Import stage.
              </div>
            </div>
          )}
          {view === '2d' ? <Canvas2D /> : <Scene3D />}
          {view === '2d' && <ScaleBar />}
          {view === '3d' && eye && (
            <div className="soft-panel-low pointer-events-none absolute right-3 bottom-3 z-10 rounded-[14px] px-3 py-2 text-[11px] text-mute">
              <span className="font-semibold text-ink-2">Walk</span> W A S D · hold Shift to walk faster · drag to look around
            </div>
          )}
          {view === '3d' && (
            <div className="soft-panel-low pointer-events-none absolute bottom-3 left-3 z-10 max-w-sm rounded-[14px] px-3 py-2 text-[11px] text-mute">
              <div className="mb-1 flex items-center gap-1.5 font-semibold text-ink-2">
                <Badge tone="warn">Generated</Badge> 3D from shared 2D geometry
              </div>
              Walls extruded to {fp.wallHeight.toFixed(1)} m; fixture heights use catalogue defaults unless edited.
            </div>
          )}
          <div className={cx('soft-panel-low pointer-events-none absolute bottom-3 right-3 z-10 flex flex-col gap-1 rounded-[14px] px-3 py-2 text-[11px]', view === '3d' && 'hidden')}>
            <Legend color="#1f8a5b" label="Preferred path" dashed />
            <Legend color="#d17a00" label="Restricted path" dashed />
            <Legend color="#c0392b" label="Blocked path / invalid object" />
          </div>
        </div>
        <Inspector mobileOpen={inspectorOpen} />
      </div>
      {/* Below the canvas, so opening it never shrinks the plan much (its review area scrolls within a fixed height). */}
      <div className="[&>div]:mt-0 [&>div]:mb-2"><StoreCategories /></div>
      <StatusBar />
    </div>
  );
}

function Legend({ color, label, dashed }: { color: string; label: string; dashed?: boolean }) {
  return (
    <div className="flex items-center gap-2 text-mute">
      <span className="w-5 border-t-2" style={{ borderColor: color, borderStyle: dashed ? 'dashed' : 'solid' }} />
      {label}
    </div>
  );
}
