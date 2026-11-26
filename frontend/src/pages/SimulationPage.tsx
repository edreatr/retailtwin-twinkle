import { HowItWorks } from '../simulation/HowItWorks';
import { CheckCircle2, ChevronRight, CircleAlert, CircleX, Pause, Play, RotateCcw, Square, Zap } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { goto } from '../components/AppShell';
import { FloorPlanPreview } from '../components/FloorPlanPreview';
import { Badge, Button, Card, Notice, PageBody, PageHeader, Segmented, Toggle, cx } from '../components/ui';
import { AREA_PROFILES, buildDemand, clockLabel } from '../domain/demand';
import { MISSIONS, MISSION_ORDER } from '../domain/missions';
import { buildNavGrid, walkableShare } from '../domain/navgrid';
import { contextChecks, layoutChecks, scenarioChecks, type Check } from '../domain/progress';
import { staleReasons } from '../domain/results';
import type { SensitivityReport, SimulationResult } from '../domain/types';
import { PLAYBACK_SPEEDS, type PlaybackSpeed } from '../sim/clock';
import { ENGINE_VERSION, scenarioDurationSec, type AgentSnapshot } from '../sim/engine';
import { AgentLayer } from '../simulation/AgentLayer';
import { Sim3D, type SimCamera } from '../simulation/Sim3D';
import { nextShopper } from '../simulation/sim3dMath';
import { formatSimClock } from '../simulation/interpolate';
import { ResultSummary } from '../simulation/ResultSummary';
import { buildSimInput, randomSeed, resultMeta, simInputKey } from '../simulation/simInput';
import { usePlayback } from '../simulation/usePlayback';
import { useWorkerRun } from '../simulation/useWorkerRun';
import { SensitivityView } from '../simulation/SensitivityView';
import { DEFAULT_SENSITIVITY_SEEDS } from '../sim/ensemble';
import { NumberInput } from '../components/ui';
import { DEFAULT_REPLICATIONS } from '../domain/missions';
import { selectActiveScenario, useProject } from '../store/projectStore';

const NO_AGENTS: AgentSnapshot[] = [];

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

/** A card that folds: the title row is always shown, the body only when opened. For detail most runs don't need. */
function Fold({ title, hint, badge, open, children }: { title: string; hint?: string; badge?: React.ReactNode; open?: boolean; children: React.ReactNode }) {
  return (
    <details className="group soft-panel rounded-[18px]" open={open}>
      <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 [&::-webkit-details-marker]:hidden">
        <ChevronRight size={14} className="shrink-0 text-faint transition-transform group-open:rotate-90" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-semibold text-ink">{title}</span>
          {hint && <span className="block text-[11px] text-mute">{hint}</span>}
        </span>
        {badge}
      </summary>
      <div className="border-t border-line/60 p-4">{children}</div>
    </details>
  );
}

type PlaybackStatus = 'ready' | 'running' | 'paused' | 'finished' | 'computing';

const STATUS_LOOK: Record<PlaybackStatus, { label: string; dot: string }> = {
  ready: { label: 'Ready', dot: 'bg-faint' },
  running: { label: 'Running', dot: 'bg-ok motion-safe:animate-pulse' },
  paused: { label: 'Paused', dot: 'bg-warn' },
  finished: { label: 'Finished', dot: 'bg-accent-ink' },
  computing: { label: 'Running full simulation', dot: 'bg-ok motion-safe:animate-pulse' },
};

