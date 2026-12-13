import { ScanLine } from 'lucide-react';
import { detectCheckouts, isCheckoutZone } from '../domain/checkoutArea';
import { hasCheckout } from '../domain/progress';
import { useProject } from '../store/projectStore';

/**
 * With no checkout counter yet but a checkout area on the plan (a zone named Cashier, Checkout, Till…): one click turns
 * the counters in it into checkout counters, or places one at its centre. Shown wherever a checkout is asked for.
 */
export function CashierCheckout({ className }: { className?: string }) {
  const project = useProject((s) => s.project);
  const areas = project.floorPlan.zones.filter(isCheckoutZone);
  if (hasCheckout(project) || !areas.length) return null;
  const use = () =>
    useProject.getState().editLayout((l) => {
      const { convert, add } = detectCheckouts(l);
      if (!convert.size && !add.length) return l;
      return { ...l, objects: [...l.objects.map((o) => (convert.has(o.id) ? { ...o, kind: 'checkout' as const } : o)), ...add] };
    });
  return (
    <button type="button" className={className ?? 'arch-link'} onClick={use}>
      <ScanLine size={12} aria-hidden /> Use {areas.length === 1 ? `the ${areas[0].name} zone` : 'the checkout zones'} as the checkout
    </button>
  );
}
