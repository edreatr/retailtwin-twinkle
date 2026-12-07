import { RotateCcw, Users } from 'lucide-react';
import { useState } from 'react';
import { dayKindOf } from '../domain/demand';
import { MISSIONS, MISSION_ORDER } from '../domain/missions';
import { builtInGroups, MAX_PARTY, STORE_KINDS, occasionGroupWhy, scenarioGroups, storeGroupShare, storeKindOf, type GroupSettings, type StoreKind } from '../domain/parties';
import type { MissionType, Scenario } from '../domain/types';
import { useProject } from '../store/projectStore';
import { InfoTip } from './InfoTip';
import { Badge, Button, NumberInput, Segmented } from './ui';
import { SourceChip } from './SourceChip';
import { SourceList } from './SourceList';

const pct = (v: number) => `${Math.round(v * 100)}%`;

/**
 * Who shoppers come with: the share of each mission's people who come with someone, and how big those groups are.
 * Built-in occasions use stored values for the kind of store (more groups at weekends); Custom uses the AI's estimate.
 * Everything is editable. The people per hour and the mix above do not change: groups only bundle those people.
 */
export function WhoWith({ sc }: { sc: Scenario }) {
  const ctx = useProject((s) => s.project.context);
  const store = useProject.getState();
  const [open, setOpen] = useState(false);
  const kind = storeKindOf(ctx);
  const base = scenarioGroups(sc, ctx);
  const weekend = !sc.groups && dayKindOf(sc) === 'weekend';
  const shown = weekend ? builtInGroups(sc, ctx, 'weekend') : base;
  const share = storeGroupShare(shown, sc.missionMix);
  // Groups from the client form are the client's data (its chip names the form), not an edit.
  const source = sc.groups?.source === 'ai-suggested' ? 'AI estimate' : sc.groups?.source === 'uploaded' ? 'Your data' : sc.groups ? 'Edited' : 'Built-in';

  const edit = (m: MissionType, patch: Partial<GroupSettings[MissionType]>) => {
    const byMission = { ...base, [m]: { ...base[m], ...patch } };
    store.patchScenario(sc.id, { groups: { byMission, source: 'manual' } });
  };

  return (
    <div className="mt-4 border-t border-line pt-3">
      <div className="mb-1.5 flex items-center gap-1.5 text-[13px] font-semibold text-ink">
        <Users size={14} className="text-accent-ink" /> Who they come with
        <InfoTip label="Where the group numbers come from" width={340}>
          <span className="block text-[12px] leading-snug text-ink-2">
            <span className="mb-1.5 block">In a shopping street, 55% of people walked with others on a working-day afternoon and 70% on a Saturday; groups of 2–4 were the most common and 5 or more rare (Moussaïd et al. 2010).</span>
            <span className="mb-1.5 block">In an Osaka mall, groups averaged about 2.5 people, and pairs were about five times as common as threes (Zanlungo, Brščić &amp; Kanda 2015).</span>
            <span className="mb-1.5 block">Group sizes falling off from pairs follows James (1953).</span>
            <span className="mb-1.5 block">Why each kind differs: social shoppers come to be with others, and launches and festive gift buying draw friends and family (Arnold &amp; Reynolds 2003); errand stores mostly serve fill-in and immediate-need trips (Bell, Corsten &amp; Knox 2011), errands rather than the leisure outings that shopping with others belongs to (Arnold &amp; Reynolds 2003). How far each differs is our judgement, and the whole store is capped at the study's 55% on weekdays and 70% at weekends.</span>
            <span className="block text-mute">Counting groups at your door is the best way to check them.</span>
          </span>
          <SourceList keys={['moussaid2010', 'zanlungo2015', 'james1953', 'arnold2003', 'bell2011']} />
        </InfoTip>
        <span className="ml-auto flex items-center gap-1.5"><SourceChip from={sc.from?.groups} /><Badge tone={sc.groups?.source === 'ai-suggested' ? 'accent' : 'neutral'}>{source}</Badge></span>
      </div>
      <p className="text-[12px] leading-snug text-ink-2">
        About <b className="tnum">{pct(share)}</b> of people come with someone{weekend ? ' (weekend)' : ''}. The number of people and the mix above stay the same; a group walks, stops and leaves together.
      </p>
      {!sc.groups && <p className="mt-1 text-[11.5px] text-mute">{STORE_KINDS.find((k) => k.id === kind)!.label} store. {occasionGroupWhy(sc.preset)}</p>}
      {sc.groups?.rationale && <p className="mt-1 text-[11.5px] text-mute">{sc.groups.rationale}</p>}

      <button className="mt-1.5 text-[11.5px] font-medium text-accent-ink underline" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'Hide details' : 'Details and edit'}</button>
      {open && (
        <div className="mt-2 space-y-2.5">
          {!sc.groups && (
            <div className="flex flex-wrap items-center gap-2 text-[12px]">
              <span className="text-mute">Kind of store</span>
              <Segmented
                size="sm"
                value={kind}
                onChange={(v) => store.patchContext({ storeKind: v as StoreKind })}
                options={STORE_KINDS.map((k) => ({ value: k.id, label: k.label, title: `e.g. ${k.examples}` }))}
              />
            </div>
          )}
          <table className="w-full text-[12px]">
            <thead>
              <tr className="text-left text-[10.5px] uppercase tracking-wide text-faint">
                <th className="py-1 font-medium">Reason for coming</th>
                <th className="font-medium">With someone</th>
                <th className="font-medium">Group size</th>
              </tr>
            </thead>
            <tbody>
              {MISSION_ORDER.map((m) => (
                <tr key={m} className="border-t border-line">
                  <td className="py-1.5 pr-2"><span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-full" style={{ background: MISSIONS[m].color }} />{MISSIONS[m].label}</td>
                  <td className="pr-2">
                    <span className="flex items-center gap-1">
                      <NumberInput className="w-16" value={Math.round(shown[m].inGroups * 100)} min={0} max={95} step={5} decimals={0} onChange={(v) => edit(m, { inGroups: Math.min(95, Math.max(0, v)) / 100 })} aria-label={`${MISSIONS[m].label}: share who come with someone`} />
                      <span className="text-mute">%</span>
                    </span>
                  </td>
                  <td>
                    <span className="flex items-center gap-1">
                      <NumberInput className="w-16" value={Math.round(shown[m].avgSize * 10) / 10} min={2} max={MAX_PARTY} step={0.1} decimals={1} onChange={(v) => edit(m, { avgSize: Math.min(MAX_PARTY, Math.max(2, v)) })} aria-label={`${MISSIONS[m].label}: average group size`} />
                      <span className="text-mute">avg</span>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-[11px] text-mute">Group sizes go from 2 to {MAX_PARTY}, pairs most often. Built-in values have more groups at weekends.</p>
          {sc.groups && (
            <Button size="sm" variant="ghost" onClick={() => store.patchScenario(sc.id, { groups: null })}><RotateCcw size={12} /> Use the built-in values</Button>
          )}
        </div>
      )}
    </div>
  );
}
