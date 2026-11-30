/**
 * "What type of store are you designing for?": a required question across the top of the Design page. Choosing a type
 * fills in its usual categories; Other / Custom asks the designer to describe the store in their own words. The answer
 * is what the AI is told the store is (storeTypeLabel), so it must be specific.
 */
import { useEffect, useState } from 'react';
import { RETAIL_TYPES } from '../domain/categories';
import { storeTypeAnswered } from '../domain/progress';
import type { RetailType } from '../domain/types';
import { useProject } from '../store/projectStore';
import { InfoTip } from './InfoTip';
import { Badge, Input, Select } from './ui';

export function StoreTypeQuestion() {
  const ctx = useProject((s) => s.project.context);
  const answered = storeTypeAnswered(ctx);
  const chosen = ctx.retailTypeChosen ?? (ctx.retailType !== 'custom' || ctx.categories.length > 0);
  const t = RETAIL_TYPES.find((r) => r.id === ctx.retailType);
  // The description is kept locally while typing and saved as it changes (it is a label: no layout change).
  const [desc, setDesc] = useState(ctx.customStoreType ?? '');
  useEffect(() => setDesc(ctx.customStoreType ?? ''), [ctx.customStoreType]);

  const choose = (next: RetailType) => {
    const store = useProject.getState();
    if (next === ctx.retailType) return void (chosen || store.patchContext({ retailTypeChosen: true })); // e.g. Other / Custom on a blank store
    store.setRetailType(next);
  };

  const help = !chosen
    ? 'Pick the closest type, or Other / Custom to describe your own. The AI suggestions use this to understand the store.'
    : ctx.retailType === 'custom'
      ? desc.trim() ? 'The AI suggestions treat the store as this. Name and describe your zones.' : 'Required: type what kind of store it is, so the AI suggestions understand it.'
      : `${t?.description ?? ''} Its usual categories are offered when you zone; you can add your own.`;

  // One line, always: label, select, badge, (description when Custom) and the help as an (i) tooltip.
  return (
    <div className={`soft-panel-low mt-1 flex h-9 items-center gap-x-3 rounded-xl border px-3.5 text-[12.5px] ${answered ? 'border-line' : 'border-warn/50'}`}>
      <span className="flex shrink-0 items-center gap-1.5 font-semibold text-ink">
        Store type {answered ? <Badge tone="ok">Answered</Badge> : <Badge tone="warn">Required</Badge>}
      </span>
      <Select className="w-52! shrink-0" value={chosen ? ctx.retailType : ''} aria-label="What type of store are you designing for?" aria-required="true" onChange={(e) => e.target.value && choose(e.target.value as RetailType)}>
        {!chosen && <option value="" disabled>Choose a store type…</option>}
        {RETAIL_TYPES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
      </Select>
      {chosen && ctx.retailType === 'custom' && (
        <Input
          className="min-w-0 max-w-md flex-1"
          value={desc}
          aria-label="Describe your store type"
          maxLength={100}
          aria-required="true"
          placeholder="Describe it, e.g. “Running shoe specialist” or “Bubble tea kiosk”"
          onChange={(e) => {
            setDesc(e.target.value);
            useProject.getState().patchContext({ customStoreType: e.target.value });
          }}
        />
      )}
      <InfoTip label={help} width={320}><span className="block text-ink-2">{help}</span></InfoTip>
    </div>
  );
}
