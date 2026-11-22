import { ArrowRight, Bot, FileSpreadsheet, Loader2, MapPin, Plus, RotateCcw, Scale, Search, Timer, Trash2, Upload } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { suggestContext } from '../api/contextApi';
import { ParamHeader, ParamRow } from '../components/ParamTable';
import { MISSIONS, MISSION_ORDER } from '../domain/missions';
import { DEFAULT_DWELL_BASELINE, type ParamSpec } from '../domain/model';
import { Bar, BarChart, CartesianGrid, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { goto } from '../components/AppShell';
import { Badge, Button, Card, Input, Notice, NumberInput, PageBody, PageHeader, Segmented, Swatch, cx } from '../components/ui';
import { CATEGORY_COLORS, RETAIL_TYPES, uid, weightsTotal } from '../domain/categories';
import { MRT_STATIONS } from '../domain/mrt';
import type { ContextSuggestion, RetailType } from '../domain/types';
import { LocationProfile } from '../components/LocationProfile';
import { selectActiveScenario, useProject } from '../store/projectStore';

const SOURCE_LABEL = {
  'illustrative-default': { label: 'Illustrative defaults', tone: 'warn' },
  manual: { label: 'Manually edited', tone: 'accent' },
  uploaded: { label: 'Uploaded data', tone: 'ok' },
  'ai-suggested': { label: 'AI-suggested hypothesis', tone: 'accent' },
  'default-fallback': { label: 'Defaults (AI unavailable)', tone: 'warn' },
} as const;

const DWELL_SPEC: ParamSpec = { label: 'Dwell baseline', unit: 's', min: 1, max: 600, step: 1, integer: true, help: 'Typical seconds per stop at this category before the mission’s dwell multiplier. Replace with the median stop time observed at the category.' };

interface CsvRow { name: string; value: number }

function parseCsv(text: string): { rows: CsvRow[]; errors: string[] } {
  const rows: CsvRow[] = [];
  const errors: string[] = [];
  text.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return;
    const cells = line.split(/[,;\t]/).map((c) => c.trim().replace(/^"|"$/g, ''));
    if (cells.length < 2) return void errors.push(`Line ${i + 1}: expected “category, value”.`);
    const v = parseFloat(cells[1].replace('%', ''));
    if (!Number.isFinite(v)) {
      if (i > 0) errors.push(`Line ${i + 1}: “${cells[1]}” is not a number.`);
      return; // header row
    }
    if (v < 0) return void errors.push(`Line ${i + 1}: negative value ignored.`);
    rows.push({ name: cells[0], value: v });
  });
  return { rows, errors };
}

