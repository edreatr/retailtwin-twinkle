/**
 * "What type of store are you designing for?": required on the Design page. Choosing a type fills in its usual
 * categories; Other / Custom asks the designer to describe the store in their own words. The answer is what the AI is
 * told the store is (storeTypeLabel), so it must be specific.
 *
 * The fields sit in the first step of the Design page's guided panel (editor/DesignFlow.tsx).
 */
import { useEffect, useState } from 'react';
import { RETAIL_TYPES } from '../domain/categories';
import type { RetailType } from '../domain/types';
import { useProject } from '../store/projectStore';
import { cx, Input, Select } from './ui';

export const STORE_TYPE_QUESTION = 'What type of store are you designing for?';

/** Whether a type has been picked yet (a blank store starts with none). */
export function useStoreTypeChosen() {
  const ctx = useProject((s) => s.project.context);
  return ctx.retailTypeChosen ?? (ctx.retailType !== 'custom' || ctx.categories.length > 0);
}

/** The select, plus the description field for Other / Custom. */
export function StoreTypeFields({ selectId, className, autoFocusDescription, stacked }: { selectId?: string; className?: string; autoFocusDescription?: boolean; /** Full-width select with the description below it. */ stacked?: boolean }) {
  const ctx = useProject((s) => s.project.context);
  const chosen = useStoreTypeChosen();
  // The description is kept locally while typing and saved as it changes (it is a label: no layout change).
  const [desc, setDesc] = useState(ctx.customStoreType ?? '');
  useEffect(() => setDesc(ctx.customStoreType ?? ''), [ctx.customStoreType]);

  const choose = (next: RetailType) => {
    const store = useProject.getState();
    if (next === ctx.retailType) return void (chosen || store.patchContext({ retailTypeChosen: true })); // e.g. Other / Custom on a blank store
    store.setRetailType(next);
  };

  return (
    <div className={cx(stacked ? 'flex flex-col gap-2' : 'flex flex-wrap items-center gap-2', className)}>
      <Select
        id={selectId}
        className={cx(stacked ? 'h-9 w-full' : 'w-52', !chosen && 'text-ink-2')}
        value={chosen ? ctx.retailType : ''}
        aria-label={STORE_TYPE_QUESTION}
        aria-required="true"
        onChange={(e) => e.target.value && choose(e.target.value as RetailType)}
      >
        {!chosen && <option value="" disabled>Choose a store type…</option>}
        {RETAIL_TYPES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
      </Select>
      {chosen && ctx.retailType === 'custom' && (
        <Input
          className={stacked ? 'h-9 w-full' : 'w-60 min-w-[200px] flex-1'}
          value={desc}
          autoFocus={autoFocusDescription}
          aria-label="Describe your store type"
          maxLength={100}
          aria-required="true"
          placeholder="Describe it, e.g. “Running shoe specialist”"
          onChange={(e) => {
            setDesc(e.target.value);
            useProject.getState().patchContext({ customStoreType: e.target.value });
          }}
        />
      )}
    </div>
  );
}

/** One line on what the answer is for, or what is still missing. */
export function StoreTypeHelp({ className }: { className?: string }) {
  const ctx = useProject((s) => s.project.context);
  const chosen = useStoreTypeChosen();
  const t = RETAIL_TYPES.find((r) => r.id === ctx.retailType);
  return (
    <p className={cx('text-[11.5px] leading-snug text-ink-2', className)}>
      {!chosen
        ? 'Pick the closest type, or Other / Custom to describe your own. The AI uses it to understand the store.'
        : ctx.retailType === 'custom'
          ? ctx.customStoreType?.trim() ? 'The AI treats the store as this when it estimates zone demand.' : 'Type what kind of store it is, so the AI understands it.'
          : `${t?.description ?? ''} Changing the type re-estimates zone demand.`}
    </p>
  );
}
