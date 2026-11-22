import { Badge } from '../components/ui';
import type { SensitivityReport } from '../domain/types';
import { RANK_RHO_THRESHOLD } from '../sim/ensemble';

/**
 * Result of the sensitivity mode: for each family of assumed parameters at −25% and +25%, whether the ranking of
 * fixtures and categories by mean stops changed. A stable ranking means layout conclusions do not hinge on that guess.
 */
export function SensitivityView({ report: r, stale }: { report: SensitivityReport; stale?: string | null }) {
  const changed = r.rows.filter((row) => row.variants.some((v) => v.changed));
  return (
    <div className="space-y-3 text-[12px]">
      <p className="leading-relaxed text-ink-2">
        {changed.length === 0 ? (
          <>Rankings held for all <b>{r.rows.length}</b> assumed parameter families at ±{r.factor * 100}%.</>
        ) : (
          <>Rankings changed for <b>{changed.length}</b> of {r.rows.length} assumed parameter families at ±{r.factor * 100}%: {changed.map((x) => x.label).join(', ')}. Layout conclusions that depend on fixture order need these calibrated first.</>
        )}
      </p>
      {stale && <p className="text-[11px] text-warn">{stale}</p>}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[520px]">
          <thead>
            <tr className="text-left text-[10.5px] uppercase tracking-wide text-faint">
              <th className="py-1 font-semibold">Assumed parameter</th>
              <th className="text-right font-semibold" title="Spearman rank correlation of fixture stops with the base, and whether the ranking changed">−{r.factor * 100}%</th>
              <th className="text-right font-semibold">+{r.factor * 100}%</th>
            </tr>
          </thead>
          <tbody className="tnum">
            {r.rows.map((row) => (
              <tr key={row.id} className="border-t border-line">
                <td className="py-1.5 font-sans">{row.label}</td>
                {row.variants.map((v) => (
                  <td key={v.direction} className="text-right" title={`Fixture rank correlation ${v.fixtureRho.toFixed(3)}, category ${v.categoryRho.toFixed(3)}. Top 3 fixtures ${v.top3Same ? 'unchanged' : 'changed'}; category order ${v.categoryOrderSame ? 'unchanged' : 'changed'}.`}>
                    <span className="mr-1.5 text-mute">ρ {v.fixtureRho.toFixed(2)}</span>
                    {v.changed ? <Badge tone="warn">changed</Badge> : <Badge tone="ok">stable</Badge>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] leading-relaxed text-faint">
        Each assumed parameter family is scaled by ±{r.factor * 100}% (clamped to its valid range; counts round to whole numbers, so some barely move) and run on the same {r.seeds.length} seeds as the base. “Changed” means the fixture rank correlation fell below {RANK_RHO_THRESHOLD}, the top 3 fixtures changed, or the category order changed. Scenario “{r.scenarioName}”, layout v{r.layoutVersion}, engine {r.engineVersion}, {new Date(r.createdAt).toLocaleString()}.
      </p>
    </div>
  );
}
