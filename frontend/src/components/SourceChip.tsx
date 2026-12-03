import type { FilledFrom } from '../domain/types';
import { Badge } from './ui';

const LABEL: Record<FilledFrom['kind'], string> = { 'client-form': 'From client form', 'zoning-plan': 'From zoning plan', user: 'Your numbers' };

/** Where a pre-filled value came from; the tooltip names the file, page and field. Nothing when the value was not pre-filled. */
export function SourceChip({ from }: { from?: FilledFrom }) {
  if (!from) return null;
  const tip = [from.file, from.page ? `p.${from.page}` : null, from.label].filter(Boolean).join(' · ');
  return <span title={tip || undefined} className="shrink-0"><Badge tone={from.kind === 'user' ? 'neutral' : 'accent'}>{LABEL[from.kind]}</Badge></span>;
}
