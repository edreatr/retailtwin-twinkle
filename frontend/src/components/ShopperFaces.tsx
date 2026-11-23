import { motion, useReducedMotion } from 'motion/react';
import { useEffect, useRef, type ReactNode } from 'react';
import { MISSIONS, MISSION_ORDER } from '../domain/missions';
import type { MissionType } from '../domain/types';

/** What each kind of shopper would say about their visit, in their own words. */
const SAYS: Record<MissionType, string> = {
  quick: "I'm in and out for something specific.",
  considered: "I'm here to buy, so I'll compare a few options.",
  exploratory: "Just browsing to see what's new!",
  social: 'Out with friends. No rush at all.',
};

/**
 * The four kinds of shopper as floating faces with speech bubbles. Their eyes follow the pointer a little.
 * `info` renders next to each name (e.g. an InfoTip with the mission's behaviour).
 */
export function ShopperFaces({ info }: { info: (m: MissionType) => ReactNode }) {
  const reduceMotion = useReducedMotion();
  return (
    <div className="grid grid-cols-1 gap-x-4 gap-y-5 sm:grid-cols-2 xl:grid-cols-4">
      {MISSION_ORDER.map((m, i) => (
        <div key={m} className="flex min-w-0 items-end gap-2">
          <div className="flex shrink-0 flex-col items-center">
            <span className="mb-1 flex items-center gap-1 whitespace-nowrap text-[13px] font-semibold text-ink">
              {MISSIONS[m].label}
              {info(m)}
            </span>
            <motion.div
              animate={reduceMotion ? undefined : { y: [0, -5, 0] }}
              transition={{ duration: 3.2, repeat: Infinity, ease: 'easeInOut', delay: i * 0.55 }}
            >
              <Face color={MISSIONS[m].color} still={!!reduceMotion} />
            </motion.div>
          </div>
          <Bubble>{SAYS[m]}</Bubble>
        </div>
      ))}
    </div>
  );
}

/** A round head whose pupils lean towards the pointer (at most a few pixels). */
function Face({ color, still }: { color: string; still: boolean }) {
  const svgRef = useRef<SVGSVGElement>(null);
  const eyesRef = useRef<SVGGElement>(null);

  useEffect(() => {
    if (still) return;
    let frame = 0;
    const onMove = (e: PointerEvent) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const svg = svgRef.current;
        const eyes = eyesRef.current;
        if (!svg || !eyes) return;
        const r = svg.getBoundingClientRect();
        const dx = e.clientX - (r.left + r.width / 2);
        const dy = e.clientY - (r.top + r.height / 2);
        const d = Math.hypot(dx, dy) || 1;
        const reach = Math.min(1, d / 160) * 2.6; // nearer pointer → smaller lean
        eyes.setAttribute('transform', `translate(${((dx / d) * reach).toFixed(2)} ${((dy / d) * reach).toFixed(2)})`);
      });
    };
    window.addEventListener('pointermove', onMove);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', onMove);
    };
  }, [still]);

  return (
    <svg ref={svgRef} viewBox="0 0 64 64" className="h-14 w-14 drop-shadow-sm" aria-hidden>
      <circle cx="32" cy="32" r="28" fill={color} />
      <ellipse cx="24" cy="20" rx="10" ry="6" fill="#fff" opacity="0.18" />
      <ellipse cx="19" cy="38" rx="4" ry="2.4" fill="#ff7a8a" opacity="0.55" />
      <ellipse cx="45" cy="38" rx="4" ry="2.4" fill="#ff7a8a" opacity="0.55" />
      <g ref={eyesRef} style={{ transition: 'transform 120ms ease-out' }}>
        <circle cx="24" cy="31" r="3.4" fill="#1d1d24" />
        <circle cx="40" cy="31" r="3.4" fill="#1d1d24" />
        <circle cx="25.2" cy="29.8" r="1.1" fill="#fff" />
        <circle cx="41.2" cy="29.8" r="1.1" fill="#fff" />
      </g>
      <path d="M28.5 39.5 Q32 42.5 35.5 39.5" stroke="#1d1d24" strokeWidth="1.6" fill="none" strokeLinecap="round" />
    </svg>
  );
}

/** A speech bubble whose tail points down-left, towards the face. */
function Bubble({ children }: { children: ReactNode }) {
  return (
    <div className="relative mb-4 min-w-0 flex-1">
      <div className="relative z-[1] rounded-2xl border-2 border-ink/80 bg-panel px-3 py-2 text-[12px] leading-snug text-ink-2 shadow-panel">{children}</div>
      <span className="absolute -bottom-[7px] left-3 z-[2] h-3.5 w-3.5 rotate-45 border-b-2 border-r-2 border-ink/80 bg-panel" style={{ transform: 'skewX(-12deg) rotate(45deg)' }} aria-hidden />
    </div>
  );
}
