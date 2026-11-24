import { Info } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * An (i) button that reveals a panel of explanation. Opens on hover and on keyboard focus; a click pins it open
 * (for touch screens) and another click, Escape or clicking elsewhere closes it. The pointer can move from the
 * button into the panel without it closing.
 */
export function InfoTip({ label, children, width = 340, size = 14, floating = false }: { label: string; children: ReactNode; width?: number; size?: number; /** Draw the panel over the whole page, so a scrolling or clipped container cannot cut it off. */ floating?: boolean }) {
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [focused, setFocused] = useState(false);
  const open = hovered || pinned || focused;
  const id = useId();
  const root = useRef<HTMLSpanElement>(null);
  const leave = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setPinned(false);
      setHovered(false);
      setFocused(false);
    };
    const onDown = (e: PointerEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) {
        setPinned(false);
        setHovered(false);
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown);
    };
  }, [open]);
  useEffect(() => () => window.clearTimeout(leave.current), []);

  const enter = () => {
    window.clearTimeout(leave.current);
    setHovered(true);
  };
  const exit = () => {
    leave.current = window.setTimeout(() => setHovered(false), 120);
  };

  return (
    <span ref={root} className="relative inline-flex" onPointerEnter={enter} onPointerLeave={exit}>
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
        onClick={() => setPinned((p) => !p)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        className={`rounded-full p-0.5 transition-colors hover:text-accent-ink focus-visible:outline-2 focus-visible:outline-accent ${open ? 'text-accent-ink' : 'text-faint'}`}
      >
        <Info size={size} aria-hidden />
      </button>
      {open && !floating && (
        <span id={id} role="tooltip" className="soft-panel absolute left-0 top-full z-40 mt-1.5 block rounded-xl p-3 text-left font-normal normal-case tracking-normal" style={{ width }}>
          {children}
        </span>
      )}
      {open && floating && root.current && (() => {
        // Beside the icon, flipped up when there is no room below and kept inside the window.
        const r = root.current.getBoundingClientRect();
        const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
        const below = r.bottom + 6;
        const up = below + 160 > window.innerHeight;
        return createPortal(
          <span
            id={id}
            role="tooltip"
            onPointerEnter={enter}
            onPointerLeave={exit}
            className="soft-panel fixed z-[1000] block rounded-xl p-3 text-left text-[12px] font-normal normal-case leading-snug tracking-normal"
            style={{ width, left, ...(up ? { bottom: window.innerHeight - r.top + 6 } : { top: below }) }}
          >
            {children}
          </span>,
          document.body,
        );
      })()}
    </span>
  );
}
