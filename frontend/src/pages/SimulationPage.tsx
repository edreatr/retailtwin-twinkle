import { HowItWorks } from '../simulation/HowItWorks';
import { Check, ChevronRight, Eye, Lock, Pause, Play, RotateCcw, Square, Zap } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { goto } from '../components/AppShell';
import { ArchPlan } from '../components/ArchPlan';
import { Badge, Button, Card, Notice, PageBody, PageHeader, Segmented, Toggle, cx } from '../components/ui';
import { buildDemand, clockLabel } from '../domain/demand';
import { MISSIONS, MISSION_ORDER } from '../domain/missions';
import { contextChecks, layoutChecks, scenarioChecks } from '../domain/progress';
import { placeholderStopTimes } from '../domain/categoryEstimate';
import { useCategoryEstimate } from '../editor/useCategoryEstimate';
import { staleReasons } from '../domain/results';
import type { SensitivityReport, SimulationResult } from '../domain/types';
import { PLAYBACK_SPEEDS, type PlaybackSpeed } from '../sim/clock';
import { scenarioDurationSec, type AgentSnapshot } from '../sim/engine';
import { AgentLayer } from '../simulation/AgentLayer';
import { FollowCard } from '../simulation/FollowCard';
import { Sim3D, type SimCamera } from '../simulation/Sim3D';
import { nextShopper } from '../simulation/sim3dMath';
import { formatSimClock } from '../simulation/interpolate';
import { ResultSummary } from '../simulation/ResultSummary';
import { RunMessage } from '../simulation/RunMessage';
import { ArrivalsChart, timelineStepSec } from '../simulation/VisitorsChart';
import { buildSimInput, randomSeed, resultMeta, simInputKey } from '../simulation/simInput';
import { usePlayback } from '../simulation/usePlayback';
import { useWorkerRun } from '../simulation/useWorkerRun';
import { DEFAULT_REPLICATIONS } from '../domain/missions';
import { selectActiveScenario, useProject } from '../store/projectStore';
import { ProgressTrack, useActivity } from '../components/Activity';

const NO_AGENTS: AgentSnapshot[] = [];

type PlaybackStatus = 'ready' | 'running' | 'paused' | 'finished' | 'computing';

const STATUS_LOOK: Record<PlaybackStatus, { label: string; dot: string }> = {
  ready: { label: 'Ready', dot: 'bg-faint' },
  running: { label: 'Running', dot: 'bg-ok motion-safe:animate-pulse' },
  paused: { label: 'Paused', dot: 'bg-warn' },
  finished: { label: 'Finished', dot: 'bg-accent-ink' },
  computing: { label: 'Running full simulation', dot: 'bg-ok motion-safe:animate-pulse' },
};

/**
 * The page's three moves in order, so it is plain that the analysis waits on a full run: watching a sample is
 * optional, the full run is what saves a result, and only then does "See the analysis" open.
 */
