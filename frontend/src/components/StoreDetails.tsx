/**
 * "Tell us about the store" and zone demand, the first part of Set Up Simulation: describe the store and each zone, wait
 * for the AI's estimate (DemandLoading), then check each zone's pull (DemandReview). Once confirmed, the personas follow.
 */
import { useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { motion, useReducedMotion } from 'motion/react';
import { ArrowLeft, ArrowRight, ArrowUp, Check, FileText, Info, PenLine, Sparkles, Upload, X } from 'lucide-react';
import { applyClientForm, readClientForm, type ClientFormRead } from '../api/clientFormActions';
import { isPersonaNote, unmatchedText } from '../domain/clientForm';
import { designProgress } from '../domain/progress';
import type { FilledFrom, Zone } from '../domain/types';
import { isCheckoutZone } from '../domain/checkoutArea';
import { zoneUntold } from '../domain/zoneCategories';
import { patchZone } from '../editor/actions';
import { CashierCheckout } from '../editor/CashierCheckout';
import type { FlowStep } from '../editor/flowState';
import { runCategoryEstimate, useCategoryEstimate } from '../editor/useCategoryEstimate';
import { useProject } from '../store/projectStore';
import { LogoLoader, useActivity } from './Activity';
import { DemandLoading, DemandReview } from './DemandFlow';
import { reviewZoneColour } from './FloorPlanPreview';
import { PlanCard } from './PlanCard';
import { FormZoneMatch } from './FormZoneMatch';
import { cx } from './ui';

/** What reading the client brief filled in, and what is left to do, in one line. */
function formSummary(read: ClientFormRead, name: string, review: ReturnType<typeof applyClientForm>): string {
  const here = review.unmatched.filter((u) => u.kind !== 'mrt').length + review.warnings.filter((w) => !isPersonaNote(w)).length;
  return `${read.formId === 'plain-document-ai' ? `Read by the AI from ${name}. Check each value against the brief.` : `Filled in from ${name}.`}${here ? ` ${here} thing${here === 1 ? '' : 's'} to check below.` : ''}`;
}

export function StoreDetailsFlow({ onEdit, onBack, onDone }: {
  /** Open Design on a step (to add zones, a checkout, or fix an entrance). */
  onEdit: (step: FlowStep) => void;
  /** Back to Set Up Store, from the first screen. */
  onBack?: () => void;
  /** Demand confirmed: on to the personas. */
  onDone: (event: MouseEvent<HTMLElement>) => void;
}) {
  const reduceMotion = useReducedMotion();
  const enterStep = reduceMotion ? { duration: 0 } : { duration: 0.24, ease: [0.23, 1, 0.32, 1] as const };
  const project = useProject((s) => s.project);
  const ctx = project.context;
  const progress = designProgress(project);

  const [formBusy, setFormBusy] = useState(false);
  const [formMsg, setFormMsg] = useState<{ tone: 'ok' | 'warn'; text: string; read?: ClientFormRead; name?: string } | null>(null);
  useActivity(formBusy, 'Reading the client brief');
  const [formInput, setFormInput] = useState<HTMLInputElement | null>(null);
  const formRef = { current: formInput };
  const [hoverZone, setHoverZone] = useState<string | null>(null);
  const [showDemandHelp, setShowDemandHelp] = useState(false);
  const fillFromForm = async (file: File | undefined) => {
    if (!file) return;
    setFormBusy(true);
    setFormMsg(null);
    try {
      const read = await readClientForm(file);
      if (read.error) { setFormMsg({ tone: 'warn', text: read.error }); return; }
      const review = applyClientForm(read, file.name);
      useProject.getState().setFormNotice({ error: '', review, where: 'setup' });
      setFormMsg({ tone: 'ok', text: '', read, name: file.name });
    } catch (e) {
      setFormMsg({ tone: 'warn', text: (e as Error).message || 'The brief could not be read.' });
    } finally {
      setFormBusy(false);
    }
  };
  const formFile = ctx.clientForm?.file;
  const formReview = useProject((s) => s.formNotice.review);
  const formError = useProject((s) => s.formNotice.error);
  const setupLeft = formReview?.unmatched.filter((u) => u.kind === 'zone' || u.kind === 'entrance') ?? [];
  const setupNotes = formReview?.warnings.filter((w) => !isPersonaNote(w)) ?? [];
  const setReview = (review: NonNullable<typeof formReview>) => useProject.getState().setFormNotice({ review });
  const isForm = (f: FilledFrom | undefined) => f?.kind === 'client-form';
  const formTip = (f: FilledFrom) => [f.file, f.page ? `p.${f.page}` : null, f.label].filter(Boolean).join(' · ');
  const zonesFromForm = project.floorPlan.zones.filter((z) => isForm(z.from?.description) || isForm(z.from?.brands) || isForm(z.from?.staffOnly)).length;
  const zoneSource = (z: Zone) => {
    const f = z.from ?? {};
    const by = formFile ? [f.description, f.brands, f.staffOnly].find(isForm) : undefined;
    if (by) {
      const brands = isForm(f.brands) && z.brands?.length ? ` · brands: ${z.brands.join(', ')}` : '';
      return <p className="arch-zone-src is-form" title={formTip(by)}><Check size={11} strokeWidth={3} /> <span>{isForm(f.staffOnly) && !isForm(f.description) ? 'Staff only, from the client brief' : 'From the client brief, check it'}{brands}</span></p>;
    }
    if (z.staffOnly || z.description?.trim()) return null;
    // No details: the AI reads the zone by its name. Only a default name ("Zone 3") says nothing to read.
    if (zoneUntold(z)) return <p className="arch-zone-src is-todo"><Info size={11} /> <span>Give it a name or say what is sold here</span></p>;
    return null;
  };
  const detailsTodo = [!progress.zoneCount ? 'add zones' : progress.untoldZones.length > 0 && `name or describe ${progress.untoldZones.length} zone${progress.untoldZones.length === 1 ? '' : 's'}`].filter(Boolean);
  const [detailsView, setDetailsView] = useState<'describe' | 'estimating' | 'demand'>('describe');
  const [notesSent, setNotesSent] = useState(() => !!ctx.categoryNotes?.trim());
  const shopZones = project.floorPlan.zones.filter((z) => !z.staffOnly && !isCheckoutZone(z)); // checkout zones need no description
  // Demand already made for these exact descriptions: open it as it is, without asking the AI again.
  const est = useCategoryEstimate();
  const upToDate = !!est.estimate && !est.stale && !est.estimating;
  const describedCount = shopZones.filter((z) => !zoneUntold(z)).length; // named or described: the AI can read it
  // No store-type question: if none was chosen, the user's note (or the client brief) says what the store is.
  const generate = () => {
    if (!progress.storeType) {
      const note = ctx.categoryNotes?.trim().split(/(?<=[.!?])\s/)[0]?.slice(0, 100) || 'Retail store';
      useProject.getState().patchContext({ retailType: 'custom', retailTypeChosen: true, customStoreType: note });
    }
    setDetailsView('estimating');
    void runCategoryEstimate();
  };

  if (detailsView === 'estimating') {
    return <DemandLoading zoneCount={shopZones.length} fromForm={!!formFile} onDone={() => setDetailsView('demand')} onCancel={() => setDetailsView('describe')} />;
  }
  if (detailsView === 'demand') {
    return (
      <DemandReview
        onBack={() => setDetailsView('describe')}
        onContinue={onDone}
        blocked={!progress.checkout ? <>Add a checkout counter to the plan to continue: shoppers who buy walk to one before they leave. <button type="button" className="arch-link" onClick={() => onEdit('layout')}>Add a checkout</button> <CashierCheckout /></>
          : !progress.zones ? 'Name or describe every zone to continue.' : null}
      />
    );
  }
  return (
    <motion.div key="details" className="arch-step sd" initial={reduceMotion ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={enterStep}>
      <header className="sd-head">
        {onBack && <button type="button" className="sp-back" onClick={onBack}><ArrowLeft size={14} /> Back to floor plan</button>}
          <h1 className="arch-step-title">Tell us about the store</h1>
        <p className="arch-step-lede">We’ll use it to estimate each zone’s <b>demand</b>: how strongly it draws shoppers. <button type="button" className="uc-link" onClick={() => setShowDemandHelp(true)}>What is zone demand?</button></p>
        {showDemandHelp && createPortal(
          <div className="uc-modal" role="dialog" aria-modal="true" aria-label="What is zone demand" onClick={() => setShowDemandHelp(false)} onKeyDown={(event) => { if (event.key === 'Escape') setShowDemandHelp(false); }}>
            <motion.div className="uc-modal-card sd-help" onClick={(event) => event.stopPropagation()} initial={reduceMotion ? false : { opacity: 0, y: 10, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}>
              <div className="uc-modal-head">
                <div>
                  <strong>What is zone demand?</strong>
                  <p>How strongly a zone draws shoppers, shown as <b>Pull</b> from 1 to 10. The higher it is, the more shoppers plan to visit it.</p>
                </div>
                <button type="button" autoFocus aria-label="Close" onClick={() => setShowDemandHelp(false)}><X size={16} /></button>
              </div>
              <div className="sd-help-eg">
                {DEMAND_SCALE.map((r) => (
                  <div key={r.n} className="sd-help-row" data-level={r.level}><b>{r.n}</b><div><strong>{r.label} <em>e.g. {r.eg}</em></strong><span>{r.what}</span></div></div>
                ))}
              </div>
              <ul className="sd-help-list">
                <li><Sparkles size={13} /> We estimate it from your descriptions when you press Generate demand.</li>
                <li><PenLine size={13} /> You can check and change every number after, with a slider under each zone.</li>
                <li><Check size={13} strokeWidth={2.6} /> The simulation uses it to decide where shoppers go, so the clearer your descriptions, the more realistic the result.</li>
              </ul>
            </motion.div>
          </div>,
          document.body,
        )}
      </header>

      <div className="sd-main">
        <p className="sd-tip"><Sparkles size={14} /> <span><b>The more detail, the better.</b> Richer descriptions give more accurate demand, and a more realistic simulation.</span></p>

        {/* The client's form fills in most of this page. */}
        <section className="nz-alt sd-form" aria-labelledby="form-cta">
          <span className="nz-alt-icon" aria-hidden="true">{formBusy ? <LogoLoader size="sm" /> : <FileText size={17} />}</span>
          <div>
            <strong id="form-cta">Have the client brief?</strong>
            <p>Upload it and we’ll fill this page in, so demand is estimated more accurately. PDF or Word.</p>
            {formFile && !formMsg && <p className="arch-form-cta-done"><Check size={12} strokeWidth={3} /> Filled in from {formFile}</p>}
            {formError && !formMsg && <p className="arch-form-cta-done is-warn"><Info size={12} /> {formError}</p>}
                {formMsg && <p className={cx('arch-form-cta-done', formMsg.tone === 'warn' && 'is-warn')}>{formMsg.tone === 'ok' ? <Check size={12} strokeWidth={3} /> : <Info size={12} />} {formMsg.read && formReview ? formSummary(formMsg.read, formMsg.name ?? '', formReview) : formMsg.text}</p>}
          </div>
          <button type="button" disabled={formBusy} onClick={() => formRef.current?.click()}><Upload size={13} /> {formFile ? 'Upload again' : 'Upload client brief'}</button>
          <input ref={setFormInput} type="file" hidden accept=".pdf,.docx" aria-label="Choose the client brief" onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; void fillFromForm(file); }} />
        </section>

        {/* In the user's own words: the store type, then a chat-style note the AI reads with the zones. */}
        <section className="sd-card">
          <div className="sd-card-head">
            <span className="sd-ai" aria-hidden><Sparkles size={14} /></span>
            <h2>Describe it in your own words</h2>
            <span className="sd-sub">We use this for every zone</span>
          </div>
          <p className="sd-bubble">Why do people come to this store, and which zones do they head for? Rough notes are fine.</p>
          {notesSent && ctx.categoryNotes?.trim() && <p className="sd-bubble is-me">{ctx.categoryNotes.trim()}</p>}
          {notesSent && ctx.categoryNotes?.trim() && <p className="sd-bubble"><Check size={12} strokeWidth={3} /> Got it. We’ll use this when we work out each zone’s demand.</p>}
          {!notesSent && (
            <div className="sd-compose">
              <textarea
                id="setup-notes"
                rows={2}
                maxLength={1500}
                value={ctx.categoryNotes ?? ''}
                aria-label="Describe the store"
                placeholder="e.g. Beauty floor in a department store. Most people come for Make Up and Skincare. The café is secondary: people waiting for friends sit there."
                onChange={(event) => useProject.getState().patchContext({ categoryNotes: event.target.value })}
                onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && ctx.categoryNotes?.trim()) { event.preventDefault(); setNotesSent(true); } }}
              />
              <button type="button" aria-label="Send" disabled={!ctx.categoryNotes?.trim()} onClick={() => setNotesSent(true)}><ArrowUp size={16} /></button>
            </div>
          )}
          {notesSent && <button type="button" className="arch-link sd-editnote" onClick={() => setNotesSent(false)}><PenLine size={11} /> Edit note</button>}
          {formFile && isForm(ctx.from?.categoryNotes) && <p className="arch-zone-src is-form" title={formTip(ctx.from!.categoryNotes!)}><Check size={11} strokeWidth={3} /> <span>Summarised from the client brief, check it</span></p>}
        </section>

        {/* Everything the form said that needs a look here. Each goes once it is answered. */}
        {formReview && (setupLeft.length > 0 || setupNotes.length > 0) && (
          <section className="arch-form-left" aria-label="Check the client form">
            <p className="arch-form-left-title"><Info size={12} /> Check the client form</p>
            {setupLeft.filter((u) => u.kind === 'zone').map((u) => <FormZoneMatch key={`zone-${u.row}`} u={u} review={formReview} setReview={setReview} className="flex flex-wrap items-center gap-2" />)}
            {setupLeft.filter((u) => u.kind === 'entrance').map((u) => (
              <div key={`entrance-${u.row}`} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>{unmatchedText(u)}</span>
                <button type="button" className="arch-link" onClick={() => onEdit('layout')}>Fix in Design</button>
                <button type="button" className="arch-link" onClick={() => setReview({ ...formReview, unmatched: formReview.unmatched.filter((x) => x !== u) })}>Leave it</button>
              </div>
            ))}
            {setupNotes.length > 0 && (
              <div className="flex flex-wrap items-end gap-x-3 gap-y-1">
                <ul className="list-disc pl-4">{setupNotes.map((w) => <li key={w}>{w}</li>)}</ul>
                <button type="button" className="arch-link" onClick={() => setReview({ ...formReview, warnings: formReview.warnings.filter(isPersonaNote) })}>Got it</button>
              </div>
            )}
          </section>
        )}

        <section className="sd-card">
          <div className="sd-zones-head">
            <div>
              <h2>How much does each zone draw shoppers?</h2>
              <p>Is it why people come in, or somewhere they stop on the way?</p>
            </div>
            {shopZones.length > 0 && <span className="sd-meter" title={`${describedCount} of ${shopZones.length} ready to read`}><i style={{ width: `${(describedCount / shopZones.length) * 100}%` }} /></span>}
          </div>
          {formFile && project.floorPlan.zones.length > 0 && <p className="arch-field-hint">{zonesFromForm ? `${zonesFromForm} of ${project.floorPlan.zones.length} zones filled in from the client form. Check them${zonesFromForm < project.floorPlan.zones.length ? ', and fill in the rest' : ''}.` : 'The client form does not describe these zones, so fill them in here.'}</p>}
          {project.floorPlan.zones.length === 0 ? (
            <div className="arch-no-zones">
              <p><Info size={12} /> This plan has no zones yet. Add them first: upload a zone layout or draw them on the plan.</p>
              <button type="button" className="nz-go" onClick={() => onEdit('zones')}><PenLine size={13} /> Add zones</button>
            </div>
          ) : (
            <ul className="sd-zones">
              {project.floorPlan.zones.map((z, i) => z.staffOnly ? (
                <li key={z.id} className="sd-staff">
                  <span className="sd-n">{i + 1}</span><b>{z.name}</b><span>Staff only, not simulated</span>
                </li>
              ) : (
                <li key={z.id} data-hot={hoverZone === z.id ? '' : undefined} onMouseEnter={() => setHoverZone(z.id)} onMouseLeave={() => setHoverZone(null)} onFocus={() => setHoverZone(z.id)} onBlur={() => setHoverZone(null)}>
                  <span className="sd-n" style={{ background: reviewZoneColour(i) }}>{i + 1}</span>
                  <div className="min-w-0 flex-1">
                    <input className="sd-zone-name" value={z.name} aria-label="Zone name" onChange={(event) => patchZone(z.id, { name: event.target.value })} />
                    {isCheckoutZone(z) ? (
                      <p className="arch-zone-src"><Check size={11} strokeWidth={3} /> <span>Checkout area: shoppers pay here, so nothing to describe and no pull</span></p>
                    ) : <><textarea
                      className="sd-zone-desc"
                      rows={1}
                      ref={growBox}
                      onInput={(event) => growBox(event.currentTarget)}
                      maxLength={600}
                      value={z.description ?? ''}
                      aria-label={`Why shoppers go to ${z.name}`}
                      placeholder={ZONE_HINTS[i % ZONE_HINTS.length]}
                      onChange={(event) => patchZone(z.id, { description: event.target.value })}
                    />
                    {zoneSource(z)}</>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>


        <div className="sd-foot">
          {onBack ? <button type="button" className="arch-back" onClick={onBack}><ArrowLeft size={13} /> Back</button> : <span />}
          {upToDate
            ? <button type="button" className="nz-go" onClick={() => setDetailsView('demand')}>See zone demand <ArrowRight size={15} /></button>
            : <button type="button" className="nz-go" disabled={detailsTodo.length > 0} onClick={generate}><Sparkles size={15} /> {est.estimate ? 'Update demand' : 'Generate demand'}</button>}
        </div>
        {detailsTodo.length > 0 && <p className="landing-scale-hint sd-hint"><Info size={12} /> To generate demand, {detailsTodo.join(' and ')}.{!progress.zoneCount && <> <button type="button" className="arch-link" onClick={() => onEdit('zones')}>Add zones</button></>}</p>}
      </div>

      <aside className="sd-rail">
        {project.floorPlan.zones.length > 0 && (
          <PlanCard fp={project.floorPlan} cats={project.context.categories} showZones paletteZones highlight={hoverZone} />
        )}
      </aside>
    </motion.div>
  );
}

/** Example answers for "how much does this zone draw shoppers", cycled down the list. */
const ZONE_HINTS = [
  'e.g. brand loyalists come straight here',
  'e.g. booked appointments only',
  'e.g. picked up while passing to the till',
  'e.g. few come for it, browsed in passing',
  'e.g. main reason most people visit',
  'e.g. regulars come to restock',
  'e.g. grabbed on the way out to the cashier',
];

/** The Pull scale, as the demand page labels it (pullLabel in domain/categories). */
const DEMAND_SCALE = [
  { n: '9–10', level: 4, label: 'Main draw', eg: 'Skincare', what: 'The main reason people come in. Most head straight there.' },
  { n: '7–8', level: 3, label: 'High', eg: 'Make up', what: 'Many come in for it on purpose.' },
  { n: '4–6', level: 2, label: 'Typical', eg: 'Fragrance', what: 'Some plan to visit; others stop while browsing.' },
  { n: '1–3', level: 1, label: 'Low', eg: 'Hair accessories', what: 'Few come for it. Most pick something up on the way past.' },
];

/** A text box that grows downwards with its text instead of scrolling sideways. */
function growBox(el: HTMLTextAreaElement | null) {
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight + 2}px`;
}
