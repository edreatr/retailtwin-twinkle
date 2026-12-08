import { Database } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

const MARGIN = 8; // closest the panel may come to the edge of the window, px
const GAP = 6; // space between the button and the panel, px

/** The "source" mark every tip shows in place of an (i): each panel says where its numbers or claims come from. */
export function SourceIcon({ size = 14 }: { size?: number }) {
  return <Database size={size} strokeWidth={2.2} aria-hidden />;
}

/**
 * A source button (database mark) that reveals a panel of explanation. Opens on hover and on keyboard focus; a click pins it open
 * (for touch screens) and another click, Escape or clicking elsewhere closes it. The pointer can move from the
 * button into the panel without it closing.
 *
 * The panel is drawn in a portal on top of the page and kept inside the window: it shifts left near the right edge,
 * opens upwards when there is no room below, and narrows on small screens. Being in a portal, it is never clipped by
 * a scrolling or overflow-hidden parent.
 */
export function InfoTip({ label, children, width = 340, size = 14, icon }: { label: string; children: ReactNode; width?: number; size?: number; /** In place of the plain source mark: e.g. one with a count of web sources. */ icon?: ReactNode }) {
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [focused, setFocused] = useState(false);
  const open = hovered || pinned || focused;
  const id = useId();
  const root = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLSpanElement>(null);
  const leave = useRef<number | undefined>(undefined);
  const [pos, setPos] = useState<{ left: number; top: number; width: number } | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setPinned(false);
      setHovered(false);
      setFocused(false);
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (root.current?.contains(t) || panel.current?.contains(t)) return;
      setPinned(false);
      setHovered(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown);
    };
  }, [open]);
  useEffect(() => () => window.clearTimeout(leave.current), []);

  // Place the panel under the button (or above it if it does not fit), clamped inside the window.
  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    const place = () => {
      const b = button.current?.getBoundingClientRect();
      if (!b) return;
      const vw = document.documentElement.clientWidth;
      const vh = window.innerHeight;
      const w = Math.min(width, vw - 2 * MARGIN);
      const left = Math.min(Math.max(MARGIN, b.left), vw - MARGIN - w);
      const h = panel.current?.offsetHeight ?? 0;
      const below = b.bottom + GAP;
      const above = b.top - GAP - h;
      const top = below + h <= vh - MARGIN || above < MARGIN ? Math.min(below, Math.max(MARGIN, vh - MARGIN - h)) : above;
      setPos((p) => (p && p.left === left && p.top === top && p.width === w ? p : { left, top, width: w }));
    };
    place();
    const raf = requestAnimationFrame(place); // again once the panel has its real height
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, width]);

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
        ref={button}
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
        onClick={() => setPinned((p) => !p)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        className={`${icon ? 'rounded-md' : 'rounded-full'} p-0.5 transition-colors hover:text-accent-ink focus-visible:outline-2 focus-visible:outline-accent ${open ? 'text-accent-ink' : 'text-faint'}`}
      >
        {icon ?? <SourceIcon size={size} />}
      </button>
      {open &&
        createPortal(
          <span
            ref={panel}
            id={id}
            role="tooltip"
            onPointerEnter={enter}
            onPointerLeave={exit}
            className="hover-tip fixed z-[100] block rounded-xl p-3 text-left text-[12px] font-normal normal-case leading-snug tracking-normal text-ink-2"
            style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, width: pos?.width ?? width, visibility: pos ? 'visible' : 'hidden' }}
          >
            {children}
          </span>,
          document.body,
        )}
    </span>
  );
}
