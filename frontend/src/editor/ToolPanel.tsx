/**
 * The editor's tools, their shortcuts and hints, the view layers, and the object catalogue. The Design page's steps
 * (editor/DesignFlow.tsx) and the canvas toolbar place them where they are needed.
 */
import {
  AppWindow, BrickWall, ChevronDown, ChevronRight, Columns3, DoorOpen, Hand, MousePointer2, Move, Rows3, Ruler, Shapes, ShoppingCart, Square, SquareDashed,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { catalogueGroups } from '../domain/catalogue';
import { isDoorKind } from '../domain/doorTypes';
import { selectKind } from './actions';
import { cx } from '../components/ui';
import { useEditor, type Layers, type Tool } from '../store/editorStore';
import { useProject } from '../store/projectStore';

export type ToolGroup = 'Navigate' | 'Structure' | 'Fixtures' | 'Zones';

export const TOOLS: { id: Tool; label: string; icon: ReactNode; key?: string; group: ToolGroup }[] = [
  { id: 'select', label: 'Select', icon: <MousePointer2 size={16} />, key: 'V', group: 'Navigate' },
  { id: 'move', label: 'Move', icon: <Move size={16} />, key: 'M', group: 'Navigate' },
  { id: 'pan', label: 'Pan', icon: <Hand size={16} />, key: 'H', group: 'Navigate' },
  { id: 'measure', label: 'Measure', icon: <Ruler size={16} />, key: 'R', group: 'Navigate' },
  { id: 'wall', label: 'Wall', icon: <BrickWall size={16} />, key: 'W', group: 'Structure' },
  // One Door tool for both door types (entrance & exit, staff door): its id stands for both, and
  // picking it places the last type chosen. See domain/doorTypes.ts.
  { id: 'entrance', label: 'Door', icon: <DoorOpen size={16} />, key: 'E', group: 'Structure' },
  { id: 'window', label: 'Window', icon: <AppWindow size={16} />, group: 'Structure' },
  { id: 'pillar', label: 'Pillar', icon: <Square size={16} />, key: 'P', group: 'Structure' },
  { id: 'shelf', label: 'Shelf', icon: <Rows3 size={16} />, key: 'S', group: 'Fixtures' },
  { id: 'gondola', label: 'Gondola', icon: <Columns3 size={16} />, key: 'G', group: 'Fixtures' },
  { id: 'table', label: 'Table', icon: <Shapes size={16} />, key: 'T', group: 'Fixtures' },
  { id: 'checkout', label: 'Checkout counter', icon: <ShoppingCart size={16} />, key: 'K', group: 'Fixtures' },
  { id: 'zone', label: 'Draw zone', icon: <SquareDashed size={16} />, key: 'Z', group: 'Zones' },
];
export const TOOL_KEYS = Object.fromEntries(TOOLS.filter((t) => t.key).map((t) => [t.key!.toLowerCase(), t.id])) as Record<string, Tool>;
/** The tool-list entry for a tool; every door type is the one Door entry. */
export const toolInfo = (id: Tool) => TOOLS.find((t) => t.id === (isDoorKind(id) ? 'entrance' : id));
/** The tool a tool-list entry turns on: the Door entry places the last door type chosen. */
export const entryTool = (id: Tool): Tool => (id === 'entrance' ? useEditor.getState().doorKind : id);
/** Is `entry` the tool-list entry of the active tool? */
export const isEntryActive = (entry: Tool, tool: Tool) => toolInfo(tool)?.id === entry;

export const TOOL_HINT: Partial<Record<Tool, string>> = {
  select: 'Click to select (Shift for several). Drag to move; handles resize and rotate.',
  move: 'Drag objects to reposition them.',
  pan: 'Drag to pan. Scroll to zoom.',
  measure: 'Click two points (or drag) to measure length and angle. Shift locks the angle to 15° steps.',
  wall: 'Click, move, click to draw walls in a chain. Enter or Esc ends it; drag draws one wall. Shift keeps it straight.',
  entrance: 'Click near a wall to place an entrance & exit. Shoppers come in and leave here.',
  door: 'Click near a wall to place a staff door. Staff only: shoppers never walk through it.',
  window: 'Click near a wall to place a window.',
  pillar: 'Click to place a structural pillar.',
  shelf: 'Click to place a wall shelf bay. R / Shift+R turns it first.',
  gondola: 'Click to place a gondola. R / Shift+R turns it first.',
  table: 'Click to place a display table. R / Shift+R turns it first.',
  checkout: 'Click to place a checkout counter. Required: shoppers who buy walk here before they leave. R / Shift+R turns it first.',
  zone: 'Drag a rectangle over a sales area to draw a zone, then name it.',
  walkpath: 'Click to add nodes; double-click or Enter to finish. Esc cancels.',
};

export const LAYER_LABELS: { key: keyof Layers; label: string }[] = [
  { key: 'architecture', label: 'Walls and openings' },
  { key: 'fixtures', label: 'Fixtures' },
  { key: 'zones', label: 'Zones' },
  { key: 'categoryColours', label: 'Zone colours on fixtures' },
  { key: 'dimensions', label: 'Dimensions' },
  { key: 'underlay', label: 'Reference drawing' },
];

/** What the plan holds, by kind; hover highlights in the views, clicking selects (PLAN-5 E1-E5). Never changes the tool. */
export function Catalogue() {
  const objects = useProject((s) => s.project.floorPlan.objects);
  const setHoverIds = useEditor((s) => s.setHoverIds);
  const select = useEditor((s) => s.select);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (k: string) => setOpen((o) => { const n = new Set(o); if (!n.delete(k)) n.add(k); return n; });
  if (!objects.length) return <p className="px-1 py-1 text-[12px] text-mute">Nothing on the plan yet.</p>;
  return (
    <div onMouseLeave={() => setHoverIds([])}>
      {catalogueGroups(objects).map((g) => (
        <div key={g.group}>
          <div className="mb-0.5 mt-2 px-1 text-[11px] font-medium text-mute first:mt-0">{g.group}</div>
          {g.kinds.map((k) => (
            <div key={k.kind}>
              <div className="flex items-center rounded-md px-1 py-1 text-[12.5px] text-ink-2 hover:bg-sunken" onMouseEnter={() => setHoverIds(k.items.map((o) => o.id))}>
                <button aria-label={`${open.has(k.kind) ? 'Collapse' : 'Expand'} ${k.label}`} onClick={() => toggle(k.kind)} className="mr-1 text-mute">
                  {open.has(k.kind) ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                </button>
                <button onClick={() => selectKind(k.kind)} className="flex-1 text-left" title={`Select every ${k.label.toLowerCase()}`}>{k.label}</button>
                <span className="tnum text-[11px] text-mute">{k.items.length}</span>
              </div>
              {open.has(k.kind) && k.items.map((o) => (
                <button
                  key={o.id}
                  onMouseEnter={() => setHoverIds([o.id])}
                  onClick={() => select({ kind: 'object', ids: [o.id] })}
                  className={cx('flex w-full items-center justify-between rounded-md py-1 pl-6 pr-1 text-left text-[12px] text-ink-2 hover:bg-sunken', o.visible === false && 'opacity-45')}
                >
                  <span className="truncate">{o.name}</span>
                  <span className="tnum ml-2 shrink-0 text-[11px] text-mute">{o.x.toFixed(1)}, {o.y.toFixed(1)}</span>
                </button>
              ))}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
