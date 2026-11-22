import { Info } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

/**
 * An (i) button that reveals a panel of explanation. Opens on hover and on keyboard focus; a click pins it open
 * (for touch screens) and another click, Escape or clicking elsewhere closes it. The pointer can move from the
 * button into the panel without it closing.
 */
export function InfoTip({ label, children, width = 340 }: { label: string; children: ReactNode; width?: number }) {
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
        <Info size={14} aria-hidden />
      </button>
      {open && (
        <span id={id} role="tooltip" className="soft-panel absolute left-0 top-full z-40 mt-1.5 block rounded-xl p-3 text-left font-normal normal-case tracking-normal" style={{ width }}>
          {children}
        </span>
      )}
    </span>
  );
}
