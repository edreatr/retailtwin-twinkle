import { Plus, Scale, Timer, Trash2, Upload } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { StatusBadge } from '../components/ParamTable';
import { DEFAULT_DWELL_BASELINE } from '../domain/model';
import { STOP_MULT_MAX, STOP_MULT_MIN } from '../sim/inputs';
import { Bar, BarChart, CartesianGrid, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Badge, Button, Card, Field, Input, Notice, NumberInput, cx } from '../components/ui';
import { CATEGORY_COLORS, uid, weightsTotal, zoneLabel } from '../domain/categories';
import { CatLabel } from '../components/CatLabel';
import { MRT_STATIONS, searchStations } from '../domain/mrt';
import { LineBadge, MrtMark, MrtSign } from '../components/MrtSign';
import type { Category } from '../domain/types';
import { useProject } from '../store/projectStore';

const SOURCE_LABEL = {
  'illustrative-default': { label: 'Illustrative defaults', tone: 'warn' },
  manual: { label: 'Manually edited', tone: 'accent' },
  uploaded: { label: 'Uploaded data', tone: 'ok' },
  'ai-suggested': { label: 'AI-suggested hypothesis', tone: 'accent' },
  'default-fallback': { label: 'Defaults (AI unavailable)', tone: 'warn' },
} as const;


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

/**
 * Store context pieces used by the Scenario page (Store Context and Scenario are one tab): the MRT station picker for
 * the context strip, and the full category editor (weights, chart, your own numbers, dwell baselines).
 */
