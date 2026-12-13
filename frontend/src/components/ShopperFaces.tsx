import { motion, useReducedMotion } from 'motion/react';
import { useEffect, useRef, type ReactNode } from 'react';
import { MISSIONS, MISSION_ORDER } from '../domain/missions';
import type { MissionType } from '../domain/types';

/** What each kind of shopper would say about their visit, in their own words. */
export const SAYS: Record<MissionType, string> = {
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
    // Columns follow the card's own width (not the screen's), so each bubble has room for its whole sentence.
    <div className="@container">
    <div className="grid grid-cols-1 gap-x-5 gap-y-5 @lg:grid-cols-2 @5xl:grid-cols-4">
      {MISSION_ORDER.map((m, i) => (
        <div key={m} className="min-w-0">
          <div className="mb-1.5 flex items-center gap-1 whitespace-nowrap text-[13px] font-semibold text-ink">
            {MISSIONS[m].label}
            {info(m)}
          </div>
          <div className="flex items-center gap-3.5">
            <motion.div
              className="shrink-0"
              animate={reduceMotion ? undefined : { y: [0, -4, 0] }}
              transition={{ duration: 3.2, repeat: Infinity, ease: 'easeInOut', delay: i * 0.55 }}
            >
              <Face color={MISSIONS[m].color} still={!!reduceMotion} />
            </motion.div>
            <Bubble grow>{SAYS[m]}</Bubble>
          </div>
        </div>
      ))}
    </div>
    </div>
  );
}

/** A round head whose pupils lean towards the pointer (at most a few pixels). */
export function Face({ color, still, size = 56 }: { color: string; still: boolean; size?: number }) {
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
    <svg ref={svgRef} viewBox="0 0 64 64" width={size} height={size} className="drop-shadow-sm" aria-hidden>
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

/**
 * A speech bubble of fixed height (so all four match): a borderless soft card with a small tail on the left pointing
 * at the face. A faint shadow lifts it off the panel instead of an outline.
 */
export function Bubble({ children, grow = false, tail = 'left' }: { children: ReactNode; grow?: boolean; /** Which side the face is on. */ tail?: 'left' | 'right' }) {
  const fill = 'var(--bubble-fill, #fbfaf8)';
  return (
    <div className={`relative flex min-w-0 flex-1 items-center rounded-2xl px-3 text-[12px] leading-snug text-ink-2 shadow-[0_1px_3px_rgb(0_0_0/0.06)] ${grow ? 'min-h-[58px] py-2' : 'h-[58px]'}`} style={{ background: fill }}>
      <span className={grow ? '' : 'line-clamp-2'}>{children}</span>
      <span aria-hidden className="absolute top-1/2 h-0 w-0 -translate-y-1/2" style={tail === 'left' ? { left: -7, borderTop: '6px solid transparent', borderBottom: '6px solid transparent', borderRight: `8px solid ${fill}` } : { right: -7, borderTop: '6px solid transparent', borderBottom: '6px solid transparent', borderLeft: `8px solid ${fill}` }} />
    </div>
  );
}
