import { forwardRef, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react';
import { InfoTip } from '../InfoTip';

export const cx = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(' ');

type BtnVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
type BtnSize = 'sm' | 'md';

export const Button = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; size?: BtnSize; active?: boolean }
>(function Button({ variant = 'secondary', size = 'md', active, className, ...p }, ref) {
  const base = 'soft-button inline-flex items-center justify-center gap-1.5 rounded-md font-medium select-none disabled:opacity-45 disabled:pointer-events-none whitespace-nowrap';
  const sizes = { sm: 'h-7 px-2.5 text-[12px]', md: 'h-8 px-3 text-[13px]' }[size];
  const v = {
    primary: 'border-transparent bg-accent text-white hover:bg-accent-ink',
    secondary: cx(active ? 'border-accent/30 bg-accent-soft text-accent-ink' : 'text-ink-2'),
    ghost: cx('soft-button-quiet hover:bg-sunken/70 text-ink-2', active && 'bg-accent-soft text-accent-ink'),
    danger: 'border-bad/25 bg-bad-soft text-bad hover:bg-bad-soft',
  }[variant];
  return <button ref={ref} className={cx(base, sizes, v, className)} {...p} />;
});

export function IconButton({ active, className, title, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean }) {
  return (
    <button
      title={title}
      aria-label={title}
      className={cx(
        'soft-button inline-flex h-8 w-8 items-center justify-center rounded-xl text-ink-2 disabled:opacity-40 disabled:pointer-events-none',
        active && 'bg-accent-soft text-accent-ink',
        className,
      )}
      {...p}
    />
  );
}

export function Card({ title, subtitle, actions, children, className, pad = true, fill = false, id, onInteract }: { title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; pad?: boolean; /** Stretch to the parent's height, the body taking the room left under the header. */ fill?: boolean; id?: string; /** Called on any click or keyboard focus inside the card. */ onInteract?: () => void }) {
  return (
    <section id={id} className={cx('soft-panel rounded-[18px]', fill && 'flex h-full flex-col', className)} onPointerDownCapture={onInteract} onFocusCapture={onInteract}>
      {(title || actions) && (
        <header className="flex items-start justify-between gap-3 border-b border-line/60 px-4 py-3">
          <div>
            <h3 className="text-[13px] font-semibold text-ink">{title}</h3>
            {subtitle && <p className="mt-0.5 text-[12px] text-mute">{subtitle}</p>}
          </div>
          {actions}
        </header>
      )}
      <div className={cx(pad && 'p-4', fill && 'flex min-h-0 flex-1 flex-col')}>{children}</div>
    </section>
  );
}

type Tone = 'neutral' | 'ok' | 'warn' | 'bad' | 'accent';
export function Badge({ tone = 'neutral', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  const t = {
    neutral: 'bg-sunken text-ink-2',
    ok: 'bg-ok-soft text-ok',
    warn: 'bg-warn-soft text-warn',
    bad: 'bg-bad-soft text-bad',
    accent: 'bg-accent-soft text-accent-ink',
  }[tone];
  return <span className={cx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium', t, className)}>{children}</span>;
}

/** Banner used to flag demo data, assumptions and limitations. */
export function Notice({ tone = 'neutral', title, children, icon }: { tone?: Tone; title?: string; children?: ReactNode; icon?: ReactNode }) {
  const t = {
    neutral: 'border-line bg-sunken/60 text-ink-2',
    ok: 'border-ok/25 bg-ok-soft text-ink-2',
    warn: 'border-warn/30 bg-warn-soft text-ink-2',
    bad: 'border-bad/30 bg-bad-soft text-ink-2',
    accent: 'border-accent/20 bg-accent-soft text-ink-2',
  }[tone];
  return (
    <div className={cx('soft-panel-low flex gap-2.5 px-3 py-2.5 text-[12px]', t)}>
      {icon && <div className="mt-0.5 shrink-0">{icon}</div>}
      <div>
        {title && <div className="font-semibold text-ink">{title}</div>}
        {children && <div className="leading-relaxed">{children}</div>}
      </div>
    </div>
  );
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...p }, ref) {
  return <input ref={ref} className={cx('soft-control h-8 w-full px-2.5 text-[13px] placeholder:text-faint', className)} {...p} />;
});

export function Select({ className, children, ...p }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cx('soft-control h-8 w-full px-2 text-[13px]', className)} {...p}>
      {children}
    </select>
  );
}

export function Field({ label, hint, children, className }: { label: ReactNode; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cx('block', className)}>
      <span className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-mute">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[11px] text-faint">{hint}</span>}
    </label>
  );
}

/** Parse a typed draft ("," or "." decimal), clamp and round. null = empty/invalid, so the caller keeps the old value. */
export function parseNumberDraft(text: string, opts: { min?: number; max?: number; decimals?: number }): number | null {
  const t = text.trim().replace(',', '.');
  if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(t)) return null;
  let v = Number(t);
  if (opts.min !== undefined) v = Math.max(opts.min, v);
  if (opts.max !== undefined) v = Math.min(opts.max, v);
  return opts.decimals === undefined ? v : Number(v.toFixed(opts.decimals));
}