export function StationPicker() {
  const ctx = useProject((s) => s.project.context);
  const store = useProject.getState();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const stations = useMemo(() => searchStations(query).slice(0, 12), [query]);
  const chosen = useMemo(() => MRT_STATIONS.find((s) => s.name === ctx.mrtStation) ?? null, [ctx.mrtStation]);
  const pick = (name: string | null) => { store.patchContext({ mrtStation: name, areaType: null }); setOpen(false); };

  // A chosen station shows as its station sign; clicking it opens the search.
  if (chosen && !open) {
    return (
      <button type="button" className="mrt-sign-button group" aria-label={`Nearest MRT station: ${chosen.name}. Change`} onClick={() => { setQuery(''); setActive(0); setOpen(true); }}>
        <MrtSign name={chosen.name} codes={chosen.codes} note={chosen.opens ? `Opens ${chosen.opens}` : undefined} />
        <span className="mrt-sign-change">Change</span>
      </button>
    );
  }

  return (
    <div className="relative">
      <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2"><MrtMark size="sm" /></span>
      <Input
        className="pl-[52px]"
        aria-label="Nearest MRT station"
        placeholder="Search MRT stations…"
        autoFocus={!!chosen}
        value={open ? query : ''}
        onFocus={() => { setOpen(true); setQuery(''); setActive(0); }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => { setQuery(e.target.value); setActive(0); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(i + 1, stations.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
          else if (e.key === 'Enter' && stations[active]) { e.preventDefault(); pick(stations[active].name); (e.target as HTMLInputElement).blur(); }
          else if (e.key === 'Escape') (e.target as HTMLInputElement).blur();
        }}
      />
      {open && (
        <ul className="mrt-list" role="listbox" aria-label="MRT stations">
          {stations.length === 0 && <li className="px-3 py-2 text-[12px] text-mute">No matching station in the built-in list.</li>}
          {stations.map((s, i) => (
            <li key={s.name} role="option" aria-selected={s.name === ctx.mrtStation}>
              <button
                className={cx('mrt-row', i === active && 'is-active', s.name === ctx.mrtStation && 'is-chosen')}
                onMouseEnter={() => setActive(i)}
                onMouseDown={() => pick(s.name)}
              >
                <span className="mrt-row-codes">{s.codes.map((c) => <LineBadge key={c} code={c} size="sm" />)}</span>
                <span className="min-w-0 flex-1 truncate">{s.name}</span>
                {s.opens && <span className="shrink-0 text-[11px] text-warn">opens {s.opens}</span>}
              </button>
            </li>
          ))}
          {ctx.mrtStation && <li className="border-t border-line"><button className="w-full px-3 py-2 text-left text-[12px] text-mute hover:bg-sunken" onMouseDown={() => pick(null)}>Clear station</button></li>}
        </ul>
      )}
    </div>
  );
}

export function CategoryEditor() {
  const project = useProject((s) => s.project);
  const ctx = project.context;
  const cats = ctx.categories;
  const store = useProject.getState();
  const total = weightsTotal(cats);
  const balanced = Math.abs(total - 100) < 0.05;
  const [csv, setCsv] = useState<{ file: string; rows: CsvRow[]; errors: string[] } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const zones = project.floorPlan.zones;
  const chart = cats.map((c) => ({ name: zoneLabel(c.id, zones) ?? c.name, weight: c.weight, color: c.color }));

  // A popularity the designer types is theirs: later AI estimates leave it alone.
  const setWeight = (id: string, w: number) =>
    store.setCategories(cats.map((c) => (c.id === id ? { ...c, weight: w, weightEdited: true } : c)));
  const setInfo = (id: string, userInfo: string) => store.setCategories(cats.map((c) => (c.id === id ? { ...c, userInfo } : c)), ctx.weightSource);

  const mapping = useMemo(() => {
    if (!csv) return null;
    const byName = new Map(csv.rows.map((r) => [r.name.toLowerCase(), r]));
    const matched = cats.filter((c) => byName.has(c.name.toLowerCase()));
    const missing = cats.filter((c) => !byName.has(c.name.toLowerCase()));
    const extra = csv.rows.filter((r) => !cats.some((c) => c.name.toLowerCase() === r.name.toLowerCase()));
    return { byName, matched, missing, extra };
  }, [csv, cats]);

  return (
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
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
          <Field label="What you know about your store (optional)" hint="Sales figures, best sellers, what customers ask for… The AI uses this for its estimate and it outranks general knowledge.">
            <textarea
              className="soft-inset w-full rounded-lg px-2 py-1.5 text-[12px] leading-relaxed"
              rows={2}
              maxLength={1500}
              value={ctx.categoryNotes ?? ''}
              placeholder="e.g. Matcha powder is about half of our sales; snacks sell mostly to walk-ins."
              onChange={(e) => store.patchContext({ categoryNotes: e.target.value })}
            />
          </Field>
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
                <span className="w-28 shrink-0 truncate text-[12.5px] font-medium text-ink" title={zoneLabel(c.id, zones) ? `Zone: ${zoneLabel(c.id, zones)}` : 'No zone yet'}>{zoneLabel(c.id, zones) ?? <span className="text-faint">no zone</span>}</span>
                <Input className="min-w-0 flex-[0_1_9rem]" value={c.name} aria-label={`Category ${idx + 1} sold (what is in the zone)`} title="Category of products sold in this zone" onChange={(e) => store.setCategories(cats.map((q) => (q.id === c.id ? { ...q, name: e.target.value, builtIn: false } : q)))} />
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
              {(() => {
                const est = ctx.categoryEstimate;
                const from = c.weightEdited ? 'Yours' : !est ? 'Not estimated' : est.status === 'ai-suggested' ? 'AI' : 'Placeholder';
                return (
                  <div className="ml-9 mt-0.5 space-y-1">
                    <div className="flex flex-wrap items-baseline gap-x-1.5 text-[10.5px] leading-snug text-faint" title={c.sources?.length ? `Sources as reported (unverified): ${c.sources.join('; ')}` : undefined}>
                      <Badge tone={from === 'AI' ? 'accent' : from === 'Yours' ? 'ok' : 'warn'}>{from}</Badge>
                      {c.weightEdited && <button className="text-accent-ink underline" onClick={() => store.setCategories(cats.map((q) => (q.id === c.id ? { ...q, weightEdited: false } : q)), ctx.weightSource)} title="Let the next AI estimate set this popularity">use AI</button>}
                      {c.role && <span>{c.role}</span>}
                      {c.range && !c.weightEdited && <span className="tnum">· range {c.range.low}–{c.range.high}%</span>}
                      {c.confidence && <span>· {c.confidence} confidence</span>}
                      {c.rationale && <span className="text-mute">· {c.rationale}</span>}
                    </div>
                    <Input
                      className="h-7 text-[11.5px]"
                      value={c.userInfo ?? ''}
                      maxLength={500}
                      aria-label={`What you know about ${c.name} (optional)`}
                      placeholder="What you know (optional): e.g. best seller, ~40% of sales, people sample before buying"
                      onChange={(e) => setInfo(c.id, e.target.value)}
                    />
                  </div>
                );
              })()}
              </div>
            ))}
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-3">
            <Button size="sm" onClick={() => store.setCategories([...cats, { id: uid('cat'), name: `Category ${cats.length + 1}`, color: CATEGORY_COLORS[cats.length % CATEGORY_COLORS.length], weight: 0 }])}><Plus size={13} /> Add category</Button>
            <Button size="sm" onClick={store.normaliseCategoryWeights} disabled={balanced}>Normalise to 100%</Button>
            {!balanced && <span className="text-[12px] text-bad">Weights must total 100% before simulating.</span>}
          </div>
          <div className="mt-3">
            <Notice tone="neutral" title="What a weight means">
              A weight is how popular a category is compared with the others, and all weights add up to 100%. Each shopper picks the categories they came for at random, in proportion to these weights: a category at 40% is picked about twice as often as one at 20%. Shoppers also prefer what is close by, so a category far from the entrance gets picked a little less than its weight suggests. {ctx.weightNote}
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
            <div className="flex h-full gap-[2px]" style={{ width: `${Math.min(100, total)}%` }}>
              {cats.map((c) => <div key={c.id} style={{ width: `${total ? (c.weight / total) * 100 : 0}%`, background: c.color }} />)}
            </div>
          </div>
        </Card>

        {/* Sources */}
        <Card className="min-w-0 lg:col-span-12" title={<span className="flex items-center gap-2"><Upload size={14} /> Use your own numbers</span>} subtitle="Have sales or footfall counts per category? Upload them here; the AI turns them into each category's estimate.">
            <div className="grid grid-cols-12 gap-5">
              <div className="col-span-4">
                <input ref={fileRef} type="file" accept=".csv,.tsv,.txt" hidden onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; setCsv({ file: f.name, ...parseCsv(await f.text()) }); }} />
                <button onClick={() => fileRef.current?.click()} className="soft-inset flex w-full flex-col items-center rounded-xl px-4 py-5 text-center hover:text-accent-ink">
                  <Upload size={20} className="mb-2 text-accent" />
                  <span className="text-[13px] font-medium">Upload CSV</span>
                  <span className="mt-0.5 text-[11px] text-mute">Two columns: category, weight</span>
                </button>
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
                              <td className="py-1.5"><CatLabel cat={c} /></td>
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
                        // Your data goes to the AI as what you know about each category; it turns it into the estimate.
                        const sum = mapping.matched.reduce((t, c) => t + (mapping.byName.get(c.name.toLowerCase())?.value ?? 0), 0);
                        store.setCategories(cats.map((c) => {
                          const r = mapping.byName.get(c.name.toLowerCase());
                          return r ? { ...c, weightEdited: false, userInfo: `Your data (${csv.file}): ${r.value}${sum ? `, ${((r.value / sum) * 100).toFixed(1)}% of the file's total` : ''}` } : c;
                        }), ctx.weightSource);
                        setCsv(null);
                      }}>Confirm &amp; apply {mapping.matched.length} value(s)</Button>
                    </div>
                  </div>
                )}
              </div>
            </div>
        </Card>

        <CategoryBehaviour />
      </div>
  );
}

