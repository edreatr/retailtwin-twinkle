import { Segmented, cx } from '../components/ui';
import { GONDOLA_FINISH, type GondolaFinish, type GondolaSize } from '../domain/gondola';

export type GondolaOptionsValue = { size: GondolaSize | 'custom'; finish: GondolaFinish };

/** Reports only the changed field, so a finish pick never resizes a custom gondola. Gondola size (S/M/L, Custom shown when W/D/H match none) and finish picker. Used in the left panel (Gondola tool) and the right panel (selected gondola). */
export function GondolaOptions({ value, onChange, custom }: { value: GondolaOptionsValue; onChange: (change: { size: GondolaSize } | { finish: GondolaFinish }) => void; custom?: boolean }) {
  const sizes: (GondolaSize | 'custom')[] = custom || value.size === 'custom' ? ['S', 'M', 'L', 'custom'] : ['S', 'M', 'L'];
  return (
    <div className="space-y-2">
      <Segmented
        block
        size="sm"
        value={value.size}
        onChange={(s) => s !== 'custom' && onChange({ size: s })}
        options={sizes.map((s) => ({ value: s, label: s === 'custom' ? 'Custom' : s, disabled: s === 'custom' }))}
      />
      <div className="grid grid-cols-3 gap-1">
        {(Object.keys(GONDOLA_FINISH) as GondolaFinish[]).map((f) => (
          <button
            key={f}
            aria-pressed={value.finish === f}
            onClick={() => onChange({ finish: f })}
            className={cx('flex flex-col items-center gap-1 rounded-[10px] px-1 py-1.5 text-[10.5px]', value.finish === f ? 'glass-thumb text-accent-ink' : 'text-ink-2 hover:bg-sunken/45')}
          >
            <span className={cx('h-4 w-4 rounded-full border', value.finish === f ? 'border-accent' : 'border-black/10')} style={{ background: GONDOLA_FINISH[f].body }} />
            {GONDOLA_FINISH[f].label}
          </button>
        ))}
      </div>
    </div>
  );
}
