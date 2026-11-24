import { Bot, ChevronDown, Loader2, RotateCcw, Tags } from 'lucide-react';
import { useState } from 'react';
import { CatLabel } from '../components/CatLabel';
import { Badge, cx } from '../components/ui';
import { storeTypeLabel, weightsTotal } from '../domain/categories';
import { CategoryEditor } from '../pages/ContextPage';
import { categoryAreas, weightBasisOf } from '../sim/inputs';
import { useProject } from '../store/projectStore';
import { useCategoryEstimate } from './useCategoryEstimate';

/**
 * The store's categories live in Design, next to the zones that use them: the category list, weights, dwell and stop
 * multipliers. They are one set for the whole project, shared by every scenario, so comparing scenarios or layouts
 * never mixes in a change of demand. The store type is asked above (StoreTypeQuestion); each category is labelled by
 * its zone name(s), and by default its pull comes from its zoned floor area (shown here), else from its weight.
 * Popularity, browse time and stop multiplier are estimated by the AI (never a lookup table), using anything the
 * designer says they know, and stay editable; the estimate runs by itself once the categories settle.
 */
export function StoreCategories() {
  const project = useProject((s) => s.project);
  const ctx = project.context;
  const cats = ctx.categories;
  const [open, setOpen] = useState(false);
  const byArea = weightBasisOf(ctx) === 'area';
  const total = weightsTotal(cats);
  const balanced = byArea || Math.abs(total - 100) < 0.05;
  const areas = categoryAreas(cats, project.floorPlan.zones);
  const zoned = areas.reduce((s, v) => s + v, 0);
  const est = useCategoryEstimate();
  const status = est.estimating
    ? <Badge tone="neutral"><Loader2 size={11} className="mr-1 inline animate-spin" />AI estimating…</Badge>
    : !est.estimate || est.stale
      ? cats.length > 0 && <Badge tone="warn">{est.ready ? 'Estimate pending' : 'Name every category to estimate'}</Badge>
      : est.estimate.status === 'ai-suggested'
        ? <Badge tone="accent"><Bot size={11} className="mr-1 inline" />AI estimate{est.estimate.warnings.length ? ` · ${est.estimate.warnings.length} to review` : ''}</Badge>
        : <span title={est.estimate.error ?? undefined}><Badge tone="warn">Placeholders (AI unavailable)</Badge></span>;

  return (
    <div className="soft-panel-low mt-1 rounded-xl px-3.5 py-2 text-[12.5px]">
      <button className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="flex items-center gap-1.5 font-semibold text-ink"><Tags size={14} className="text-accent-ink" /> Store categories</span>
        <span className="text-mute">{storeTypeLabel(ctx)}</span>
        {cats.map((c, i) => (
          <span key={c.id} className="flex items-center gap-1.5 text-[12px] text-ink-2">
            <CatLabel cat={c} />
            <span className="tnum text-mute">{byArea ? (areas[i] ? `${areas[i].toFixed(0)} m² · ${((areas[i] / zoned) * 100).toFixed(0)}%` : '') : `${c.weight}%`}</span>
          </span>
        ))}
        {!cats.length && <Badge tone="warn">No categories yet</Badge>}
        {status}
        {cats.length > 0 && !balanced && <Badge tone="bad">Total {total}%</Badge>}
        <span className="ml-auto flex items-center gap-1 font-medium text-accent-ink">
          {open ? 'Close' : byArea ? 'Edit categories' : 'Edit categories and weights'} <ChevronDown size={13} className={cx('transition-transform', open && 'rotate-180')} />
        </span>
      </button>
      {open && (
        <div className="mt-3 max-h-[62vh] overflow-y-auto border-t border-line pt-3">
          <p className="mb-3 text-[12px] leading-snug text-mute">
            One set of categories for this store, used by every scenario. Scenarios change who comes and how many, not what the store sells.
          </p>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            {status}
            <span className="min-w-0 flex-1 text-[11.5px] leading-snug text-mute">
              Popularity, browse time and stop rate are estimated by the AI from each category, your store type and location, and anything you add under “What you know”. Change any number to make it yours: new estimates leave it alone.
            </span>
            <button className="flex items-center gap-1 text-[12px] font-medium text-accent-ink hover:underline disabled:opacity-50" disabled={est.estimating || !est.ready} onClick={() => void est.rerun()}>
              <RotateCcw size={12} /> Re-estimate
            </button>
          </div>
          {est.estimate && !est.stale && est.estimate.warnings.length > 0 && (
            <ul className="mb-3 list-disc rounded-lg border border-warn/40 bg-warn-soft/40 py-2 pl-7 pr-3 text-[11.5px] leading-snug text-ink-2">
              {est.estimate.warnings.map((w) => <li key={w}>{w}</li>)}
            </ul>
          )}
          <CategoryEditor />
        </div>
      )}
    </div>
  );
}
