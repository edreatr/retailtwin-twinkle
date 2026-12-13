/**
 * The Persona page's right-hand rail as a receipt printer: what the designer has set so far comes out on a slip of
 * thermal paper. The slip feeds out of the slot when the page opens; when a value changes the printer runs again and
 * only that line is printed afresh, so it is plain what moved. Step lines on the slip open their step. Once
 * everything is set the slip is stamped, and "Continue to simulate" tears it and moves on.
 */
import { motion, useReducedMotion } from 'motion/react';
import { ArrowRight } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { goto } from '../components/AppShell';
import { ArchPlan } from '../components/ArchPlan';
import { cx } from '../components/ui';
import { storeTypeLabel } from '../domain/categories';
import { MISSIONS, MISSION_ORDER } from '../domain/missions';
import type { MissionType } from '../domain/types';
import type { FlowStatus } from '../editor/DesignFlow';
import { useProject } from '../store/projectStore';

const hh = (h: number) => `${String(h).padStart(2, '0')}:00`;
/** A stable short number for the slip, from the scenario's id. */
const slipNo = (s: string) => String([...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % 1_000_000).padStart(6, '0');

export interface ReceiptStep { id: string; title: string; status: FlowStatus; open: boolean; locked?: boolean }

export function PersonaReceipt({ steps, onOpen, mix, mixWaiting, canGo, expected, hours: perHour, facts, scenarioId, scenarioName }: {
  steps: ReceiptStep[];
  onOpen: (id: string) => void;
  mix: Record<MissionType, number>;
  mixWaiting: boolean;
  canGo: boolean;
  expected: number;
  hours: { hour: number; rate: number }[];
  facts: [string, string][];
  scenarioId: string;
  scenarioName: string;
}) {
  const project = useProject((s) => s.project);
  const fp = project.floorPlan;
  const reduce = !!useReducedMotion();
  const hours = perHour.map((h) => h.rate);
  const peak = Math.max(1, ...hours);
  const peakAt = hours.indexOf(Math.max(...hours));
  const visitors = (Math.round(expected / 10) * 10).toLocaleString();

  // Every printed value, by line; a change reprints that line (and runs the printer).
  const values: Record<string, string> = {
    store: `${storeTypeLabel(project.context)}|${fp.widthM.toFixed(0)}x${fp.depthM.toFixed(0)}|${fp.zones.length}`,
    ...Object.fromEntries(facts.map(([k, v]) => [k, v])),
    curve: hours.map((h) => Math.round(h)).join(','),
    ...Object.fromEntries(MISSION_ORDER.map((m) => [`mix-${m}`, String(Math.round(mix[m]))])),
    total: visitors,
    ...Object.fromEntries(steps.map((s) => [`step-${s.id}`, s.status])),
    ready: String(canGo),
  };
  const sig = JSON.stringify(values);
  const prev = useRef<Record<string, string> | null>(null);
  const [fresh, setFresh] = useState<{ keys: Set<string>; n: number }>({ keys: new Set(), n: 0 });
  const [busy, setBusy] = useState(true);
  const [printedAt, setPrintedAt] = useState(() => new Date());
  useEffect(() => {
    const before = prev.current;
    prev.current = values;
    if (!before) return;
    const changed = new Set(Object.keys(values).filter((k) => before[k] !== values[k]));
    if (!changed.size) return;
    setFresh((f) => ({ keys: changed, n: f.n + 1 }));
    setPrintedAt(new Date());
    setBusy(true);
  }, [sig]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!busy) return;
    const t = window.setTimeout(() => setBusy(false), fresh.n === 0 ? 1500 : 700);
    return () => window.clearTimeout(t);
  }, [busy, fresh.n]);

  /** A line that prints left to right when it is new; `i` staggers the first print down the slip. */
  const line = (key: string | string[], i: number, extra?: string) => {
    const keys = Array.isArray(key) ? key : [key];
    const isFresh = fresh.n > 0 && keys.some((k) => fresh.keys.has(k));
    // Two identical animations, alternated per print, so a line printed twice in a row starts over without remounting.
    return {
      className: cx('rc-line', extra, fresh.n === 0 && !reduce && 'is-first', isFresh && !reduce && `is-fresh p${fresh.n % 2}`),
      style: fresh.n === 0 ? { animationDelay: `${0.45 + i * 0.07}s` } : undefined,
    };
  };

  const [tearing, setTearing] = useState(false);
  const tear = () => {
    if (!canGo) return;
    if (reduce) return goto('simulation');
    setTearing(true);
    window.setTimeout(() => goto('simulation'), 520);
  };

  const stamp = printedAt.toLocaleString(undefined, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
  let n = 0;
  const row = (k: string, label: string, children: ReactNode) => (
    <div {...line(k, n++)}><span className="rc-k">{label}</span><span className="rc-dots" /><span className="rc-v">{children}</span></div>
  );

  return (
    <aside className="sp-rail rc" aria-label="Scenario receipt">
      <div className="rc-printer" data-busy={busy}>
        <div className="rc-printer-top">
          <span className="rc-brand">RT-01 <span>scenario printer</span></span>
          <span className="rc-vents" aria-hidden />
          <span className="rc-led" aria-label={busy ? 'Printing' : 'Ready'} title={busy ? 'Printing' : 'Ready'} />
        </div>
        <div className="rc-slot" aria-hidden />
      </div>

      <div className="rc-feed">
        <motion.div
          key={`feed-${fresh.n === 0 ? 0 : 1}`}
          className="rc-paper"
          initial={reduce ? false : fresh.n === 0 ? { y: '-100%' } : false}
          animate={tearing ? { y: 60, rotate: -3, opacity: 0 } : { y: 0, rotate: 0, opacity: 1 }}
          transition={tearing ? { duration: 0.5, ease: [0.55, 0, 0.75, 0.2] } : { duration: 1.4, ease: [0.3, 0.1, 0.2, 1] }}
        >
          <motion.div key={fresh.n} className="rc-print" initial={reduce || fresh.n === 0 ? false : { y: -10 }} animate={{ y: 0 }} transition={{ duration: 0.35, ease: [0.23, 1, 0.32, 1] }}>
            <div className="rc-head">
              <div {...line('store', n++)}><b className="rc-title">retail twin</b></div>
              <div {...line('store', n++)}>Scenario receipt</div>
              <div {...line('store', n++)}>{scenarioName.toUpperCase()}</div>
              <div {...line(Object.keys(values), n++, 'rc-meta')}><span>NO. {slipNo(scenarioId)}</span><span>{stamp}</span></div>
            </div>
            <hr className="rc-hr" />

            <div {...line('store', n++, 'rc-sub')}>STORE</div>
            <div className="rc-plan" aria-hidden><ArchPlan fp={fp} cats={project.context.categories} minimal className="block h-[96px] w-full" /></div>
            {row('store', 'TYPE', storeTypeLabel(project.context))}
            {row('store', 'SIZE', `${fp.widthM.toFixed(0)} × ${fp.depthM.toFixed(0)} M`)}
            {row('store', 'ZONES', fp.zones.length)}
            <hr className="rc-hr" />

            <div {...line(facts.map(([k]) => k), n++, 'rc-sub')}>SETUP</div>
            {facts.map(([k, v]) => <div key={k} className="contents">{row(k, k.toUpperCase(), v)}</div>)}
            <hr className="rc-hr" />

            <div {...line('curve', n++, 'rc-sub')}>ARRIVALS / HOUR</div>
            <div {...line('curve', n++)}>
              <div className="rc-bars" aria-hidden>
                {hours.map((r, i) => <i key={i} className={i === peakAt ? 'is-peak' : undefined} style={{ height: `${Math.max(8, (r / peak) * 100)}%` }} />)}
              </div>
              {perHour.length > 0 && perHour.length <= 24 && (
                <div className="rc-axis"><span>{hh(perHour[0].hour)}</span><span>PEAK {hh(perHour[peakAt].hour)} · {Math.round(hours[peakAt])}/H</span><span>{hh((perHour[perHour.length - 1].hour + 1) % 24)}</span></div>
              )}
            </div>
            <hr className="rc-hr" />

            <div {...line(MISSION_ORDER.map((m) => `mix-${m}`), n++, 'rc-sub')}>WHO COMES{mixWaiting && <span className="rc-faint"> · PENDING</span>}</div>
            {MISSION_ORDER.map((m) => (
              <div key={m} className="contents">{row(`mix-${m}`, MISSIONS[m].label.toUpperCase(), <><span className="rc-mix" style={{ background: MISSIONS[m].color }} aria-hidden />{Math.round(mix[m])}%</>)}</div>
            ))}
            <hr className="rc-hr is-double" />

            <div {...line('total', n++, 'rc-total')}>
              <span>EXPECTED<br />VISITORS</span><b className="tnum">{visitors}</b>
            </div>
            <hr className="rc-hr" />

            <div className="rc-sub rc-line">CHECKLIST</div>
            {steps.map((s, i) => {
              const l = line(`step-${s.id}`, n++, cx('rc-step', s.open && 'is-open'));
              return (
              <button key={s.id} className={l.className} style={l.style} type="button" disabled={s.locked} onClick={() => onOpen(s.id)}>
                <span>[{s.status === 'done' ? 'X' : s.status === 'warn' ? '!' : ' '}]</span>
                <span className="min-w-0 flex-1 truncate">{String(i + 1).padStart(2, '0')} {s.title.toUpperCase()}</span>
                <span className="rc-faint">{s.status === 'done' ? 'OK' : s.status === 'warn' ? 'CHECK' : s.locked ? 'LOCKED' : s.status === 'waiting' ? 'AUTO' : 'TODO'}</span>
              </button>
              );
            })}
            <hr className="rc-hr" />

            <div className="rc-foot">
              <div {...line('ready', n++, 'rc-thanks')}><span>{canGo ? <>READY TO<br />SIMULATE!</> : <>ALMOST<br />THERE…</>}</span></div>
              <Barcode value={`${slipNo(scenarioId)}${visitors}`} />
              <div className="rc-line rc-center rc-small">{canGo ? 'GOOD TO GO' : 'FINISH THE STEPS ABOVE'}</div>
              <div className="rc-center rc-small mt-3">Scenario #{slipNo(scenarioId).slice(-3)}<br />Thank you for planning ahead.</div>
            </div>
            {canGo && <div key={`stamp-${fresh.n}`} className={cx('rc-stamp', !reduce && 'is-in')} aria-hidden>READY</div>}
          </motion.div>
          <div className="rc-edge" aria-hidden />
        </motion.div>
      </div>

      <button type="button" className={cx('rc-go', canGo && 'is-ready')} disabled={!canGo} onClick={tear}>
        {canGo ? <>Continue to simulate <ArrowRight size={14} /></> : 'Finish the steps to print'}
      </button>
    </aside>
  );
}

/** A decorative barcode drawn from the slip's own text, so each slip's code is its own. */
function Barcode({ value }: { value: string }) {
  const bars = useMemo(() => {
    const out: { x: number; w: number }[] = [];
    let x = 0;
    for (const ch of `*${value}*`) {
      const c = ch.charCodeAt(0);
      for (let k = 0; k < 4; k++) {
        const w = 1 + ((c >> k) & 1) + ((c >> (k + 3)) & 1);
        out.push({ x, w });
        x += w + 1 + ((c >> (k + 1)) & 1);
      }
    }
    return { out, width: x };
  }, [value]);
  return (
    <svg viewBox={`0 0 ${bars.width} 30`} preserveAspectRatio="none" className="rc-barcode" aria-hidden>
      {bars.out.map((b, i) => <rect key={i} x={b.x} y={0} width={b.w} height={30} fill="#1d1d1b" />)}
    </svg>
  );
}
