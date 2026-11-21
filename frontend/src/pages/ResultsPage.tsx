import { BarChart3, Download, Flame, GitCompare, Lightbulb, ListChecks, Table2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { goto } from '../components/AppShell';
import { Badge, Button, Card, EmptyState, Notice, PageBody, PageHeader } from '../components/ui';
import { selectActiveScenario, useProject } from '../store/projectStore';

const SECTIONS: { icon: ReactNode; title: string; body: string }[] = [
  { icon: <ListChecks size={16} />, title: 'Overview', body: 'Visitors, dwell time, categories visited, path distance and congestion.' },
  { icon: <Flame size={16} />, title: 'Spatial heatmaps', body: 'Footfall, dwell and congestion on the floor plan.' },
  { icon: <BarChart3 size={16} />, title: 'Category reach', body: 'Reach, dwell and traffic share by category and mission.' },
  { icon: <Table2 size={16} />, title: 'Summary', body: 'Evidence-linked interpretation of measured simulation output.' },
  { icon: <Lightbulb size={16} />, title: 'Recommendations', body: 'Observed issue, evidence, proposed change, trade-off and confidence.' },
  { icon: <GitCompare size={16} />, title: 'Scenario comparison', body: 'Compare layouts or scenarios using matched seeds and demand.' },
];

export function ResultsPage() {
  const project = useProject((s) => s.project);
  const sc = selectActiveScenario(project);
  const hasResults = project.results.length > 0;

  const exportAssumptions = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      note: 'Scenario assumptions and category weights. Illustrative unless sourced from your own data.',
      project: project.name,
      layoutVersion: project.floorPlan.layoutVersion,
      location: project.context.mrtStation,
      retailType: project.context.retailType,
      categoryWeights: project.context.categories.map(({ name, weight }) => ({ name, weightPct: weight })),
      weightSource: project.context.weightSource,
      scenario: sc,
    };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
    a.download = `${sc.name.replace(/[^\w-]+/g, '_')}_assumptions.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <PageBody wide>
      <PageHeader
        title="Results & insights"
        description="Evidence from completed simulations. No results are shown until a run exists."
        actions={<Button onClick={exportAssumptions}><Download size={14} /> Export scenario assumptions</Button>}
      />
      {!hasResults && (
        <div className="mb-5">
          <EmptyState
            icon={<BarChart3 size={28} />}
            title="No simulation results yet"
            action={<Button variant="primary" onClick={() => goto('simulation')}>Go to simulation</Button>}
          >
            Run a simulation to populate this stage. The analysis views below are planned for Phase 5; meanwhile the Simulation page shows a summary of the latest result.
          </EmptyState>
        </div>
      )}
      <Card title="Analysis views" subtitle="Available after a simulation run">
        <ul className="divide-y divide-line">
          {SECTIONS.map((section) => (
            <li key={section.title} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
              <span className="text-mute">{section.icon}</span>
              <span className="min-w-0 flex-1"><span className="block text-[12px] font-semibold text-ink-2">{section.title}</span><span className="block text-[11px] text-mute">{section.body}</span></span>
              <Badge>After simulation</Badge>
            </li>
          ))}
        </ul>
      </Card>
      <div className="mt-5">
        <Notice tone="neutral" title="Export">Scenario assumptions export works now. Summary report, charts, heatmap images and metrics CSV will be enabled once results exist.</Notice>
      </div>
    </PageBody>
  );
}
