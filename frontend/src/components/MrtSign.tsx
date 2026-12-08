import { LINE_COLORS, lineOf } from '../domain/mrt';
import { cx } from './ui';

/** A station code in its line's colour, as on MRT signage: NS22 on red, CC16 on orange. */
export function LineBadge({ code, size = 'md' }: { code: string; size?: 'sm' | 'md' }) {
  const line = LINE_COLORS[lineOf(code)];
  return (
    <span
      className={cx('mrt-code', size === 'sm' && 'mrt-code-sm')}
      style={{ background: line?.bg ?? '#6b6a66', color: line?.fg ?? '#fff' }}
      title={line?.name}
    >
      {code.replace(/^([A-Z]+)(\d+)$/, '$1 $2')}
    </span>
  );
}

/** The MRT mark: a yellow-outlined roundel with the letters, as on the left of a station sign. */
export function MrtMark({ size = 'md' }: { size?: 'sm' | 'md' }) {
  return <span className={cx('mrt-mark', size === 'sm' && 'mrt-mark-sm')} aria-hidden="true">MRT</span>;
}

/** A station sign: dark band, MRT mark, the station name and its codes in line colours. */
export function MrtSign({ name, codes, note, className }: { name: string; codes: string[]; note?: string; className?: string }) {
  return (
    <span className={cx('mrt-sign', className)}>
      <MrtMark />
      <span className="mrt-sign-name">
        <span className="mrt-sign-title">{name}</span>
        {note && <span className="mrt-sign-note">{note}</span>}
      </span>
      <span className="mrt-sign-codes">{codes.map((c) => <LineBadge key={c} code={c} />)}</span>
    </span>
  );
}
