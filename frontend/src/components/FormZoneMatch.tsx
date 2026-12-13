import { matchFormZone, type ApplyResult } from '../api/clientFormActions';
import { claimedZones, matchableZones, unmatchedText, type FormUnmatched } from '../domain/clientForm';
import { useProject } from '../store/projectStore';
import { Select } from './ui';

const LEAVE = '__leave';

/**
 * A client-form zone row that matched no zone on the plan, with a picker to match it to one. A zone another row
 * already filled is replaced only once the user confirms. Used on Store details and the Persona page.
 */
export function FormZoneMatch({ u, review, setReview, className = 'mt-1.5 flex flex-wrap items-center gap-2' }: { u: FormUnmatched; review: ApplyResult; setReview: (r: ApplyResult) => void; className?: string }) {
  const project = useProject((s) => s.project);
  const free = matchableZones(project, u.row, review.matched);
  const claimed = claimedZones(project, u.row, review.matched);
  return (
    <label className={className}>
      <span>{unmatchedText(u)}</span>
      <span className="w-56"><Select aria-label={`Match ${u.name} to a zone`} value="" onChange={(e) => {
        // Leaving it unmatched is an answer too: the row is dealt with and is not asked about again.
        if (e.target.value === LEAVE) { setReview({ ...review, unmatched: review.unmatched.filter((x) => x !== u) }); return; }
        const z = project.floorPlan.zones.find((x) => x.id === e.target.value);
        if (!z) return;
        // A zone another row filled is replaced only once the user confirms; never silently.
        const taken = claimed.find((c) => c.zone.id === z.id);
        if (taken && !window.confirm(`Zone '${z.name}' already has the form's row ${taken.row} “${taken.rowName}”. Replace its values with “${u.name}”?`)) return;
        matchFormZone(u.row, z.id, !!taken);
        const back = taken && review.matched.find((m) => m.row === taken.row);
        setReview({
          ...review,
          matched: [...review.matched.filter((m) => !taken || m.row !== taken.row), { row: u.row, formName: u.name, zoneName: z.name, close: false }],
          // The replaced row is now unmatched, so it can be matched elsewhere.
          unmatched: [...review.unmatched.filter((x) => x !== u), ...(back ? [{ kind: 'zone' as const, row: back.row, name: back.formName, note: 'replaced by another row' }] : [])],
        });
      }}>
        <option value="">Match to a zone…</option>
        <option value={LEAVE}>Leave unmatched</option>
        {free.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}
        {claimed.length > 0 && (
          <optgroup label="Already filled from the form — replaces its values">
            {claimed.map((c) => <option key={c.zone.id} value={c.zone.id}>{c.zone.name} (row {c.row} “{c.rowName}”)</option>)}
          </optgroup>
        )}
      </Select></span>
    </label>
  );
}