/** Per category: dwell baseline (with an optional low / high for the run variants) and the stop multiplier (0.5–2).
 *  Neutral defaults (30 s, ×1) change nothing; a value typed in is treated as observed / calibrated. */
function CategoryBehaviour() {
  const project = useProject((s) => s.project);
  const ctx = project.context;
  const cats = ctx.categories;
  const store = useProject.getState();
  const put = (id: string, patch: Partial<Category>) => store.setCategories(cats.map((q) => (q.id === id ? { ...q, ...patch } : q)), ctx.weightSource);
  const observedNote = 'Entered by the designer. Say where it comes from (data, sample size, date).';
  return (
    <Card className="min-w-0 lg:col-span-12" title={<span className="flex items-center gap-2"><Timer size={14} /> Dwell and stop multiplier per category</span>}
      subtitle="Dwell: seconds per stop before the mission's multiplier (0.5 + 1.5 × engagement); 30 s is a placeholder. Stop multiplier: scales the chance of an unplanned stop on passing this category's fixtures (0.5–2, default 1). Low / high dwell feed the Low and High run variants.">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-[12px]">
          <thead><tr className="text-left text-[10.5px] uppercase text-faint"><th className="py-1">Category</th><th>Dwell baseline</th><th>Dwell low – high</th><th>Stop multiplier</th><th /></tr></thead>
          <tbody>
            {cats.map((c) => {
              const dwell = c.dwellBaseline ?? DEFAULT_DWELL_BASELINE;
              const mult = c.stopMultiplier ?? { value: 1, status: 'assumption' as const };
              return (
                <tr key={c.id} className="border-t border-line align-middle">
                  <td className="py-2"><CatLabel cat={c} /></td>
                  <td>
                    <span className="flex items-center gap-1.5">
                      <NumberInput className="w-24" value={dwell.value} min={5} max={600} step={5} decimals={0} suffix="s" onChange={(v) => put(c.id, { dwellBaseline: { value: v, status: 'calibrated', cite: null, note: observedNote } })} />
                      {dwell.status === 'calibrated' ? <Badge tone="ok">Yours</Badge> : <StatusBadge status={dwell.status} />}
                    </span>
                  </td>
                  <td>
                    {c.dwellRange ? (
                      <span className="flex items-center gap-1">
                        <NumberInput className="w-20" value={c.dwellRange.low} min={5} max={dwell.value} step={5} decimals={0} suffix="s" onChange={(v) => put(c.id, { dwellRange: { low: Math.min(v, dwell.value), high: c.dwellRange!.high } })} />
                        <span className="text-mute">–</span>
                        <NumberInput className="w-20" value={c.dwellRange.high} min={dwell.value} max={600} step={5} decimals={0} suffix="s" onChange={(v) => put(c.id, { dwellRange: { low: c.dwellRange!.low, high: Math.max(v, dwell.value) } })} />
                        <button className="ml-1 text-[11px] text-mute underline" onClick={() => put(c.id, { dwellRange: undefined })}>Remove</button>
                      </span>
                    ) : (
                      <button className="text-[11px] text-accent-ink underline" onClick={() => put(c.id, { dwellRange: { low: dwell.value, high: dwell.value } })}>Add range</button>
                    )}
                  </td>
                  <td>
                    <span className="flex items-center gap-1.5">
                      <NumberInput className="w-20" value={mult.value} min={STOP_MULT_MIN} max={STOP_MULT_MAX} step={0.05} decimals={2} suffix="×" onChange={(v) => put(c.id, { stopMultiplier: { value: Math.min(STOP_MULT_MAX, Math.max(STOP_MULT_MIN, v)), status: 'observed', note: observedNote } })} />
                      <Badge tone={mult.status === 'observed' ? 'ok' : mult.status === 'ai-suggested' ? 'accent' : 'warn'}>{mult.status === 'observed' ? 'Yours' : mult.status === 'ai-suggested' ? 'AI' : 'Placeholder'}</Badge>
                    </span>
                  </td>
                  <td className="text-right">
                    {(c.dwellBaseline?.status === 'calibrated' || c.stopMultiplier?.status === 'observed') && (
                      <button className="text-[11px] text-mute underline" title="Drop your numbers; the AI estimates them again" onClick={() => { put(c.id, { dwellBaseline: undefined, dwellRange: undefined, stopMultiplier: undefined }); store.patchContext({ categoryEstimate: null }); }}>Use AI estimate</button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
