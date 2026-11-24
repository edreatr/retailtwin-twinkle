import { TRUST, type Trust } from './insight';

/** Small label saying where a number comes from: the layout, or the demand weights the user entered. */
export function TrustBadge({ kind }: { kind: Trust }) {
  const t = TRUST[kind];
  return (
    <span
      title={t.help}
      className={
        kind === 'layout'
          ? 'inline-flex items-center rounded-full bg-ok-soft px-2 py-0.5 text-[10.5px] font-medium text-ok'
          : 'inline-flex items-center rounded-full bg-sunken px-2 py-0.5 text-[10.5px] font-medium text-ink-2'
      }
    >
      {t.label}
    </span>
  );
}
