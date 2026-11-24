/** A category shown by its zone name (the label), with the category of products sold there as the content. */
import { zoneLabel } from '../domain/categories';
import type { Category, Zone } from '../domain/types';
import { useProject } from '../store/projectStore';
import { Swatch } from './ui';

export function CatLabel({ cat, zones, swatch = true, className }: { cat: Pick<Category, 'id' | 'name' | 'color'>; zones?: readonly Zone[]; swatch?: boolean; className?: string }) {
  const live = useProject((s) => s.project.floorPlan.zones);
  const label = zoneLabel(cat.id, zones ?? live);
  const same = !label || label.trim().toLowerCase() === cat.name.trim().toLowerCase();
  return (
    <span className={className} title={label ? `Zone: ${label}\nCategory sold: ${cat.name}` : `Category: ${cat.name} (no zone yet)`}>
      {swatch && <><Swatch color={cat.color} />{' '}</>}
      <span className="font-medium">{label ?? cat.name}</span>
      {!same && <span className="text-mute"> · {cat.name}</span>}
      {!label && <span className="text-faint"> (no zone)</span>}
    </span>
  );
}
