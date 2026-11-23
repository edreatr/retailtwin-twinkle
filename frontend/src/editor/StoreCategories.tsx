import { ChevronDown, Lock, Tags } from 'lucide-react';
import { useState } from 'react';
import { Badge, Button, NumberInput, Select, Swatch, cx } from '../components/ui';
import { RETAIL_TYPES, weightsTotal, zoneNameSuggestions } from '../domain/categories';
import type { RetailType } from '../domain/types';
import { allocatedArea } from '../domain/zoneLayout';
import { CategoryEditor } from '../pages/ContextPage';
import { useProject } from '../store/projectStore';

/**
 * The store's categories live in Design, next to the zones that use them: store type (a starting template), the
 * category list, weights, dwell and stop multipliers, and floor area per category. They are one set for the whole
 * project, shared by every scenario, so comparing scenarios or layouts never mixes in a change of demand.
 */
export function StoreCategories() {
  const project = useProject((s) => s.project);
  const ctx = project.context;
  const cats = ctx.categories;
  const [open, setOpen] = useState(false);
  const total = weightsTotal(cats);
  const balanced = Math.abs(total - 100) < 0.05;

  return (
    <div className="soft-panel-low mt-1 rounded-xl px-3.5 py-2 text-[12.5px]">
      <button className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="flex items-center gap-1.5 font-semibold text-ink"><Tags size={14} className="text-accent-ink" /> Store categories</span>
        <span className="text-mute">{RETAIL_TYPES.find((t) => t.id === ctx.retailType)?.label ?? ctx.retailType}</span>
        {cats.map((c) => (
          <span key={c.id} className="flex items-center gap-1.5 text-[12px] text-ink-2"><Swatch color={c.color} /> {c.name} <span className="tnum text-mute">{c.weight}%</span></span>
        ))}
        {!cats.length && <Badge tone="bad">No categories</Badge>}
        {cats.length > 0 && !balanced && <Badge tone="bad">Total {total}%</Badge>}
        <span className="ml-auto flex items-center gap-1 font-medium text-accent-ink">
          {open ? 'Close' : 'Edit categories and weights'} <ChevronDown size={13} className={cx('transition-transform', open && 'rotate-180')} />
        </span>
      </button>
      {open && (
        <div className="mt-3 max-h-[62vh] overflow-y-auto border-t border-line pt-3">
          <p className="mb-3 text-[12px] leading-snug text-mute">
            One set of categories and weights for this store, used by every scenario. Scenarios change who comes and how many, not what the store sells.
          </p>
          <StoreType />
          <CategoryAreas />
          <div className="mt-3">
            <CategoryEditor />
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Store type is only a starting template: it fills in the categories and their table weights. Once the plan uses the
 * categories (zones assigned, or names read from the drawing) it is locked, because changing it would replace them
 * and unassign every zone.
 */
function StoreType() {
  const project = useProject((s) => s.project);
  const ctx = project.context;
  const store = useProject.getState();
  const zoned = project.floorPlan.zones.filter((z) => z.categoryId).length;
  const [unlocked, setUnlocked] = useState(false);
  const locked = zoned > 0 && !unlocked;

  const choose = (t: RetailType) => {
    const msg = zoned
      ? `Replace the categories with the built-in ones for this store type? Your ${zoned} assigned zone${zoned === 1 ? '' : 's'} will become unassigned, and your weights will be lost.`
      : 'Replace your current categories and weights with the built-in ones for this store type?';
    if ((zoned || ctx.weightSource !== 'illustrative-default') && !window.confirm(msg)) return;
    store.setRetailType(t);
    setUnlocked(false);
  };

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <span className="text-[12px] font-medium text-ink-2">Store type</span>
      <div className="w-56">
        <Select value={ctx.retailType} disabled={locked} onChange={(e) => choose(e.target.value as RetailType)} aria-label="Store type">
          {RETAIL_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
        </Select>
      </div>
      {locked ? (
        <span className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-mute">
          <Lock size={12} /> Locked: {zoned} zone{zoned === 1 ? ' uses' : 's use'} these categories. Edit them below instead.
          <button className="text-accent-ink underline" onClick={() => setUnlocked(true)}>Start over from a template</button>
        </span>
      ) : (
        <span className="text-[11.5px] text-mute">A starting template: picking one fills in its categories and suggested weights.</span>
      )}
    </div>
  );
}

/** Floor area per category, to lay out zones as blocks when the plan has none. */
function CategoryAreas() {
  const project = useProject((s) => s.project);
  const store = useProject.getState();
  const fp = project.floorPlan;
  const cats = project.context.categories;
  const [note, setNote] = useState('');
  const labelled = fp.zones.some((z) => z.categoryId) || zoneNameSuggestions(fp.zones).length > 0;
  const used = cats.some((c) => (c.areaM2 ?? 0) > 0);
  const [open, setOpen] = useState(!labelled);
  if (!cats.length || (labelled && !used)) return null;
  const floor = Math.round(fp.widthM * fp.depthM);
  const total = Math.round(allocatedArea(cats) * 10) / 10;
  const setArea = (id: string, v: number) => store.setCategories(cats.map((c) => (c.id === id ? { ...c, areaM2: Math.max(0, v) } : c)), project.context.weightSource); // an area is not a weight edit
  const layout = () => {
    if (fp.zones.length && !window.confirm(`Replace the ${fp.zones.length} existing zone${fp.zones.length === 1 ? '' : 's'} with zones laid out from these areas? You can undo this (Ctrl+Z).`)) return;
    const r = store.layoutZonesFromAreas();
    setNote(`${r.zones} zone${r.zones === 1 ? '' : 's'} laid out as blocks${r.scaledDown ? ', shrunk to fit the floor' : ''}. Move or resize them on the plan so they sit over the right fixtures.`);
  };
  return (
    <div className="mt-3 border-t border-line pt-3">
      <button className="flex w-full items-center gap-2 text-left text-[12.5px]" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="font-medium text-ink">Floor area per category</span>
        {!labelled && <Badge tone="warn">Layout has no category zones</Badge>}
        <ChevronDown size={13} className={cx('ml-auto text-mute transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <>
          <p className="mt-1 text-[12px] leading-snug text-ink-2">
            {labelled ? 'Areas used to lay out the current zones.' : 'Your layout does not show where each category sits, so shoppers have nowhere to go.'} Enter roughly how much floor each category takes in your store; zones are then placed as blocks, largest first, and fixtures take the category of the zone they stand in.
          </p>
          <div className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1.5 sm:grid-cols-2 xl:grid-cols-4">
            {cats.map((c) => (
              <label key={c.id} className="flex items-center gap-2 text-[12px] text-ink-2">
                <Swatch color={c.color} /> <span className="min-w-0 flex-1 truncate">{c.name}</span>
                <NumberInput className="w-24" value={c.areaM2 ?? 0} min={0} step={1} decimals={1} suffix="m²" onChange={(v) => setArea(c.id, v)} />
              </label>
            ))}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-3 text-[12px]">
            <span className={cx('tnum', total > floor ? 'text-bad' : 'text-mute')}>
              {total} of {floor} m² allocated{total > floor ? ' (more than the floor; zones will be shrunk to fit)' : total ? `; ${Math.round((floor - total) * 10) / 10} m² left for aisles, checkout and back of house` : ''}
            </span>
            <Button size="sm" variant="primary" className="ml-auto" disabled={!total} onClick={layout}>Lay out zones</Button>
          </div>
          {note && <p className="mt-1.5 text-[11.5px] text-accent-ink">{note}</p>}
        </>
      )}
    </div>
  );
}