function SimFlow({ watched, running, fraction, fullDone, reps, disabled, onRun }: { watched: boolean; running: boolean; fraction: number; fullDone: boolean; reps: number; disabled: boolean; onRun: () => void }) {
  const steps = [
    { n: 1, title: 'Watch a sample', sub: 'Optional · press Play', state: watched ? 'done' : 'idle' },
    { n: 2, title: 'Run full simulation', sub: running ? `Running… ${Math.round(fraction * 100)}%` : fullDone ? `${reps} repeats saved` : `${reps} repeats · required`, state: fullDone ? 'done' : running ? 'active' : 'next' },
    { n: 3, title: 'See the analysis', sub: fullDone ? 'Ready' : 'Unlocks after step 2', state: fullDone ? 'next' : 'locked' },
  ] as const;
  return (
    <ol className="sim-flow mb-4" aria-label="Steps on this page">
      {steps.map((st) => (
        <li key={st.n} className={cx('sim-flow-step', `is-${st.state}`)}>
          <span className="sim-flow-mark">{st.state === 'done' ? <Check size={13} strokeWidth={3} /> : st.state === 'locked' ? <Lock size={12} /> : st.n}</span>
          <span className="min-w-0">
            <span className="block truncate text-[13px] font-semibold">{st.title}</span>
            <span className="block truncate text-[11.5px] opacity-75">{st.sub}</span>
          </span>
          {st.n === 2 && !fullDone && !running && <Button variant="primary" size="sm" className="ml-auto shrink-0" disabled={disabled} onClick={onRun}><Zap size={13} /> Run</Button>}
          {st.n === 2 && running && <span className="sim-flow-bar" style={{ transform: `scaleX(${fraction})` }} aria-hidden />}
          {st.n === 3 && fullDone && <Button variant="primary" size="sm" className="ml-auto shrink-0" onClick={() => goto('results')}>Open <ChevronRight size={13} /></Button>}
        </li>
      ))}
    </ol>
  );
}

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
  const sc = selectActiveScenario(project);
  const fp = project.floorPlan;
  const [view, setView] = useState<'2d' | '3d'>('2d');
  const [cam3d, setCam3d] = useState<SimCamera>('iso');
  const [seeThrough, setSeeThrough] = useState(true);
  const [followId, setFollowId] = useState<number | null>(null);
  const [followNote, setFollowNote] = useState<string | null>(null);
  const [freeSeed, setFreeSeed] = useState(randomSeed);
  const seed = sc.deterministic ? sc.seed : freeSeed;

  const lc = useMemo(() => layoutChecks(project), [project]);
  const cc = contextChecks(project);
  const placeholderCats = placeholderStopTimes(project.context.categories);
  const { estimating, ready: estimateReady, rerun: rerunEstimate } = useCategoryEstimate();
  const sc2 = scenarioChecks(project);
  const demand = useMemo(() => buildDemand(sc, project.context), [sc, project.context]);
  const durationSec = demand.adjusted ? demand.hours.length * 3600 : scenarioDurationSec(sc);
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

  // Analysis needs a full run (many repeats) of this scenario that is still up to date; a watched sample is not enough.
  const fullDone = !!latest && latest.meta.scenarioId === sc.id && (latest.ensemble?.seeds.length ?? 0) > 1 && stale.length === 0;
  const runRef = useRef<HTMLDivElement>(null);
  const [nudge, setNudge] = useState(0);
  const pointToRun = () => {
    runRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setNudge((n) => n + 1);
  };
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
  useActivity(running, 'Running the full simulation', running ? fraction : null);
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

  // Arrivals so far during playback, sampled on the same steps a saved run uses; cleared when playback restarts.
  const liveLine = useRef<{ arrived: number[]; inStore: number[]; lastSec: number; startedAt: number }>({ arrived: [], inStore: [], lastSec: 0, startedAt: 0 });
  const tlStep = timelineStepSec(durationSec);
  if (!pf || simSec < liveLine.current.lastSec) liveLine.current = { arrived: [], inStore: [], lastSec: 0, startedAt: Date.now() };
  if (pf && live) {
    const L = liveLine.current;
    if (!L.arrived.length) { L.arrived.push(0); L.inStore.push(0); }
    while (L.arrived.length * tlStep <= Math.min(simSec, durationSec)) { L.arrived.push(live.arrived); L.inStore.push(live.inStore); }
    L.lastSec = simSec;
  }
  // The live line shows while a playback is the newest thing to look at; a full run saved after it takes over.
  const latestAt = latest ? Date.parse(latest.createdAt) || 0 : 0;
  const showLive = !!pf && !!live && !running && (playback.playing || latestAt < liveLine.current.startedAt);
  const liveChart = showLive && live ? (
    <ArrivalsChart
      s={{ stepSec: tlStep, arrived: liveLine.current.arrived, head: { sec: Math.min(simSec, durationSec), arrived: live.arrived }, totalSec: durationSec, expected: demand.adjusted ? demand.hours.map((h) => h.rate) : Array.from({ length: Math.max(1, Math.ceil(durationSec / 3600 - 1e-9)) }, () => sc.crowd.arrivalsPerHour) }}
      clock={demand.adjusted ? (sec) => clockLabel(demand, sec) : undefined}
      caption={playback.finished ? 'This sample run' : 'Live, this sample run'}
    />
  ) : null;

  return (
    <PageBody wide>
      <PageHeader
        title="Shopper simulation"
        description="Watch shoppers move through the store, then run the full simulation to unlock the analysis."
        actions={fullDone && !running ? (
          <Button variant="primary" onClick={() => goto('results')}>See the analysis <ChevronRight size={14} /></Button>
        ) : (
          <Button className="sim-locked" onClick={pointToRun} title="Run the full simulation first"><Lock size={13} /> See the analysis</Button>
        )}
      />
      <SimFlow
        watched={!!pf}
        running={running}
        fraction={fraction}
        fullDone={fullDone}
        reps={reps}
        disabled={!input}
        onRun={() => { pointToRun(); runFull(); }}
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
                  <div className="soft-panel pointer-events-none absolute bottom-4 left-4 z-10 rounded-xl px-3 py-2 text-[12px] text-ink-2">Running {reps} repeats in the background ({Math.round(fraction * 100)}%). Nothing animates during a full run; press Play afterwards to watch one run.</div>
                )}
                {/* the same architectural drawing as the landing page and Design, with the shoppers walking on it */}
                <ArchPlan fp={fp} cats={project.context.categories} showPaths className="block max-h-[520px] w-full">
                  {pf && <AgentLayer agents={pf.agents} />}
                </ArchPlan>
              </div>
            ) : (
              <div className="relative m-2 h-[520px] overflow-hidden rounded-xl">
                <PlaybackBadge status={status} speed={playback.speed} simSec={simSec} durationSec={durationSec} draining={!!pf?.progress.draining} clock={demand.adjusted && pf ? clockLabel(demand, simSec) : undefined} />
                <Sim3D fp={fp} cats={project.context.categories} agents={agents} camera={cam3d} seeThrough={seeThrough} followId={cam3d === 'follow' ? followId : null} onPick={follow} />
                {running ? (
                  <div className="soft-panel pointer-events-none absolute bottom-4 left-4 rounded-xl px-3 py-2 text-[12px] text-ink-2">Running {reps} repeats in the background ({Math.round(fraction * 100)}%). Nothing animates during a full run; press Play afterwards to watch one run.</div>
                ) : !pf && (
                  <div className="soft-panel pointer-events-none absolute bottom-4 left-4 rounded-xl px-3 py-2 text-[12px] text-mute">Press Play to bring shoppers in. Click a shopper to follow them.</div>
                )}
              </div>
            )}
            {view === '3d' && cam3d === 'follow' ? (
              <div className="flex flex-wrap items-center gap-3 border-t border-line px-4 py-2 text-[12px]">
                {followed ? (
                  <FollowCard a={followed} cats={project.context.categories} agents={agents} />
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
                <div className="mb-2 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-mute"><Eye size={12} /> Watch a sample <span className="font-normal normal-case tracking-normal text-faint">· optional</span></div>
                <div className="flex items-center gap-2">
                  {playback.playing ? (
                    <Button variant="primary" onClick={playback.pause}><Pause size={14} /> Pause</Button>
                  ) : (
                    <Button variant="primary" onClick={playback.play} disabled={!input || running || playback.finished}><Play size={14} /> {pf ? 'Resume' : 'Play'}</Button>
                  )}
                  <Button onClick={reset} disabled={!pf || running}><RotateCcw size={14} /> Reset</Button>
                </div>
                <p className="mt-2 text-[11px] leading-relaxed text-mute">Watch one sample run: shoppers walk on the store view above.</p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <Segmented
                    size="sm"
                    value={String(playback.speed) as `${PlaybackSpeed}`}
                    onChange={(v) => playback.setSpeed(Number(v) as PlaybackSpeed)}
                    options={PLAYBACK_SPEEDS.map((s) => ({ value: String(s) as `${PlaybackSpeed}`, label: `${s}×`, title: `${s} simulated seconds per second` }))}
                  />
                  <ProgressTrack className="mx-2 min-w-[80px] flex-1" fraction={fraction} done={!running} label={running ? 'Simulation progress' : 'Playback progress'} />
                  <span className="tnum text-[12px] text-mute">
                    {running ? `${Math.round(fraction * 100)}%` : `${formatSimClock(simSec)} / ${formatSimClock(durationSec)}`}
                    {pf?.progress.draining && ' · store emptying'}
                    {playback.finished && ' · finished'}
                  </span>
                </div>
              </div>
              <div ref={runRef} key={nudge} className={cx('sim-run-box rounded-xl border p-3', fullDone ? 'border-line/70' : 'is-required', nudge > 0 && 'is-nudged')}>
                <div className="mb-2 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-mute">
                  <Zap size={12} /> Full simulation
                  {fullDone
                    ? <span className="ml-auto inline-flex items-center gap-1 font-semibold normal-case tracking-normal text-ok"><Check size={12} strokeWidth={3} /> Saved</span>
                    : <span className="ml-auto rounded-full bg-accent-ink px-1.5 py-px text-[9.5px] font-semibold text-white">Required for analysis</span>}
                </div>
                {running ? (
                  <Button variant="danger" onClick={worker.cancel}><Square size={13} /> Cancel run</Button>
                ) : (
                  <Button variant="primary" className={cx(!fullDone && 'sim-run-cta', 'w-full')} onClick={runFull} disabled={!input}><Zap size={14} /> {fullDone ? 'Run again' : 'Run full simulation'}</Button>
                )}
                <p className="mt-2 text-[11px] leading-relaxed text-mute">
                  {worker.state.status === 'running' && (worker.state.kind === 'run'
                    ? <RunMessage progress={worker.state.progress} />
                    : `${worker.state.progress?.label ?? 'Starting'}… ${Math.round((worker.state.progress?.fraction ?? 0) * 100)}%. Computed in the background, not animated.`)}
                  {worker.state.status === 'done' && (worker.state.kind === 'run' ? `Done: ${reps} repeats saved.` : 'Done. Sensitivity report saved.')}
                  {worker.state.status === 'cancelled' && 'Cancelled. Nothing was saved.'}
                  {(worker.state.status === 'idle' || worker.state.status === 'error') && `For results: the scenario repeated ${reps} times in the background (not animated), average and range.`}
                </p>
                {worker.state.status === 'done' && worker.state.kind === 'run' && (
                  <Button className="mt-2.5 w-full justify-center" variant="primary" onClick={() => goto('results')}>
                    See the analysis <ChevronRight size={14} />
                  </Button>
                )}
              </div>
            </div>
            {worker.state.status === 'error' && <div className="mt-3"><Notice tone="bad" title="Run failed">{worker.state.message}</Notice></div>}
            {blockers > 0 && (
              <div className="mt-3">
                <Notice tone="bad" title={`Can’t run yet: ${blockers} thing${blockers > 1 ? 's' : ''} to fix`}>
                  <ul className="mt-1 space-y-1">
                    {failing.map((c) => (
                      <li key={c.id}>
                        <b className="font-medium">{c.label}:</b> {c.detail}{' '}
                        {c.id === 'zones' ? 'Assign each zone a category (select a zone in Design, or accept the drawing’s zone names). ' : ''}
                        <button className="font-medium text-accent-ink underline" onClick={() => goto(c.to)}>Fix in {c.to === 'editor' ? 'Design' : 'Persona'}</button>
                      </li>
                    ))}
                  </ul>
                </Notice>
              </div>
            )}
            {placeholderCats.length > 0 && (
              <div className="mt-3">
                <Notice tone="warn" title={estimating ? 'Estimating stop times…' : 'Some stop times are a 30 s placeholder'}>
                  {estimating
                    ? 'The AI is estimating how long shoppers stop at each category. This takes a few seconds.'
                    : <>{placeholderCats.map((c) => c.name).join(', ')} {placeholderCats.length > 1 ? 'use' : 'uses'} 30 s per stop, the same for every category. </>}
                  {!estimating && (estimateReady
                    ? <button className="font-medium text-accent-ink underline" onClick={() => void rerunEstimate()}>Estimate now</button>
                    : <button className="font-medium text-accent-ink underline" onClick={() => goto('editor')}>Name every zone and the store type in Design</button>)}
                </Notice>
              </div>
            )}
            {playback.error && <div className="mt-3"><Notice tone="bad" title="Cannot start">{playback.error}</Notice></div>}
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px]">
              {live ? (
                <>
                  <span className="text-mute">In store <b className="tnum text-ink-2">{live.inStore}</b></span>
                  <span className="text-mute">Arrived <b className="tnum text-ink-2">{live.arrived}</b>{live.parties > 0 && live.parties < live.arrived && <span className="text-faint"> ({live.arrived - live.parties > 0 ? `${live.parties} parties` : ''})</span>}</span>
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
        </div>
      </div>
      {/* Full width under the store view, so its parts sit side by side instead of trailing down one narrow column. */}
      <div className="mt-4">
        <Card
          title="Latest result"
          subtitle={latest ? latest.meta.scenarioName : undefined}
          actions={latest && <Button size="sm" variant="ghost" onClick={() => goto('results')}>Results</Button>}
        >
          {latest ? (
            <ResultSummary result={latest} categories={project.context.categories} stale={stale} chart={liveChart ?? undefined} />
          ) : liveChart ? (
            liveChart
          ) : (
            <p className="py-4 text-center text-[12px] text-mute">No result yet. Run the full simulation, or let a sample run reach the end.</p>
          )}
        </Card>
      </div>
      <div className="mt-4"><HowItWorks /></div>
    </PageBody>
  );
}
