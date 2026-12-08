import { useEffect, useRef } from 'react';
import { useReducedMotion, motion } from 'motion/react';

export type MascotMood = 'idle' | 'noticing' | 'feeding' | 'happy' | 'confused';

export function Mascot({ mood = 'idle' }: { mood?: MascotMood }) {
  const reduceMotion = useReducedMotion();
  const frameRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const alert = mood === 'noticing' || mood === 'feeding';
  const mouthHeight = mood === 'feeding' ? 12 : mood === 'noticing' ? 8 : mood === 'happy' ? 3 : mood === 'confused' ? 5 : 4;

  useEffect(() => {
    let lastX = Number.NaN;
    let lastY = Number.NaN;
    const setLook = (x: number, y: number) => {
      headRef.current?.style.setProperty('--mascot-tilt-x', `${y * -6}deg`);
      headRef.current?.style.setProperty('--mascot-tilt-y', `${x * 9}deg`);
      headRef.current?.style.setProperty('--mascot-eye-x', `${x * 5}px`);
      headRef.current?.style.setProperty('--mascot-eye-y', `${y * 3}px`);
    };
    const followPointer = (event: PointerEvent) => {
      const frame = frameRef.current;
      if (!frame) return;
      const rect = frame.getBoundingClientRect();
      const inside = event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom;
      if (!inside) {
        lastX = Number.NaN;
        lastY = Number.NaN;
        setLook(0, 0);
        return;
      }
      if (reduceMotion || (event.clientX === lastX && event.clientY === lastY)) return;
      lastX = event.clientX;
      lastY = event.clientY;
      const x = Math.max(-1, Math.min(1, ((event.clientX - rect.left) / rect.width - 0.5) * 2));
      const y = Math.max(-1, Math.min(1, ((event.clientY - rect.top) / rect.height - 0.5) * 2));
      setLook(x, y);
    };
    window.addEventListener('pointermove', followPointer);
    return () => window.removeEventListener('pointermove', followPointer);
  }, [reduceMotion]);

  return (
    <div
      ref={frameRef}
      className="mascot-tracking-frame"
      data-reduced-motion={Boolean(reduceMotion)}
    >
      <div ref={headRef} className={`mascot-object mascot-${mood}`}>
      <svg viewBox="0 0 270 250" className="mascot-art" role="img" aria-label="A soft, friendly Retail Twin mascot">
        <defs>
          <linearGradient id="mascot-clay" x1="0" x2="0.85" y1="0" y2="1">
            <stop offset="0" stopColor="#f3f1eb" />
            <stop offset="1" stopColor="#ced4df" />
          </linearGradient>
          <radialGradient id="mascot-glow" cx="33%" cy="22%" r="78%">
            <stop offset="0" stopColor="#fffefa" stopOpacity="0.84" />
            <stop offset="1" stopColor="#fffefa" stopOpacity="0" />
          </radialGradient>
        </defs>
        <ellipse cx="135" cy="226" rx="77" ry="10" fill="#9c9993" opacity="0.14" />
        <path className="mascot-head-shape" d="M38 118C38 57 77 19 133 18c58-1 99 37 100 97 1 66-40 116-98 117-56 1-96-46-97-114Z" fill="url(#mascot-clay)" />
        <path d="M38 118C38 57 77 19 133 18c58-1 99 37 100 97 1 66-40 116-98 117-56 1-96-46-97-114Z" fill="url(#mascot-glow)" />
        <ellipse cx="89" cy="66" rx="39" ry="17" fill="#fff" opacity="0.16" transform="rotate(-28 89 66)" />
        <g className="mascot-eyes">
          <motion.ellipse cx="99" cy="116" rx="7.5" ry="9" fill="#51524d" animate={{ ry: alert ? 12 : 9 }} transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }} />
          <motion.ellipse cx="171" cy="116" rx="7.5" ry="9" fill="#51524d" animate={{ ry: alert ? 12 : 9 }} transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }} />
          <circle cx="101" cy="113" r="2.1" fill="#fffefa" opacity="0.9" />
          <circle cx="173" cy="113" r="2.1" fill="#fffefa" opacity="0.9" />
        </g>
        <ellipse className="mascot-cheek" cx="74" cy="145" rx="11" ry="4.5" fill="#eca5b8" opacity={mood === 'happy' ? 0.42 : 0.18} />
        <ellipse className="mascot-cheek" cx="196" cy="145" rx="11" ry="4.5" fill="#eca5b8" opacity={mood === 'happy' ? 0.42 : 0.18} />
        <motion.ellipse
          cx="135"
          cy="151"
          rx={mood === 'happy' ? 13 : 10}
          fill="#636b79"
          initial={false}
          animate={{ ry: mouthHeight }}
          transition={{ duration: 0.17, ease: [0.23, 1, 0.32, 1] }}
          style={{ transformBox: 'fill-box', transformOrigin: '50% 50%' }}
        />
        {mood === 'happy' && <path d="M123 149q12 13 24 0" fill="none" stroke="#636b79" strokeWidth="3" strokeLinecap="round" />}
      </svg>
      </div>
    </div>
  );
}