/** Numeric input with a free text draft while focused; commits once on blur/Enter, Escape reverts. */
export function NumberInput({ value, onChange, min, max, step = 0.1, suffix, className, disabled, decimals = 2 }: { value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; suffix?: string; className?: string; disabled?: boolean; decimals?: number }) {
  const [draft, setDraft] = useState<string | null>(null);
  const cancel = useRef(false);
  const commit = () => {
    const v = draft === null || cancel.current ? null : parseNumberDraft(draft, { min, max, decimals });
    cancel.current = false;
    setDraft(null);
    if (v !== null && v !== value) onChange(v);
  };
  return (
    <div className={cx('relative', className)}>
      <input
        type="text"
        inputMode="decimal"
        disabled={disabled}
        value={draft ?? (Number.isFinite(value) ? String(Number(value.toFixed(decimals))) : '')}
        min={min}
        max={max}
        step={step}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Escape') cancel.current = true;
          if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
        }}
        className={cx('soft-control tnum h-8 w-full px-2.5 text-[13px] disabled:opacity-55', suffix && 'pr-8')}
      />
      {suffix && <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] text-faint">{suffix}</span>}
    </div>
  );
}

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="inline-flex items-center gap-2 text-[12px] text-ink-2 disabled:opacity-50"
    >
      <span className={cx('soft-inset relative h-4 w-7 rounded-full transition-colors', checked ? 'bg-accent' : 'bg-sunken')}>
        <span className={cx('absolute top-0.5 h-3 w-3 rounded-full bg-panel shadow-panel transition-all', checked ? 'left-3.5' : 'left-0.5')} />
      </span>
      {label}
    </button>
  );
}

/** Switch with one liquid-glass thumb (R7) that slides to the pressed option; `block` stretches it to full width with equal options. */
export function Segmented<T extends string>({ value, onChange, options, size = 'md', block }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode; title?: string; disabled?: boolean }[]; size?: 'sm' | 'md'; block?: boolean }) {
  const track = useRef<HTMLDivElement>(null);
  const [thumb, setThumb] = useState<{ left: number; width: number } | null>(null);
  const [moving, setMoving] = useState(false);
  useLayoutEffect(() => {
    const el = track.current;
    if (!el) return;
    const place = () => {
      const b = el.querySelector<HTMLElement>(':scope > button[aria-pressed="true"]');
      setThumb((t) => (b ? (t?.left === b.offsetLeft && t.width === b.offsetWidth ? t : { left: b.offsetLeft, width: b.offsetWidth }) : null));
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    return () => ro.disconnect();
  }, [value, options.length]);
  const first = useRef(true);
  useLayoutEffect(() => {
    if (first.current) return void (first.current = false);
    setMoving(true);
    const t = setTimeout(() => setMoving(false), 320);
    return () => clearTimeout(t);
  }, [value]);
  return (
    <div ref={track} className={cx('soft-segmented glass-track relative p-0.5', block ? 'flex w-full' : 'inline-flex')}>
      {thumb && <span aria-hidden className="glass-thumb absolute top-0.5 bottom-0.5" data-moving={moving || undefined} style={{ left: thumb.left, width: thumb.width }} />}
      {options.map((o) => (
        <button
          key={o.value}
          title={o.title}
          aria-pressed={value === o.value}
          disabled={o.disabled}
          onClick={() => onChange(o.value)}
          className={cx(
            'relative whitespace-nowrap font-medium transition-colors',
            block && 'flex-1',
            size === 'sm' ? 'h-6 px-2 text-[12px]' : 'h-7 px-3 text-[12px]',
            value === o.value ? 'soft-segmented-active' : 'rounded-[10px] text-mute hover:text-ink',
            o.disabled && 'cursor-default',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function PageHeader({ eyebrow, title, description, actions }: { eyebrow?: string; title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    // One header for every page (Persona, Simulation, Analysis, New layout): the same title size, one short line under it.
    <div className="mb-[18px] mt-1.5 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        {eyebrow && <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-accent">{eyebrow}</div>}
        <h1 className="page-title text-[26px] font-[640] leading-[1.15] tracking-[-0.02em]">{title}</h1>
        {description && <p className="page-lede mt-1.5 max-w-[560px] text-[13px] leading-normal">{description}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Stat({ label, value, unit, hint, info }: { label: string; value: ReactNode; unit?: string; hint?: string; info?: ReactNode }) {
  return (
    <div className="soft-panel-low px-4 py-3">
      <div className="flex items-center gap-1 text-[11px] font-medium uppercase tracking-wide text-mute">
        {label}
        {info && <span className="normal-case tracking-normal"><InfoTip label={`About ${label.toLowerCase()}`} size={12}>{info}</InfoTip></span>}
      </div>
      <div className="mt-1 flex items-baseline gap-1">
        <span className="tnum text-[22px] font-semibold text-ink">{value}</span>
        {unit && <span className="text-[12px] text-mute">{unit}</span>}
      </div>
      {hint && <div className="mt-0.5 text-[11px] text-faint">{hint}</div>}
    </div>
  );
}

export function EmptyState({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="soft-inset flex flex-col items-center justify-center px-6 py-10 text-center">
      {icon && <div className="mb-3 text-faint">{icon}</div>}
      <div className="text-[14px] font-semibold text-ink">{title}</div>
      {children && <div className="mt-1 max-w-md text-[12px] text-mute">{children}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Swatch({ color, size = 10 }: { color: string; size?: number }) {
  return <span className="inline-block shrink-0 rounded-[3px]" style={{ background: color, width: size, height: size }} />;
}

export function PageBody({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return (
    <div className="h-full overflow-y-auto">
      <div className={cx('mx-auto px-4 py-4 sm:px-5 sm:py-5', wide ? 'max-w-[1360px]' : 'max-w-[1120px]')}>{children}</div>
    </div>
  );
}
