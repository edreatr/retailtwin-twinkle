import { ExternalLink } from 'lucide-react';
import { REFS, type Ref, type RefKey } from '../domain/sources';

/**
 * The sources under an info tip's rationale: one line each, linked where there is a link, the full reference on hover.
 * With none, it says the rationale is a reasoned assumption, so a tip never looks sourced when it is not.
 */
export function SourceList({ refs, keys = [], note, className }: { refs?: Ref[]; keys?: RefKey[]; note?: string; className?: string }) {
  const all: Ref[] = [...keys.map((k) => REFS[k]), ...(refs ?? [])];
  return (
    <span className={`mt-2 block border-t border-line pt-1.5 text-[11px] leading-snug ${className ?? ''}`}>
      <span className="block font-semibold uppercase tracking-wider text-faint">Sources</span>
      {all.length ? (
        all.map((r) => (
          <span key={r.short} className="mt-0.5 block" title={r.full}>
            {r.url ? (
              <a href={r.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent-ink hover:underline">
                {r.short} <ExternalLink size={9} aria-hidden />
              </a>
            ) : (
              <span className="text-mute">{r.short}</span>
            )}
          </span>
        ))
      ) : (
        <span className="mt-0.5 block text-mute">No published source: a reasoned assumption.</span>
      )}
      {note && <span className="mt-1 block text-faint">{note}</span>}
    </span>
  );
}
