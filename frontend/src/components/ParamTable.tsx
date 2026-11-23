import { useState } from 'react';
import { CITATIONS, type ParamSpec, type ParamStatus, type ParamValue } from '../domain/model';
import { Badge, NumberInput, cx } from './ui';

const STATUS_LOOK: Record<ParamStatus, { label: string; tone: 'ok' | 'warn' | 'accent' }> = {
  sourced: { label: 'Sourced', tone: 'ok' },
  assumption: { label: 'Assumption', tone: 'warn' },
  calibrated: { label: 'Calibrated', tone: 'accent' },
  'ai-suggested': { label: 'AI-suggested', tone: 'accent' },
};

export function StatusBadge({ status, className }: { status: ParamStatus; className?: string }) {
  const s = STATUS_LOOK[status];
  return <Badge tone={s.tone} className={className}>{s.label}</Badge>;
}

/** Citation as a short label with the full reference and its strength on hover. */
export function Cite({ cite }: { cite: ParamValue['cite'] }) {
  if (!cite) return <span className="text-faint">—</span>;
  const c = CITATIONS[cite];
  return (
    <span className="cursor-help underline decoration-dotted underline-offset-2" title={`${c.full}\nStrength: ${c.strength}`}>
      {c.short}
    </span>
  );
}

/**
 * Editor for one parameter: value, status, source and calibration note. Changing a sourced value makes it an
 * assumption (it no longer matches its source); marking a value calibrated asks for a note saying where the data came from.
 */
export function ParamRow({ spec, value, onChange, derived }: { spec: ParamSpec; value: ParamValue; onChange: (v: ParamValue) => void; derived?: string }) {
  const [open, setOpen] = useState(false);
  const setValue = (v: number) => onChange({ ...value, value: spec.integer ? Math.round(v) : v, status: value.status === 'sourced' ? 'assumption' : value.status });
  return (
    <div className="border-t border-line py-2 first:border-0">
      <div className="grid grid-cols-12 items-center gap-2 text-[12px]">
        <div className="col-span-4 min-w-0" title={spec.help}>
          <div className="truncate font-medium text-ink-2">{spec.label}</div>
          {derived && <div className="truncate text-[10.5px] text-faint">{derived}</div>}
        </div>
        <NumberInput className="col-span-2" value={value.value} min={spec.min} max={spec.max} step={spec.step} decimals={spec.integer ? 0 : spec.step < 0.05 ? 2 : spec.step < 1 ? 2 : 0} suffix={spec.unit && spec.unit.length <= 3 ? spec.unit : undefined} onChange={setValue} />
        <div className="col-span-2">
          <select
            aria-label={`${spec.label} status`}
            className={cx('h-7 w-full rounded-md border border-line-strong bg-panel px-1 text-[11px]')}
            value={value.status}
            onChange={(e) => {
              const status = e.target.value as ParamStatus;
              onChange({ ...value, status });
              if (status === 'calibrated') setOpen(true);
            }}
          >
            <option value="assumption">Assumption</option>
            <option value="sourced">Sourced</option>
            <option value="calibrated">Calibrated</option>
          </select>
        </div>
        <div className="col-span-3 min-w-0 truncate text-[11px] text-mute"><Cite cite={value.cite} /></div>
        <button className="col-span-1 text-right text-[11px] text-accent hover:underline" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? 'Hide' : 'Note'}
        </button>
      </div>
      {open && (
        <div className="mt-1.5 space-y-1">
          <p className="text-[11px] text-faint">{spec.help}</p>
          <textarea
            className="soft-inset w-full rounded-lg px-2 py-1.5 text-[11.5px] leading-relaxed"
            rows={2}
            aria-label={`${spec.label} calibration note`}
            placeholder={value.status === 'calibrated' ? 'Where does the calibrated value come from? (data, sample size, date)' : 'Calibration note'}
            value={value.note}
            onChange={(e) => onChange({ ...value, note: e.target.value })}
          />
        </div>
      )}
    </div>
  );
}

/** Header row for a list of ParamRows. */
export function ParamHeader() {
  return (
    <div className="grid grid-cols-12 gap-2 pb-1 text-[10.5px] font-semibold uppercase tracking-wide text-faint">
      <div className="col-span-4">Parameter</div>
      <div className="col-span-2">Value</div>
      <div className="col-span-2">Status</div>
      <div className="col-span-3">Source</div>
      <div className="col-span-1" />
    </div>
  );
}
