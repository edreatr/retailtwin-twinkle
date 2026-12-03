import { cx } from '../components/ui';
import { DOOR_TYPES, type DoorKind } from '../domain/doorTypes';

/** The door type to place, or of the selected doors: entrance & exit, exit only, inside door. `value` null = mixed. */
export function DoorTypePicker({ value, onChange, dark, stacked }: { value: DoorKind | null; onChange: (k: DoorKind) => void; dark?: boolean; stacked?: boolean }) {
  return (
    <div role="radiogroup" aria-label="Door type" className={cx('grid gap-1 rounded-lg p-0.5', stacked ? 'grid-cols-1' : 'grid-cols-2', dark ? 'bg-white/10' : 'bg-sunken')}>
      {DOOR_TYPES.map((d) => {
        const on = value === d.kind;
        return (
          <button
            key={d.kind}
            role="radio"
            aria-checked={on}
            title={d.hint}
            onClick={() => onChange(d.kind)}
            className={cx(
              'flex h-7 items-center gap-1.5 whitespace-nowrap rounded-md text-[11.5px] font-medium transition-colors',
              stacked ? 'justify-start px-2.5' : 'justify-center px-1.5',
              dark ? (on ? 'bg-white text-ink' : 'text-white/80 hover:bg-white/15') : (on ? 'bg-panel text-ink shadow-sm ring-1 ring-line' : 'text-ink-2 hover:text-ink'),
            )}
          >
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: d.colour }} aria-hidden />{d.label}
          </button>
        );
      })}
    </div>
  );
}
