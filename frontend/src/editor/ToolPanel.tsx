import {
  AppWindow, BrickWall, Columns3, DoorClosed, DoorOpen, Eye, EyeOff, Hand, LogOut, MousePointer2, Move, Rows3, Route, Ruler, Shapes, Square, SquareDashed,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { CATALOGUE } from '../domain/catalogue';
import { Swatch, cx } from '../components/ui';
import { useEditor, type Layers, type Tool } from '../store/editorStore';
import { useProject } from '../store/projectStore';
import type { WalkpathMode } from '../domain/types';

const TOOLS: { id: Tool; label: string; icon: ReactNode; key?: string; group: string }[] = [
  { id: 'select', label: 'Select', icon: <MousePointer2 size={15} />, key: 'V', group: 'Navigate' },
  { id: 'move', label: 'Move', icon: <Move size={15} />, key: 'M', group: 'Navigate' },
  { id: 'pan', label: 'Pan', icon: <Hand size={15} />, key: 'H', group: 'Navigate' },
  { id: 'measure', label: 'Measure', icon: <Ruler size={15} />, key: 'R', group: 'Navigate' },
  { id: 'wall', label: 'Draw wall', icon: <BrickWall size={15} />, key: 'W', group: 'Architecture' },
  { id: 'entrance', label: 'Entrance', icon: <DoorOpen size={15} />, key: 'E', group: 'Architecture' },
  { id: 'exit', label: 'Exit', icon: <LogOut size={15} />, key: 'X', group: 'Architecture' },
  { id: 'door', label: 'Door', icon: <DoorClosed size={15} />, group: 'Architecture' },
  { id: 'window', label: 'Window', icon: <AppWindow size={15} />, group: 'Architecture' },
  { id: 'pillar', label: 'Pillar', icon: <Square size={15} />, key: 'P', group: 'Architecture' },
  { id: 'shelf', label: 'Shelf', icon: <Rows3 size={15} />, key: 'S', group: 'Fixtures' },
  { id: 'gondola', label: 'Gondola', icon: <Columns3 size={15} />, key: 'G', group: 'Fixtures' },
  { id: 'fixture', label: 'Fixture', icon: <Shapes size={15} />, key: 'F', group: 'Fixtures' },
  { id: 'zone', label: 'Draw zone', icon: <SquareDashed size={15} />, key: 'Z', group: 'Planning' },
  { id: 'walkpath', label: 'Walkpath', icon: <Route size={15} />, key: 'K', group: 'Planning' },
];
export const TOOL_KEYS = Object.fromEntries(TOOLS.filter((t) => t.key).map((t) => [t.key!.toLowerCase(), t.id])) as Record<string, Tool>;

const TOOL_HINT: Partial<Record<Tool, string>> = {
  select: 'Click to select (Shift for multiple). Drag to move, handles to resize/rotate.',
  move: 'Drag objects to reposition them.',
  pan: 'Drag to pan. Scroll to zoom.',
  measure: 'Drag between two points to measure.',
  wall: 'Drag to draw a wall. Hold Shift for orthogonal.',
  entrance: 'Click near a wall to place an entrance.',
  exit: 'Click near a wall to place an exit.',
  door: 'Click near a wall to place a door.',
  window: 'Click near a wall to place a window.',
  pillar: 'Click to place a structural pillar.',
  shelf: 'Click to place a wall shelf bay. It takes its zone’s category colour.',
  gondola: 'Click to place a gondola.',
  fixture: 'Click to place a display or counter.',
  zone: 'Drag a rectangle to define a category zone (uses the active category).',
  walkpath: 'Click to add nodes; double-click or Enter to finish and edit it. Switching tool keeps the path; Esc cancels. Drag nodes to reshape.',
};

const LAYER_LABELS: { key: keyof Layers; label: string }[] = [
  { key: 'architecture', label: 'Architecture' },
  { key: 'fixtures', label: 'Fixtures' },
  { key: 'zones', label: 'Category zones' },
  { key: 'walkpaths', label: 'Walkpaths' },
  { key: 'underlay', label: 'Reference underlay' },
  { key: 'dimensions', label: 'Dimensions' },
  { key: 'categoryColours', label: 'Category colours' },
];

function SectionLabel({ children }: { children: ReactNode }) {
  return <div className="mb-1.5 mt-4 px-0.5 text-[10px] font-semibold uppercase tracking-wider text-faint first:mt-0">{children}</div>;
}

export function ToolPanel({ mobileOpen = false }: { mobileOpen?: boolean }) {
  const tool = useEditor((s) => s.tool);
  const setTool = useEditor((s) => s.setTool);
  const layers = useEditor((s) => s.layers);
  const toggleLayer = useEditor((s) => s.toggleLayer);
  const activeCat = useEditor((s) => s.activeCategoryId);
  const setActiveCat = useEditor((s) => s.setActiveCategory);
  const pathMode = useEditor((s) => s.pathMode);
  const setPathMode = useEditor((s) => s.setPathMode);
  const cats = useProject((s) => s.project.context.categories);
  const groups = [...new Set(TOOLS.map((t) => t.group))];

  return (
    <aside data-mobile-open={mobileOpen} className="editor-tool-panel soft-sidebar my-2 ml-2 mr-1 flex h-[calc(100%-1rem)] w-[236px] shrink-0 flex-col overflow-y-auto rounded-[18px] p-3">
      {groups.map((g) => (
        <div key={g}>
          <SectionLabel>{g}</SectionLabel>
          <div className="grid grid-cols-3 gap-1">
            {TOOLS.filter((t) => t.group === g).map((t) => (
              <button
                key={t.id}
                title={`${t.label}${t.key ? ` (${t.key})` : ''}`}
                onClick={() => setTool(t.id)}
                className={cx(
                  'flex h-[52px] flex-col items-center justify-center gap-1 rounded-[12px] text-[10.5px] font-medium transition-colors',
                  tool === t.id ? 'soft-inset border-accent/20 text-accent-ink' : 'text-ink-2 hover:bg-sunken/45',
                )}
              >
                {t.icon}
                {t.label}
              </button>
            ))}
          </div>
        </div>
      ))}
      <div className="soft-inset mt-2.5 px-2.5 py-2 text-[11px] leading-snug text-mute">{TOOL_HINT[tool]}</div>

      {tool === 'walkpath' && (
        <>
          <SectionLabel>Walkpath behaviour</SectionLabel>
          <div className="space-y-1">
            {(
              [
                ['preferred', 'Preferred', 'Route-choice preference'],
                ['restricted', 'Restricted', 'Discouraged / staff-only'],
                ['blocked', 'Blocked', 'Hard obstacle for shoppers'],
              ] as [WalkpathMode, string, string][]
            ).map(([m, l, d]) => (
              <button key={m} onClick={() => setPathMode(m)} className={cx('flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left', pathMode === m ? 'soft-inset' : 'hover:bg-sunken/45')}>
                <span className="h-0.5 w-5 rounded" style={{ background: m === 'preferred' ? '#1f8a5b' : m === 'restricted' ? '#d17a00' : '#c0392b' }} />
                <span>
                  <span className="block text-[12px] font-medium">{l}</span>
                  <span className="block text-[10.5px] text-mute">{d}</span>
                </span>
              </button>
            ))}
          </div>
        </>
      )}

      <SectionLabel>Active category</SectionLabel>
      <div className="space-y-0.5">
        <button onClick={() => setActiveCat(null)} className={cx('flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12px]', activeCat === null ? 'bg-accent-soft text-accent-ink' : 'hover:bg-sunken')}>
          <Swatch color="#cfd5de" /> None
        </button>
        {cats.map((c) => (
          <button key={c.id} onClick={() => setActiveCat(c.id)} className={cx('flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12px]', activeCat === c.id ? 'bg-accent-soft text-accent-ink' : 'hover:bg-sunken')}>
            <Swatch color={c.color} /> {c.name}
          </button>
        ))}
      </div>
      <p className="mt-1 px-0.5 text-[10.5px] text-faint">Applied to new zones. Fixtures take their zone’s colour.</p>

      <SectionLabel>Object catalogue</SectionLabel>
      <div className="space-y-0.5">
        {(['shelf', 'gondola', 'fixture', 'pillar', 'entrance', 'exit'] as const).map((k) => {
          const c = CATALOGUE[k];
          return (
            <button key={k} onClick={() => setTool(k)} className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left hover:bg-sunken">
              <span>
                <span className="block text-[12px] font-medium text-ink-2">{c.label}</span>
                <span className="block text-[10.5px] text-faint">{c.note}</span>
              </span>
              <span className="tnum text-[10.5px] text-mute">
                {c.width}×{c.depth}×{c.height}
              </span>
            </button>
          );
        })}
      </div>

      <SectionLabel>Layers</SectionLabel>
      <div className="space-y-0.5">
        {LAYER_LABELS.map((l) => (
          <button key={l.key} onClick={() => toggleLayer(l.key)} className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-[12px] text-ink-2 hover:bg-sunken">
            {l.label}
            {layers[l.key] ? <Eye size={14} className="text-accent" /> : <EyeOff size={14} className="text-faint" />}
          </button>
        ))}
      </div>
    </aside>
  );
}