/** Status badge over the store view: running / paused / finished, with the simulated clock ticking while it runs. */
function PlaybackBadge({ status, speed, simSec, durationSec, draining, clock }: { status: PlaybackStatus; speed: number; simSec: number; durationSec: number; draining: boolean; clock?: string }) {
  const look = STATUS_LOOK[status];
  return (
    <div className="soft-panel pointer-events-none absolute right-5 top-5 z-10 flex items-center gap-3 rounded-xl px-3 py-2" role="status" aria-live="polite" aria-label={`Simulation ${look.label.toLowerCase()}`}>
      <span className="flex items-center gap-1.5 text-[12px] font-medium text-ink-2">
        {status === 'paused' ? <Pause size={12} className="text-warn" /> : <span className={cx('inline-block h-2.5 w-2.5 rounded-full', look.dot)} />}
        {look.label}
        {status === 'running' && <span className="tnum text-faint">· {speed}×</span>}
        {draining && status !== 'finished' && <span className="text-faint">· store emptying</span>}
      </span>
      {status !== 'computing' &&
        (clock ? (
          <span className="tnum flex flex-col items-end leading-tight" title="Time of day in the simulated store">
            <span className="text-[15px] font-semibold text-ink">{clock}</span>
            <span className="text-[10.5px] text-faint">{formatSimClock(simSec)} / {formatSimClock(durationSec)} elapsed</span>
          </span>
        ) : (
          <span className="tnum text-[15px] font-semibold text-ink" title="Simulated time since the start">
            {formatSimClock(simSec)}
            <span className="text-[11px] font-normal text-faint"> / {formatSimClock(durationSec)}</span>
          </span>
        ))}
    </div>
  );
}

