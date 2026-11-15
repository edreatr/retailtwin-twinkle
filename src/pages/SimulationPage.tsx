import { CheckCircle2, CircleAlert, CircleX, Pause, Play, RotateCcw, SkipBack } from 'lucide-react';
import { useMemo, useState } from 'react';
import { goto } from '../components/AppShell';
import { FloorPlanPreview } from '../components/FloorPlanPreview';
import { Badge, Button, Card, EmptyState, Notice, PageBody, PageHeader, Segmented, Toggle } from '../components/ui';
import { MISSIONS, MISSION_ORDER, expectedVisitors, DURATION_HOURS } from '../domain/missions';
import { buildNavGrid, walkableShare } from '../domain/navgrid';
import { contextChecks, layoutChecks, scenarioChecks, type Check } from '../domain/progress';
import { selectActiveScenario, useProject } from '../store/projectStore';

const ICON = { pass: <CheckCircle2 size={15} className="text-ok" />, warn: <CircleAlert size={15} className="text-warn" />, fail: <CircleX size={15} className="text-bad" /> };

function CheckList({ title, checks, to }: { title: string; checks: Check[]; to: Parameters<typeof goto>[0] }) {
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-faint">{title}</span>
        <button onClick={() => goto(to)} className="text-[11px] text-accent hover:underline">Open</button>
      </div>
      <ul className="space-y-1.5">
        {checks.map((c) => (
          <li key={c.id} className="flex items-start gap-2 text-[12px]">
            <span className="mt-0.5">{ICON[c.status]}</span>
            <span><span className="font-medium text-ink-2">{c.label}</span><span className="block text-[11px] text-mute">{c.detail}</span></span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function SimulationPage() {
  const project = useProject((s) => s.project);
  const sc = selectActiveScenario(project);
  const fp = project.floorPlan;
  const [view, setView] = useState<'2d' | '3d'>('2d');
  const [showNav, setShowNav] = useState(true);
  const lc = useMemo(() => layoutChecks(project), [project]);
  const cc = contextChecks(project);
  const sc2 = scenarioChecks(project);
  const nav = useMemo(() => buildNavGrid(fp), [fp]);
  const hours = sc.duration.kind === 'custom' || sc.duration.kind === 'several' ? sc.duration.hours : DURATION_HOURS[sc.duration.kind];
  const blockers = [...lc, ...cc, ...sc2].filter((c) => c.status === 'fail').length;

  return (
    <PageBody wide>
      <PageHeader
        title="Shopper simulation"
        description="Review model readiness and preview the walkable store area."
        actions={<Badge tone="warn">Engine: Phase 4</Badge>}
      />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="min-w-0 space-y-4 lg:col-span-8">
          <Card
            pad={false}
            title="Store view"
            subtitle={`${sc.name} · layout v${fp.layoutVersion}`}
            actions={
              <div className="flex items-center gap-3">
                <Toggle checked={showNav} onChange={setShowNav} label="Navigation grid" />
                <Segmented size="sm" value={view} onChange={setView} options={[{ value: '2d', label: '2D' }, { value: '3d', label: '3D' }]} />
              </div>
            }
          >
            {view === '2d' ? (
              <div className="soft-canvas-shell m-2 rounded-xl p-3">
                <FloorPlanPreview fp={fp} cats={project.context.categories} showNav={showNav} showPaths className="block max-h-[520px] w-full" />
              </div>
            ) : (
              <div className="p-6"><EmptyState title="3D simulation view arrives with the engine">The 3D store scene already exists in the editor. Animated shopper proxies, overhead / eye-level and follow cameras are planned for Phase 4.</EmptyState></div>
            )}
            <div className="flex items-center gap-4 border-t border-line px-4 py-2 text-[11px] text-mute">
              <span>Walkable area: <b className="tnum text-ink-2">{(walkableShare(nav) * 100).toFixed(0)}%</b> of the plan</span>
              <span>Grid: {nav.cols}×{nav.rows} cells @ {nav.cell} m</span>
              <span className="ml-auto flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-sm bg-bad/30" /> blocked (walls, fixtures, blocked paths; inflated by shopper radius)</span>
            </div>
          </Card>

          <Card title="Playback controls" subtitle="Disabled until the engine exists">
            <div className="flex items-center gap-2 opacity-60">
              <Button variant="primary" disabled><Play size={14} /> Run</Button>
              <Button disabled><Pause size={14} /> Pause</Button>
              <Button disabled><RotateCcw size={14} /> Reset</Button>
              <Button disabled><SkipBack size={14} /> 1×</Button>
              <div className="mx-3 h-1.5 flex-1 rounded-full bg-sunken"><div className="h-full w-0 rounded-full bg-accent" /></div>
              <span className="tnum text-[12px] text-mute">00:00 / {hours}:00 h</span>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-4 text-[12px]">
              <span className="text-mute">Mission legend (used everywhere):</span>
              {MISSION_ORDER.map((m) => (
                <span key={m} className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full" style={{ background: MISSIONS[m].color }} />{MISSIONS[m].label} <span className="tnum text-faint">{sc.missionMix[m]}%</span></span>
              ))}
            </div>
          </Card>
        </div>

        <div className="min-w-0 space-y-4 lg:col-span-4">
          <Card title="Readiness checks" actions={<Badge tone={blockers ? 'bad' : 'ok'}>{blockers ? `${blockers} blocking` : 'Ready'}</Badge>}>
            <div className="space-y-4">
              <CheckList title="Layout" checks={lc} to="editor" />
              <CheckList title="Context" checks={cc} to="context" />
              <CheckList title="Scenario" checks={sc2} to="scenario" />
            </div>
          </Card>
          <Card title="Run configuration">
            <dl className="grid grid-cols-2 gap-y-1.5 text-[12px]">
              <dt className="text-mute">Scenario</dt><dd className="text-right font-medium">{sc.name}</dd>
              <dt className="text-mute">Seed</dt><dd className="tnum text-right">{sc.deterministic ? sc.seed : 'random'}</dd>
              <dt className="text-mute">Arrivals</dt><dd className="tnum text-right">{sc.crowd.arrivalsPerHour} / h</dd>
              <dt className="text-mute">Duration</dt><dd className="tnum text-right">{hours} h</dd>
              <dt className="text-mute">Expected visitors</dt><dd className="tnum text-right">{expectedVisitors(sc.crowd.arrivalsPerHour, hours).toLocaleString()}</dd>
              <dt className="text-mute">Max concurrent</dt><dd className="tnum text-right">{sc.maxConcurrent}</dd>
            </dl>
          </Card>
          <Notice tone="neutral" title="Simulated, not observed">Everything this stage will show is model output from assumed parameters — it is not observation of real customers.</Notice>
        </div>
      </div>
    </PageBody>
  );
}
