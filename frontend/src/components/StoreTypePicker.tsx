/** Store type: what kind of shop this is. Choosing one fills in that type's usual categories (with weights from the
 *  lookup table) for the designer to use in zones; Other / Custom starts empty so they name their own. */
import { RETAIL_TYPES } from '../domain/categories';
import { storeTypeAnswered } from '../domain/progress';
import type { RetailType } from '../domain/types';
import { useProject } from '../store/projectStore';
import { Select } from './ui';

export function StoreTypePicker() {
  const ctx = useProject((s) => s.project.context);
  const zones = useProject((s) => s.project.floorPlan.zones);
  const t = RETAIL_TYPES.find((r) => r.id === ctx.retailType);
  const answered = storeTypeAnswered(ctx);
  const choose = (next: RetailType) => {
    if (next === ctx.retailType && answered) return;
    if (next === ctx.retailType) return useProject.getState().patchContext({ retailTypeChosen: true }); // e.g. Other / Custom on a blank store
    const used = zones.filter((z) => z.categoryId && ctx.categories.some((c) => c.id === z.categoryId)).length;
    const label = RETAIL_TYPES.find((r) => r.id === next)?.label ?? next;
    const ask = ctx.categories.length > 0 && (used > 0 || ctx.weightSource !== 'illustrative-default');
    if (ask && !window.confirm(`Switch to ${label}? Your current categories are replaced by ${next === 'custom' ? 'none (you name your own)' : `the usual ${label} ones`}${used ? `, and ${used} zone${used === 1 ? '' : 's'} lose their category` : ''}.`)) return;
    useProject.getState().setRetailType(next);
  };
  return (
    <div>
      <Select value={answered ? ctx.retailType : ''} aria-label="What type of store are you designing for?" aria-required="true" onChange={(e) => e.target.value && choose(e.target.value as RetailType)}>
        {!answered && <option value="" disabled>Choose a store type…</option>}
        {RETAIL_TYPES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
      </Select>
      {!answered && <p className="mt-1 text-[11px] leading-snug text-warn">Required. Pick the closest type, or Other / Custom to name your own categories.</p>}
      {answered && t && <p className="mt-1 text-[11px] leading-snug text-mute">{t.description}{t.id !== 'custom' && ' Its usual categories are offered when you zone; you can add your own.'}</p>}
    </div>
  );
}
