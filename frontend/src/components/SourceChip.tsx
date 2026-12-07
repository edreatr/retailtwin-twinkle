import type { FilledFrom } from '../domain/types';
import { Badge } from './ui';

const LABEL: Record<FilledFrom['kind'], string> = { 'client-form': 'From client form', 'zoning-plan': 'From zoning plan', user: 'Your numbers' };

/**
 * Where a pre-filled value came from; the tooltip names the file, page and field. Nothing when the value was not
 * pre-filled. `showRaw`: also show what the client wrote next to the chip (e.g. "worked out from 1,800 a day").
 */
export function SourceChip({ from, showRaw }: { from?: FilledFrom; showRaw?: boolean }) {
  if (!from) return null;
  const tip = [from.file, from.page ? `p.${from.page}` : null, from.label].filter(Boolean).join(' · ');
  return (
    <span title={tip || undefined} className={showRaw ? 'min-w-0 max-w-full' : 'shrink-0'}>
      <Badge tone={from.kind === 'user' ? 'neutral' : 'accent'}>{LABEL[from.kind]}</Badge>
      {showRaw && from.kind !== 'user' && from.raw && <span className="ml-1 text-[11px] font-normal text-mute">{from.raw}</span>}
    </span>
  );
}
