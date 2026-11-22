import { Tags } from 'lucide-react';
import { categoriesFromNames, RETAIL_TYPES, zoneNameSuggestions } from '../domain/categories';
import { useProject } from '../store/projectStore';
import { Button } from './ui';

/**
 * After an import: the drawing names its zones, but the store still has other categories (e.g. the sample's beauty
 * ones). Zones are never categorised automatically (PLAN-3 decision 3), so this offers to accept the names in one click.
 */
export function ZoneCategoryPrompt() {
  const project = useProject((s) => s.project);
  const names = zoneNameSuggestions(project.floorPlan.zones);
  if (!names.length) return null;
  const cats = project.context.categories;
  const allKnown = names.every((n) => cats.some((c) => c.name.trim().toLowerCase() === n.toLowerCase()));
  const type = allKnown ? null : categoriesFromNames(names).retailType;
  const typeLabel = type ? RETAIL_TYPES.find((t) => t.id === type)?.label : null;
  return (
    <div className="soft-panel-low mb-3 flex flex-wrap items-center gap-3 rounded-xl border border-accent/40 px-3.5 py-2.5 text-[12.5px]">
      <Tags size={16} className="shrink-0 text-accent-ink" />
      <span className="min-w-0 flex-1 leading-snug text-ink-2">
        {allKnown ? (
          <>The drawing names its zones <b>{names.join(', ')}</b>. They match your categories but are not assigned yet, so shoppers have nowhere to go.</>
        ) : (
          <>
            The drawing names its zones <b>{names.join(', ')}</b>, but this store’s categories are still <b>{cats.map((c) => c.name).join(', ') || 'none'}</b>.
            {' '}Use the drawing’s names instead{typeLabel && type !== 'custom' ? ` (store type: ${typeLabel}, weights from the lookup table)` : ' (store type: Custom, equal weights until you ask the AI or add your own numbers)'}?
          </>
        )}
      </span>
      <Button size="sm" variant="primary" onClick={() => useProject.getState().adoptZoneCategories()}>
        {allKnown ? 'Assign zones' : 'Use these categories'}
      </Button>
    </div>
  );
}