export function ContextPage() {
  const project = useProject((s) => s.project);
  const ctx = project.context;
  const cats = ctx.categories;
  const store = useProject.getState();
  const total = weightsTotal(cats);
  const balanced = Math.abs(total - 100) < 0.05;
  const [query, setQuery] = useState('');
  const [mrtOpen, setMrtOpen] = useState(false);
  const [source, setSource] = useState<'upload' | 'ai'>('upload');
  const [csv, setCsv] = useState<{ file: string; rows: CsvRow[]; errors: string[] } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [asking, setAsking] = useState(false);
  const [draft, setDraft] = useState<ContextSuggestion | null>(null);
  const storeType = RETAIL_TYPES.find((t) => t.id === ctx.retailType)?.label ?? ctx.retailType;
  const ask = async () => {
    setAsking(true);
    setDraft(null);
    try {
      setDraft(await suggestContext({ location: ctx.mrtStation ? `${ctx.mrtStation} MRT, Singapore` : 'Singapore', storeType, categories: cats.map((c) => c.name) }));
    } finally {
      setAsking(false);
    }
  };

  const stations = useMemo(() => MRT_STATIONS.filter((s) => s.name.toLowerCase().includes(query.toLowerCase())).slice(0, 8), [query]);
  const chart = cats.map((c) => ({ name: c.name, weight: c.weight, color: c.color }));

  const setWeight = (id: string, w: number) =>
    store.setCategories(cats.map((c) => (c.id === id ? { ...c, weight: w } : c)));

  const mapping = useMemo(() => {
    if (!csv) return null;
    const byName = new Map(csv.rows.map((r) => [r.name.toLowerCase(), r]));
    const matched = cats.filter((c) => byName.has(c.name.toLowerCase()));
    const missing = cats.filter((c) => !byName.has(c.name.toLowerCase()));
    const extra = csv.rows.filter((r) => !cats.some((c) => c.name.toLowerCase() === r.name.toLowerCase()));
    return { byName, matched, missing, extra };
  }, [csv, cats]);

  return (
    <PageBody wide>
      <PageHeader
        title="Store context"
        description="Set the store location, retail type and category priorities used by the shopper model."
        actions={<Button variant="primary" onClick={() => goto('scenario')}>Continue to scenarios <ArrowRight size={14} /></Button>}
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Location */}
        <Card className="min-w-0 lg:col-span-5" title={<span className="flex items-center gap-2"><MapPin size={14} /> Store location (Singapore)</span>} subtitle="Nearest MRT station or area">
          <div className="relative">
            <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
            <Input
              className="pl-8"
              placeholder="Search MRT stations…"
              value={mrtOpen ? query : (ctx.mrtStation ?? '')}
              onFocus={() => { setMrtOpen(true); setQuery(''); }}
              onBlur={() => setTimeout(() => setMrtOpen(false), 150)}
              onChange={(e) => setQuery(e.target.value)}
            />
            {mrtOpen && (
              <ul className="soft-panel absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-xl py-1">
                {stations.length === 0 && <li className="px-3 py-2 text-[12px] text-mute">No matching station in the built-in list.</li>}
                {stations.map((s) => (
                  <li key={s.name}>
                    <button className="flex w-full items-center justify-between px-3 py-1.5 text-left text-[13px] hover:bg-sunken" onMouseDown={() => { store.patchContext({ mrtStation: s.name }); setMrtOpen(false); }}>
                      {s.name} <span className="text-[11px] text-faint">{s.lines}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="mt-3 flex items-center gap-2 text-[12px]">
            {ctx.mrtStation ? <Badge tone="ok">{ctx.mrtStation} MRT</Badge> : <Badge>No station selected</Badge>}
            {ctx.mrtStation && <button className="text-mute underline" onClick={() => store.patchContext({ mrtStation: null })}>Clear</button>}
          </div>
          <LocationProfile ctx={ctx} scenario={selectActiveScenario(project)} onChange={store.patchContext} />
          <p className="mt-3 text-[11px] leading-relaxed text-faint">The station list is partial and names only; no footfall statistics are attached to a station. The area type sets illustrative location assumptions, explained above.</p>
        </Card>

        {/* Retail type */}
        <Card className="min-w-0 lg:col-span-7" title="Retail type" subtitle="Select a type to set suggested category defaults">
          <div className="grid grid-cols-3 gap-2">
            {RETAIL_TYPES.map((t) => (
              <button
                key={t.id}
                onClick={() => {
                  if (t.id === ctx.retailType) return;
                  if (ctx.weightSource !== 'illustrative-default' && !window.confirm('Replace your current categories and weights with defaults for this retail type?')) return;
                  store.setRetailType(t.id as RetailType);
                }}
                className={cx('soft-choice p-3 text-left transition-colors', ctx.retailType === t.id ? 'soft-inset text-accent-ink' : 'soft-panel-low')}
              >
                <div className="text-[13px] font-semibold">{t.label}</div>
                <div className="mt-0.5 text-[11px] leading-snug text-mute">{t.description}</div>
              </button>
            ))}
          </div>
        </Card>

        {/* Weights */}
        <Card
          className="min-w-0 lg:col-span-7"
          title={<span className="flex items-center gap-2"><Scale size={14} /> Category demand</span>}
          subtitle="How much shoppers want each category, before the layout has any say"
          actions={
            <div className="flex items-center gap-2">
              <Badge tone={SOURCE_LABEL[ctx.weightSource].tone}>{SOURCE_LABEL[ctx.weightSource].label}</Badge>
              <Badge tone={balanced ? 'ok' : 'bad'}>Total {total}%</Badge>
            </div>
          }
        >
          {cats.length === 0 && <p className="py-6 text-center text-[12px] text-mute">No categories. Add one below.</p>}
          <div className="space-y-2">
            {cats.map((c, idx) => (
              <div key={c.id}>
              <div className="flex min-w-0 items-center gap-3">
                <label className="soft-panel-low relative h-6 w-6 shrink-0 cursor-pointer overflow-hidden rounded-lg" title="Category colour">
                  <input type="color" value={c.color} onChange={(e) => store.setCategories(cats.map((q) => (q.id === c.id ? { ...q, color: e.target.value } : q)))} className="absolute -inset-2 h-10 w-10 cursor-pointer" />
                  <span className="absolute inset-0" style={{ background: c.color }} />
                </label>
                {/* flex-basis sets the width here: Input always carries w-full, which would beat a w-* class. */}
                <Input className="min-w-0 flex-[0_1_9rem]" value={c.name} aria-label={`Category ${idx + 1} name`} onChange={(e) => store.setCategories(cats.map((q) => (q.id === c.id ? { ...q, name: e.target.value } : q)))} />
                <input type="range" min={0} max={100} step={0.5} value={c.weight} onChange={(e) => setWeight(c.id, parseFloat(e.target.value))} className="h-1 min-w-0 flex-1" aria-label={`${c.name} weight`} />
                <NumberInput className="w-24 shrink-0" value={c.weight} min={0} max={100} step={0.5} decimals={1} suffix="%" onChange={(v) => setWeight(c.id, v)} />
                <button
                  title="Remove category"
                  className="soft-button-quiet rounded-lg p-1.5 text-faint hover:bg-bad-soft hover:text-bad"
                  onClick={() => {
                    const used = project.floorPlan.zones.filter((z) => z.categoryId === c.id).length;
                    if (used && !window.confirm(`“${c.name}” is assigned to ${used} zone(s). They will become unassigned and their fixtures grey. Remove?`)) return;
                    store.removeCategory(c.id);
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </div>
              {(c.range || c.role || c.rationale) && (
                <div className="ml-9 mt-0.5 text-[10.5px] leading-snug text-faint" title={[c.rationale, c.sources?.length ? `Reported sources (unverified): ${c.sources.join('; ')}` : ''].filter(Boolean).join('\n')}>
                  {c.range && <span className="tnum">Range {c.range.low}–{c.range.high}% · </span>}
                  {c.role && <span>{c.role} · </span>}
                  {c.confidence && <span>{c.confidence} confidence · </span>}
                  {c.rationale && <span className="text-mute">{c.rationale}</span>}
                </div>
              )}
              </div>
            ))}
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-3">
            <Button size="sm" onClick={() => store.setCategories([...cats, { id: uid('cat'), name: `Category ${cats.length + 1}`, color: CATEGORY_COLORS[cats.length % CATEGORY_COLORS.length], weight: 0 }])}><Plus size={13} /> Add category</Button>
            <Button size="sm" onClick={store.normaliseCategoryWeights} disabled={balanced}>Normalise to 100%</Button>
            <Button size="sm" variant="ghost" onClick={() => store.setRetailType(ctx.retailType)}><RotateCcw size={13} /> Restore suggested</Button>
            {!balanced && <span className="text-[12px] text-bad">Weights must total 100% before simulating.</span>}
          </div>
          <div className="mt-3">
            <Notice tone="neutral" title="What weights mean">
              A weight is a category’s share of shopper demand. Each shopper draws planned target categories with probability ∝ weight ÷ path distance^λ (Huff 1963), where λ depends on the mission. At equal distance, a category at 40% is drawn twice as often as one at 20%; distance from the entrance and the routes through the store shift that. {ctx.weightNote}
            </Notice>
          </div>
        </Card>

        <Card className="min-w-0 lg:col-span-5" title="Weight distribution" subtitle="Category priorities">
          <div className="soft-inset h-[280px] rounded-xl p-2">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chart} layout="vertical" margin={{ left: 8, right: 36, top: 4, bottom: 4 }}>
                <CartesianGrid horizontal={false} stroke="#d8d6d3" />
                <XAxis type="number" domain={[0, Math.max(50, ...cats.map((c) => c.weight))]} tickFormatter={(v) => `${v}%`} stroke="#898783" fontSize={11} />
                <YAxis type="category" dataKey="name" width={86} stroke="#5b5a57" fontSize={12} tickLine={false} />
                <Tooltip formatter={(v) => [`${v}%`, 'Weight']} cursor={{ fill: '#deddda' }} />
                <Bar dataKey="weight" radius={[0, 4, 4, 0]} barSize={20}>
                  {chart.map((d, i) => <Cell key={i} fill={d.color} />)}
                  <LabelList dataKey="weight" position="right" formatter={(v: unknown) => `${v}%`} fontSize={11} fill="#5b5a57" />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="soft-inset mt-2 h-3 w-full overflow-hidden rounded-full">
            <div className="flex h-full" style={{ width: `${Math.min(100, total)}%` }}>
              {cats.map((c) => <div key={c.id} style={{ width: `${total ? (c.weight / total) * 100 : 0}%`, background: c.color }} />)}
            </div>
          </div>
        </Card>

        {/* Sources */}
        <Card className="min-w-0 lg:col-span-12" title="Weight sources" subtitle="Replace illustrative defaults with evidence" actions={<Segmented size="sm" value={source} onChange={setSource} options={[{ value: 'upload', label: 'Upload data' }, { value: 'ai', label: 'AI suggestion' }]} />}>
          {source === 'upload' ? (
            <div className="grid grid-cols-12 gap-5">
              <div className="col-span-4">
                <input ref={fileRef} type="file" accept=".csv,.tsv,.txt" hidden onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; setCsv({ file: f.name, ...parseCsv(await f.text()) }); }} />
                <button onClick={() => fileRef.current?.click()} className="soft-inset flex w-full flex-col items-center rounded-xl px-4 py-5 text-center hover:text-accent-ink">
                  <Upload size={20} className="mb-2 text-accent" />
                  <span className="text-[13px] font-medium">Upload CSV</span>
                  <span className="mt-0.5 text-[11px] text-mute">Two columns: category, weight</span>
                </button>
                <div className="mt-2 flex items-start gap-1.5 text-[11px] text-faint"><FileSpreadsheet size={12} className="mt-0.5 shrink-0" /> XLSX and research documents (PDF/DOCX) are planned for Phase 6.</div>
              </div>
              <div className="col-span-8">
                {!csv && <p className="py-6 text-center text-[12px] text-mute">Upload a file to preview, map and confirm values before anything is applied.</p>}
                {csv && mapping && (
                  <div>
                    <div className="mb-2 flex items-center justify-between text-[12px]"><span className="font-medium">{csv.file}</span><span className="text-mute">{csv.rows.length} rows parsed</span></div>
                    {csv.errors.length > 0 && <Notice tone="warn" title="Parsing issues">{csv.errors.slice(0, 4).join(' ')}</Notice>}
                    <table className="mt-2 w-full text-[12px]">
                      <thead><tr className="text-left text-[11px] uppercase text-mute"><th className="py-1">Store category</th><th>Imported value</th><th>Status</th></tr></thead>
                      <tbody>
                        {cats.map((c) => {
                          const r = mapping.byName.get(c.name.toLowerCase());
                          return (
                            <tr key={c.id} className="border-t border-line">
                              <td className="py-1.5"><Swatch color={c.color} /> <span className="ml-1.5">{c.name}</span></td>
                              <td className="tnum">{r ? `${r.value}` : '—'}</td>
                              <td>{r ? <Badge tone="ok">Mapped</Badge> : <Badge tone="warn">Missing — keeps current {c.weight}%</Badge>}</td>
                            </tr>
                          );
                        })}
                        {mapping.extra.map((r) => (
                          <tr key={r.name} className="border-t border-line"><td className="py-1.5 text-mute">{r.name}</td><td className="tnum">{r.value}</td><td><Badge>Not in store categories — ignored</Badge></td></tr>
                        ))}
                      </tbody>
                    </table>
                    <div className="mt-3 flex items-center justify-end gap-2">
                      <Button size="sm" variant="ghost" onClick={() => setCsv(null)}>Cancel</Button>
                      <Button size="sm" variant="primary" disabled={!mapping.matched.length} onClick={() => {
                        store.setCategories(cats.map((c) => { const r = mapping.byName.get(c.name.toLowerCase()); return r ? { ...c, weight: r.value } : c; }), 'uploaded');
                        store.patchContext({ weightNote: `Weights imported from ${csv.file}. Confirm they sum to 100% (use Normalise if on a different scale).` });
                        setCsv(null);
                      }}>Confirm &amp; apply {mapping.matched.length} value(s)</Button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-start gap-4">
                <div className="soft-inset rounded-xl p-3 text-mute"><Bot size={22} /></div>
                <div className="min-w-0 flex-1 text-[12px] text-ink-2">
                  <p className="max-w-3xl leading-relaxed text-mute">
                    Asks an AI model (through the local backend, which holds the API key) for a <b>mission mix</b> and <b>category weights</b> for a {storeType} store in {ctx.mrtStation ? `${ctx.mrtStation}, Singapore` : 'Singapore'}, each with a low–high range, rationale and confidence. It never suggests behaviour values (speed, stop chance, dwell). The result is a hypothesis you can edit, and should replace with measured counts. If the request fails, the defaults are used and labelled as such.
                  </p>
                  <div className="mt-2 flex items-center gap-2">
                    <Button size="sm" variant="primary" onClick={ask} disabled={asking || !cats.length}>{asking ? <><Loader2 size={13} className="animate-spin" /> Asking…</> : <>Suggest mix and weights</>}</Button>
                    {ctx.aiSuggestion && !draft && <span className="text-[11px] text-faint">Last applied: {ctx.aiSuggestion.status === 'ai-suggested' ? `${ctx.aiSuggestion.model} on ${new Date(ctx.aiSuggestion.generatedAt).toLocaleString()}` : 'defaults (AI unavailable)'}</span>}
                  </div>
                </div>
              </div>
              {draft && (
                <div className="soft-inset rounded-xl p-3">
                  {draft.status === 'default-fallback' ? (
                    <Notice tone="warn" title="AI suggestion unavailable — showing defaults">{draft.error} Applying uses the survey-proxy mix (32/43/14/11) and equal category weights, labelled as defaults.</Notice>
                  ) : (
                    <Notice tone="neutral" title={`Suggested by ${draft.model}`}>An editable hypothesis, not data. Sources are as reported by the model and have not been checked; verify any you intend to cite.</Notice>
                  )}
                  <div className="mt-3 grid grid-cols-1 gap-4 xl:grid-cols-5">
                    <div className="xl:col-span-2">
                      <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-faint">Mission mix</div>
                      <table className="w-full text-[12px]">
                        <thead><tr className="text-left text-[10.5px] uppercase text-faint"><th className="py-1">Mission</th><th className="text-right">Base</th><th className="text-right">Range</th></tr></thead>
                        <tbody className="tnum">
                          {MISSION_ORDER.map((m) => (
                            <tr key={m} className="border-t border-line"><td className="py-1 font-sans"><Swatch color={MISSIONS[m].color} /> <span className="ml-1">{MISSIONS[m].label}</span></td><td className="text-right">{draft.missionMix[m].base}%</td><td className="text-right text-mute">{draft.missionMix[m].low}–{draft.missionMix[m].high}%</td></tr>
                          ))}
                        </tbody>
                      </table>
                      <p className="mt-1.5 text-[11px] leading-relaxed text-mute">{draft.mixRationale}</p>
                    </div>
                    <div className="xl:col-span-3">
                      <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-faint">Category weights</div>
                      <table className="w-full text-[12px]">
                        <thead><tr className="text-left text-[10.5px] uppercase text-faint"><th className="py-1">Category</th><th className="text-right">Weight</th><th className="text-right">Range</th><th className="pl-2">Type</th><th>Conf.</th></tr></thead>
                        <tbody className="tnum">
                          {draft.categories.map((c) => (
                            <tr key={c.name} className="border-t border-line align-top">
                              <td className="py-1 font-sans">
                                <div className="font-medium">{c.name}</div>
                                <div className="text-[10.5px] leading-snug text-mute">{c.rationale}</div>
                                {c.sources.length > 0 && <div className="text-[10.5px] leading-snug text-faint">Reported sources (unverified): {c.sources.join('; ')}</div>}
                              </td>
                              <td className="text-right">{c.weight.toFixed(1)}%</td>
                              <td className="text-right text-mute">{c.low}–{c.high}%</td>
                              <td className="pl-2 font-sans">{c.type}</td>
                              <td className="font-sans">{c.confidence}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                  <div className="mt-3 flex items-center justify-end gap-2">
                    <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>Discard</Button>
                    <Button size="sm" variant="primary" onClick={() => { store.applySuggestion(draft); setDraft(null); }}>
                      Apply as {draft.status === 'ai-suggested' ? 'hypothesis' : 'defaults'} (weights + active scenario's mix)
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </Card>

        <Card className="min-w-0 lg:col-span-12" title={<span className="flex items-center gap-2"><Timer size={14} /> Category dwell baselines</span>} subtitle="Seconds per stop before the mission's dwell multiplier (0.5 + 1.5 × engagement). Placeholders until measured.">
          <ParamHeader />
          {cats.map((c) => (
            <ParamRow
              key={c.id}
              spec={{ ...DWELL_SPEC, label: c.name }}
              value={c.dwellBaseline ?? DEFAULT_DWELL_BASELINE}
              onChange={(v) => store.setCategories(cats.map((q) => (q.id === c.id ? { ...q, dwellBaseline: v } : q)), ctx.weightSource)}
            />
          ))}
        </Card>
      </div>
    </PageBody>
  );
}