export function SimulationPage() {
  const project = useProject((s) => s.project);
  const addResult = useProject((s) => s.addResult);
  const setSensitivity = useProject((s) => s.setSensitivity);
  const [sensSeeds, setSensSeeds] = useState(DEFAULT_SENSITIVITY_SEEDS);
  const sc = selectActiveScenario(project);
  const fp = project.floorPlan;
  const [view, setView] = useState<'2d' | '3d'>('2d');
  const [showNav, setShowNav] = useState(false);
  const [cam3d, setCam3d] = useState<SimCamera>('iso');
  const [seeThrough, setSeeThrough] = useState(true);
  const [followId, setFollowId] = useState<number | null>(null);
  const [followNote, setFollowNote] = useState<string | null>(null);
  const [freeSeed, setFreeSeed] = useState(randomSeed);
  const seed = sc.deterministic ? sc.seed : freeSeed;

  const lc = useMemo(() => layoutChecks(project), [project]);
  const cc = contextChecks(project);
  const sc2 = scenarioChecks(project);
  const nav = useMemo(() => buildNavGrid(fp), [fp]);
  const demand = useMemo(() => buildDemand(sc, project.context), [sc, project.context]);
  const durationSec = demand.adjusted ? demand.hours.length * 3600 : scenarioDurationSec(sc);
  const hours = durationSec / 3600;
  const peakRate = Math.max(...demand.hours.map((h) => h.rate));
  // Each failing check, with the page that fixes it (layout → Design; context and scenario → Scenario).
  const failing = [...lc.map((c) => ({ ...c, to: 'editor' as const })), ...cc.map((c) => ({ ...c, to: 'scenario' as const })), ...sc2.map((c) => ({ ...c, to: 'scenario' as const }))].filter((c) => c.status === 'fail');
  const blockers = failing.length;

  const inputKey = useMemo(() => simInputKey(project, sc, seed), [project, sc, seed]);
  // Rebuilt only when something the engine reads changes (inputKey), not on unrelated project updates.
  const input = useMemo(() => (blockers ? null : buildSimInput(project, sc, seed)), [inputKey, blockers]);

  const save = useCallback((r: SimulationResult) => addResult(r), [addResult]);
  const meta = useCallback(() => resultMeta(sc, seed), [sc, seed]);
  const playback = usePlayback(input, inputKey, save, meta);
  const saveSens = useCallback((r: SensitivityReport) => setSensitivity(r), [setSensitivity]);
  const worker = useWorkerRun(save, saveSens);
  const reps = sc.replications ?? DEFAULT_REPLICATIONS;
  const running = worker.state.status === 'running';

  const latest = [...project.results].reverse().find((r) => r.meta.scenarioId === sc.id) ?? project.results[project.results.length - 1];
  const stale = latest ? staleReasons(latest, project) : [];

  const runFull = () => {
    if (!input) return;
    playback.pause();
    worker.run(input, meta(), reps);
  };
  const reset = () => {
    playback.reset();
    if (!sc.deterministic) setFreeSeed(randomSeed());
  };

  const pf = playback.frame;
  const fraction = running ? (worker.state.status === 'running' ? worker.state.progress?.fraction ?? 0 : 0) : pf?.progress.fraction ?? 0;
  const simSec = pf?.displaySec ?? 0;
  const agents = pf?.agents ?? NO_AGENTS;
  const followed = cam3d === 'follow' && followId !== null ? agents.find((a) => a.id === followId) : undefined;

  const follow = (id: number | null) => {
    setFollowNote(null);
    setFollowId(id);
    if (id !== null) setCam3d('follow');
  };
  const chooseCamera = (c: SimCamera) => {
    setCam3d(c);
    if (c === 'follow' && (followId === null || !agents.some((a) => a.id === followId))) setFollowId(nextShopper(agents, null));
  };

  // The followed shopper left the store: move on to the next one, and say so.
  useEffect(() => {
    if (cam3d !== 'follow' || followId === null || !pf || agents.some((a) => a.id === followId)) return;
    const next = nextShopper(agents, followId);
    setFollowNote(`Shopper #${followId} left the store${next !== null ? `; now following #${next}` : ''}.`);
    setFollowId(next);
  }, [agents, cam3d, followId, pf]);
  const status: PlaybackStatus = running ? 'computing' : playback.playing ? 'running' : playback.finished ? 'finished' : pf ? 'paused' : 'ready';
  const live = pf?.counts;

  return (
    <PageBody wide>
      <PageHeader
        title="Shopper simulation"
        description="Watch shoppers move through the store, or run the whole scenario at once and save the result."
      />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="min-w-0 space-y-4 lg:col-span-8">
          <Card
            pad={false}
            title="Store view"
            subtitle={`${sc.name} · one sample run to watch`}
            actions={
              <div className="flex flex-wrap items-center justify-end gap-3">
                {view === '3d' && (
                  <>
                    <Toggle checked={seeThrough} onChange={setSeeThrough} label="See-through walls" />
                    <Segmented
                      size="sm"
                      value={cam3d}
                      onChange={chooseCamera}
                      options={[
                        { value: 'iso', label: 'Iso', title: 'Orbit around the store' },
                        { value: 'top', label: 'Top', title: 'Overhead view' },
                        { value: 'eye', label: 'Eye', title: 'Eye level at the entrance; drag to look around' },
                        { value: 'follow', label: 'Follow', title: 'Follow a shopper (or click one)', disabled: !agents.length },
                      ]}
                    />
                  </>
                )}
                <Segmented size="sm" value={view} onChange={setView} options={[{ value: '2d', label: '2D' }, { value: '3d', label: '3D' }]} />
              </div>
            }
          >
            {view === '2d' ? (
              <div className="soft-canvas-shell relative m-2 rounded-xl p-3">
                <PlaybackBadge status={status} speed={playback.speed} simSec={simSec} durationSec={durationSec} draining={!!pf?.progress.draining} clock={demand.adjusted && pf ? clockLabel(demand, simSec) : undefined} />
{running && (
                  <div className="soft-panel pointer-events-none absolute bottom-4 left-4 z-10 rounded-xl px-3 py-2 text-[12px] text-ink-2">Running {reps} days in the background ({Math.round(fraction * 100)}%). Nothing animates during a full run; press Play afterwards to watch one day.</div>
                )}
                <FloorPlanPreview fp={fp} cats={project.context.categories} showNav={showNav} showPaths className="block max-h-[520px] w-full">
                  {pf && <AgentLayer agents={pf.agents} />}
                </FloorPlanPreview>
              </div>
            ) : (
              <div className="relative m-2 h-[520px] overflow-hidden rounded-xl">
                <PlaybackBadge status={status} speed={playback.speed} simSec={simSec} durationSec={durationSec} draining={!!pf?.progress.draining} clock={demand.adjusted && pf ? clockLabel(demand, simSec) : undefined} />
                <Sim3D fp={fp} cats={project.context.categories} agents={agents} camera={cam3d} seeThrough={seeThrough} followId={cam3d === 'follow' ? followId : null} onPick={follow} />
                {running ? (
                  <div className="soft-panel pointer-events-none absolute bottom-4 left-4 rounded-xl px-3 py-2 text-[12px] text-ink-2">Running {reps} days in the background ({Math.round(fraction * 100)}%). Nothing animates during a full run; press Play afterwards to watch one day.</div>
                ) : !pf && (
                  <div className="soft-panel pointer-events-none absolute bottom-4 left-4 rounded-xl px-3 py-2 text-[12px] text-mute">Press Play to bring shoppers in. Click a shopper to follow them.</div>
                )}
              </div>
            )}
            {view === '3d' && cam3d === 'follow' ? (
              <div className="flex flex-wrap items-center gap-3 border-t border-line px-4 py-2 text-[12px]">
                {followed ? (
                  <span className="flex items-center gap-1.5 text-ink-2">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ background: MISSIONS[followed.mission].color }} />
                    Following shopper #{followed.id} · {MISSIONS[followed.mission].label} · {followed.impulse ? 'unplanned stop' : followed.status}
                  </span>
                ) : (
                  <span className="text-mute">No shopper to follow right now.</span>
                )}
                {followNote && <span className="text-faint">{followNote}</span>}
                <span className="ml-auto flex gap-2">
                  <Button size="sm" onClick={() => follow(nextShopper(agents, followId))} disabled={!agents.length}>Next shopper</Button>
                  <Button size="sm" variant="ghost" onClick={() => chooseCamera('iso')}>Stop following</Button>
                </span>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line px-4 py-2 text-[11px] text-mute">
                {view === '3d' ? (
                  <>
                    <span>Drag to orbit, scroll to zoom{cam3d === 'top' ? ', drag to pan' : ''}. Click a shopper to follow them.</span>
                    <span className="ml-auto flex items-center gap-3">
                      <span className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-full border-2 border-[#1d2129]" /> browsing</span>
                      <span className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-full border-2 border-[#e0a23a]" /> unplanned stop</span>
                    </span>
                  </>
                ) : (
                  <>
                    <span>Dots are shoppers, coloured by mission.</span>
                    {showNav && <span className="ml-auto flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-sm bg-bad/30" /> blocked (walls, fixtures, blocked paths; inflated by shopper radius)</span>}
                  </>
                )}
              </div>
            )}
          </Card>

        </div>

        <div className="min-w-0 space-y-4 lg:col-span-4">
          <Card title="Simulate" actions={<Badge tone={blockers ? 'bad' : 'ok'}>{blockers ? `${blockers} to fix` : 'Ready'}</Badge>}>
            <div className="grid grid-cols-1 gap-3">
              <div className="rounded-xl border border-line/70 p-3">
                {running ? (
                  <Button variant="danger" onClick={worker.cancel}><Square size={13} /> Cancel run</Button>
                ) : (
                  <Button variant="primary" onClick={runFull} disabled={!input}><Zap size={14} /> Run full simulation</Button>
                )}
                <p className="mt-2 text-[11px] leading-relaxed text-mute">
                  {worker.state.status === 'running' && `${worker.state.progress?.label ?? 'Starting'}… ${Math.round((worker.state.progress?.fraction ?? 0) * 100)}%. Computed in the background, not animated.`}
                  {worker.state.status === 'done' && (worker.state.kind === 'run' ? 'Done. Result saved; see Latest result.' : 'Done. Sensitivity report saved.')}
                  {worker.state.status === 'cancelled' && 'Cancelled. Nothing was saved.'}
                  {(worker.state.status === 'idle' || worker.state.status === 'error') && `For results: ${reps} simulated days computed in the background (not animated), average and range.`}
                </p>
              </div>
              <div className="rounded-xl border border-line/70 p-3">
                <div className="flex items-center gap-2">
                  {playback.playing ? (
                    <Button variant="primary" onClick={playback.pause}><Pause size={14} /> Pause</Button>
                  ) : (
                    <Button variant="primary" onClick={playback.play} disabled={!input || running || playback.finished}><Play size={14} /> {pf ? 'Resume' : 'Play'}</Button>
                  )}
                  <Button onClick={reset} disabled={!pf || running}><RotateCcw size={14} /> Reset</Button>
                </div>
                <p className="mt-2 text-[11px] leading-relaxed text-mute">Watch one sample day: shoppers walk on the store view above.</p>
              </div>
            </div>
            {worker.state.status === 'error' && <div className="mt-3"><Notice tone="bad" title="Run failed">{worker.state.message}</Notice></div>}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Segmented
                size="sm"
                value={String(playback.speed) as `${PlaybackSpeed}`}
                onChange={(v) => playback.setSpeed(Number(v) as PlaybackSpeed)}
                options={PLAYBACK_SPEEDS.map((s) => ({ value: String(s) as `${PlaybackSpeed}`, label: `${s}×`, title: `${s} simulated seconds per second` }))}
              />
              <div className="mx-2 h-1.5 min-w-[80px] flex-1 overflow-hidden rounded-full bg-sunken" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(fraction * 100)}>
                <div className="h-full rounded-full bg-accent transition-[width] duration-150" style={{ width: `${fraction * 100}%` }} />
              </div>
              <span className="tnum text-[12px] text-mute">
                {running ? `${Math.round(fraction * 100)}%` : `${formatSimClock(simSec)} / ${formatSimClock(durationSec)}`}
                {pf?.progress.draining && ' · store emptying'}
                {playback.finished && ' · finished'}
              </span>
            </div>
            {blockers > 0 && (
              <div className="mt-3">
                <Notice tone="bad" title={`Can’t run yet: ${blockers} thing${blockers > 1 ? 's' : ''} to fix`}>
                  <ul className="mt-1 space-y-1">
                    {failing.map((c) => (
                      <li key={c.id}>
                        <b className="font-medium">{c.label}:</b> {c.detail}{' '}
                        {c.id === 'zones' ? 'Assign each zone a category (select a zone in Design, or accept the drawing’s zone names). ' : ''}
                        <button className="font-medium text-accent-ink underline" onClick={() => goto(c.to)}>Fix in {c.to === 'editor' ? 'Design' : 'Scenario'}</button>
                      </li>
                    ))}
                  </ul>
                </Notice>
              </div>
            )}
            {playback.error && <div className="mt-3"><Notice tone="bad" title="Cannot start">{playback.error}</Notice></div>}
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px]">
              {live ? (
                <>
                  <span className="text-mute">In store <b className="tnum text-ink-2">{live.inStore}</b></span>
                  <span className="text-mute">Arrived <b className="tnum text-ink-2">{live.arrived}</b></span>
                  <span className="text-mute">Left <b className="tnum text-ink-2">{live.finished}</b></span>
                  {live.waiting > 0 && <span className="text-mute">Queueing outside <b className="tnum text-warn">{live.waiting}</b></span>}
                  {live.balked > 0 && <span className="text-mute">Balked <b className="tnum text-warn">{live.balked}</b></span>}
                </>
              ) : (
                <span className="text-mute">Mission colours (used everywhere):</span>
              )}
              <span className="ml-auto flex flex-wrap items-center gap-3">
                {MISSION_ORDER.map((m) => (
                  <span key={m} className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full" style={{ background: MISSIONS[m].color }} />{MISSIONS[m].label} <span className="tnum text-faint">{sc.missionMix[m]}%</span></span>
                ))}
              </span>
            </div>
          </Card>

          <Card
            title="Latest result"
            subtitle={latest ? latest.meta.scenarioName : undefined}
            actions={latest && <Button size="sm" variant="ghost" onClick={() => goto('results')}>Results</Button>}
          >
            {latest ? (
              <ResultSummary result={latest} categories={project.context.categories} stale={stale} />
            ) : (
              <p className="py-4 text-center text-[12px] text-mute">No result yet. Run the full simulation, or let a sample run reach the end.</p>
            )}
          </Card>


          <Fold
            title="Readiness checks"
            hint={blockers ? 'Some items block the run' : 'Everything the simulation needs is in place'}
            badge={<Badge tone={blockers ? 'bad' : 'ok'}>{blockers ? `${blockers} blocking` : 'Ready'}</Badge>}
            open={blockers > 0}
          >
            <div className="space-y-4">
              <CheckList title="Layout" checks={lc} to="editor" />
              <CheckList title="Context" checks={cc} to="scenario" />
              <CheckList title="Scenario" checks={sc2} to="scenario" />
            </div>
          </Fold>

          <Fold title="Run details" hint={`${sc.name} · ${hours} h · ${demand.adjusted ? `peak ${Math.round(peakRate)}/h` : `${sc.crowd.arrivalsPerHour}/h`}`}>
            <dl className="grid grid-cols-2 gap-y-1.5 text-[12px]">
              <dt className="text-mute">Scenario</dt><dd className="text-right font-medium">{sc.name}</dd>
              <dt className="text-mute">Seed</dt><dd className="tnum text-right">{seed}{!sc.deterministic && <span className="text-faint"> (random)</span>}</dd>
              <dt className="text-mute">Location</dt><dd className="text-right">{demand.adjusted ? AREA_PROFILES[demand.area].label : 'Not adjusted'}</dd>
              <dt className="text-mute">When</dt><dd className="text-right">{demand.adjusted ? demand.window : 'Flat arrivals'}</dd>
              <dt className="text-mute">Arrivals</dt><dd className="tnum text-right">{demand.adjusted ? `average ${Math.round(demand.expectedVisitors / Math.max(1, demand.hours.length))}/h · peak ${Math.round(peakRate)}/h` : `${sc.crowd.arrivalsPerHour} / h`}</dd>
              <dt className="text-mute">Duration</dt><dd className="tnum text-right">{hours} h</dd>
              <dt className="text-mute">Expected visitors</dt><dd className="tnum text-right">{Math.round(demand.expectedVisitors).toLocaleString()}</dd>
              <dt className="text-mute">Max concurrent</dt><dd className="tnum text-right">{sc.maxConcurrent}</dd>
              <dt className="text-mute">Replications</dt><dd className="tnum text-right">{reps} seeds</dd>
              <dt className="text-mute">Engine</dt><dd className="tnum text-right">{ENGINE_VERSION}</dd>
            </dl>
            <button className="mt-3 text-[11px] text-accent hover:underline" onClick={() => goto('scenario')}>Change in Scenario</button>
          </Fold>

          <Fold title="Advanced" hint="Sensitivity check and navigation grid" badge={project.sensitivity && <Badge tone="neutral">{project.sensitivity.rows.length} families</Badge>}>
            <div className="space-y-5">
              <div>
                <div className="mb-1 text-[12px] font-semibold text-ink-2">Sensitivity (±25%)</div>
                <p className="mb-2 text-[11px] leading-relaxed text-mute">Does the fixture ranking survive a 25% error in each guessed setting? About {(1 + 2 * 20) * sensSeeds} runs.</p>
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  <span className="text-[12px] text-mute">Seeds per variant</span>
                  <NumberInput className="w-20" value={sensSeeds} min={1} max={20} step={1} decimals={0} onChange={(v) => setSensSeeds(Math.max(1, Math.round(v)))} />
                  <Button size="sm" onClick={() => input && (playback.pause(), worker.sensitivity(input, sensSeeds))} disabled={!input || running}>Run sensitivity</Button>
                </div>
                {project.sensitivity && (
                  <SensitivityView
                    report={project.sensitivity}
                    stale={project.sensitivity.layoutVersion !== fp.layoutVersion || project.sensitivity.scenarioId !== sc.id ? 'Made for a different layout version or scenario; run again.' : null}
                  />
                )}
              </div>
              <div className="border-t border-line/60 pt-4">
                <div className="mb-2 text-[12px] font-semibold text-ink-2">Navigation grid</div>
                <Toggle checked={showNav} onChange={(v) => { setShowNav(v); if (v) setView('2d'); }} label="Show blocked cells on the 2D view" />
                <p className="mt-2 text-[11px] text-mute">Walkable area <b className="tnum text-ink-2">{(walkableShare(nav) * 100).toFixed(0)}%</b> of the plan · {nav.cols}×{nav.rows} cells @ {nav.cell} m</p>
              </div>
            </div>
          </Fold>

          <p className="px-1 text-[11px] leading-relaxed text-faint">Simulated, not observed: model output from assumed settings (docs/MODEL.md).</p>
        </div>
      </div>
      <div className="mt-4"><HowItWorks /></div>
    </PageBody>
  );
}
