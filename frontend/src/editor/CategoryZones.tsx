/** Design-page task panel: where each category sits on the floor. Shoppers only visit fixtures standing in a
 *  categorised zone, so every category needs at least one zone before the simulation can run. */
import { Brush, Check } from 'lucide-react';
import { goto } from '../components/AppShell';
import { Badge, Swatch, cx } from '../components/ui';
import { weightsTotal } from '../domain/categories';
import { fixtureZone, zoneArea } from '../domain/geometry';
import { useEditor } from '../store/editorStore';
import { useProject } from '../store/projectStore';

export function CategoryZones() {
  const project = useProject((s) => s.project);
  const tool = useEditor((s) => s.tool);
  const active = useEditor((s) => s.activeCategoryId);
  const fp = project.floorPlan;
  const cats = project.context.categories;
  const total = weightsTotal(cats);
  const unassigned = fp.zones.filter((z) => !z.categoryId);
  const paint = (id: string) => {
    const ed = useEditor.getState();
    if (tool === 'zone' && active === id) { ed.setTool('select'); ed.setActiveCategory(null); return; }
    ed.setTool('zone');
    ed.setActiveCategory(id);
  };

  return (
    <div>
      <div className="space-y-0.5">
        {cats.map((c) => {
          const zones = fp.zones.filter((z) => z.categoryId === c.id);
          const area = zones.reduce((t, z) => t + zoneArea(z), 0);
          const fixtures = fp.objects.filter((o) => o.visible !== false && zones.some((z) => fixtureZone(o, fp.zones)?.id === z.id)).length;
          const on = tool === 'zone' && active === c.id;
          return (
            <button
              key={c.id}
              onClick={() => paint(c.id)}
              title={on ? 'Stop drawing' : `Drag on the plan to mark ${c.name}'s area`}
              className={cx('flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12px]', on ? 'bg-accent-soft text-accent-ink' : 'hover:bg-sunken')}
            >
              <Swatch color={c.color} />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5"><span className="truncate font-medium">{c.name}</span><span className="tnum text-[10.5px] text-mute">{c.weight}%</span></span>
                <span className={cx('block text-[10.5px]', zones.length ? 'text-mute' : 'text-warn')}>
                  {zones.length ? `${zones.length} zone${zones.length === 1 ? '' : 's'} · ${area.toFixed(0)} m² · ${fixtures} fixture${fixtures === 1 ? '' : 's'}` : 'No zone yet'}
                </span>
              </span>
              {on ? <Brush size={13} /> : zones.length ? <Check size={13} className="text-ok" /> : null}
            </button>
          );
        })}
      </div>
      {Math.abs(total - 100) >= 0.05 && <div className="mt-1 px-0.5"><Badge tone="bad">Weights total {total}%</Badge></div>}
      {unassigned.length > 0 && (
        <div className="mt-1.5 px-0.5 text-[10.5px] text-warn">
          {unassigned.length} zone{unassigned.length === 1 ? '' : 's'} without a category:{' '}
          {unassigned.map((z, i) => (
            <span key={z.id}>{i ? ', ' : ''}<button className="underline" onClick={() => useEditor.getState().select({ kind: 'zone', ids: [z.id] })}>{z.name}</button></span>
          ))}
        </div>
      )}
      <p className="mt-1 px-0.5 text-[10.5px] leading-snug text-faint">
        Click a category, then drag over its area on the plan. Or select fixtures and use “Assign to category” on the right. Fixtures take the category of the zone their centre stands in.
      </p>
      <button className="mt-1 px-0.5 text-[10.5px] font-medium text-accent-ink hover:underline" onClick={() => goto('context')}>Edit categories and weights →</button>
    </div>
  );
}
