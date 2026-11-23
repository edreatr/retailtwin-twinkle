import { AlertTriangle, Copy, Eye, EyeOff, Lock, Route, RotateCcw, RotateCw, Trash2, Unlock } from 'lucide-react';
import { Fragment, useState, type ReactNode } from 'react';
import { Badge, Button, Field, IconButton, Input, NumberInput, Select, Swatch, cx } from '../components/ui';
import { FIXTURE_KINDS, KIND_LABEL, sameKind } from '../domain/catalogue';
import { findInvalidObjectIds, fixtureZone, polylineLength, zoneArea, zoneAt } from '../domain/geometry';
import { layoutChecks, storeTypeAnswered } from '../domain/progress';
import type { FloorPlanObject, Provenance, Zone } from '../domain/types';
import { useEditor, type Selection, type Tool } from '../store/editorStore';
import { useProject } from '../store/projectStore';
import { GONDOLA_SIZES, gondolaVariant } from '../domain/gondola';
import { CATALOGUE } from '../domain/catalogue';
import { GondolaOptions } from './GondolaOptions';
import { StoreTypePicker } from '../components/StoreTypePicker';
import { PreviewSection, type PreviewItem } from './FixturePreview';
import { zoneAroundObjects, deleteSelection, duplicateSelection, alignDirection, alignPair, alignRowColumn, alignTargets, rotateSelected, patchObjects, patchPath, patchZone, resizeObjects, setFinish, setGondolaSize } from './actions';

const PROV: Record<Provenance, { label: string; tone: 'neutral' | 'warn' | 'accent' | 'ok' }> = {
  sample: { label: 'Seeded demo', tone: 'warn' },
  imported: { label: 'Imported', tone: 'accent' },
  inferred: { label: 'Inferred from 2D', tone: 'warn' },
  user: { label: 'User-created', tone: 'ok' },
};

/** One-click category picker (zones and fixture selections), with a box to name a new category on the spot. */
function CategoryChips({ value, onPick, allowNone = true, newColor }: { value: string | null; onPick: (id: string | null) => void; allowNone?: boolean; newColor?: string }) {
  // Only the designer's own categories; a built-in one (e.g. the sample's Skincare) shows only if it is the one assigned.
  const cats = useProject((s) => s.project.context.categories).filter((c) => !c.builtIn || c.id === value);
  const [name, setName] = useState('');
  const add = () => {
    const id = useProject.getState().addCategoryNamed(name, newColor);
    if (id) onPick(id);
    setName('');
  };
  const chip = (id: string | null, label: string, color: string) => (
    <button key={id ?? 'none'} onClick={() => onPick(id)} className={cx('flex items-center gap-1.5 rounded-full border px-2 py-1 text-[11.5px]', value === id ? 'border-accent bg-accent-soft text-accent-ink' : 'border-line text-ink-2 hover:bg-sunken')}>
      <Swatch color={color} /> {label}
    </button>
  );
  return (
    <div>
      <div className="flex flex-wrap gap-1">
        {cats.map((c) => chip(c.id, c.name, c.color))}
        {allowNone && chip(null, 'Unassigned', '#cfd5de')}
      </div>
      <div className="mt-1.5 flex gap-1">
        <Input value={name} placeholder={cats.length ? 'New category…' : 'Name a category, e.g. Running shoes'} aria-label="New category name"
          onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add(); }} />
        <Button size="sm" disabled={!name.trim()} onClick={add}>Add</Button>
      </div>
    </div>
  );
}

/** The Design page's category-zoning prompt (nothing selected): what to do, and every zone's category at a glance. */
function CategoryZoning() {
  const project = useProject((s) => s.project);
  const fp = project.floorPlan;
  const cats = project.context.categories;
  const unusedBuiltIns = cats.filter((c) => c.builtIn && !fp.zones.some((z) => z.categoryId === c.id));
  const done = fp.zones.length > 0 && fp.zones.every((z) => z.categoryId) && cats.length > 0 && cats.every((c) => fp.zones.some((z) => z.categoryId === c.id));
  return (
    <div className={cx('mx-3 my-3 rounded-xl border px-3 py-3', done ? 'border-ok/40 bg-ok-soft/40' : 'border-accent/40 bg-accent-soft/40')}>
      <div className="flex items-center gap-2 text-[13px] font-semibold text-ink">Category zoning {done ? <Badge tone="ok">Done</Badge> : <Badge tone="warn">To do</Badge>}</div>
      <p className="mt-1 text-[11.5px] leading-snug text-ink-2">Tell the simulation what is sold where. Shoppers only visit fixtures inside a zone with a category.</p>
      <div className="mt-2">
        <div className="mb-1 flex items-center gap-1.5 text-[11.5px] font-semibold text-ink">What type of store are you designing for? {storeTypeAnswered(project.context) ? <Badge tone="ok">Answered</Badge> : <Badge tone="warn">Required</Badge>}</div>
        <StoreTypePicker />
      </div>
      <ol className="mt-2 list-decimal space-y-0.5 pl-4 text-[11.5px] leading-snug text-ink-2">
        <li>Draw a zone over an area of the store.</li>
        <li>In the panel that opens, type its category (or pick one you already named).</li>
        <li>Repeat until every area has a zone.</li>
      </ol>
      <Button size="sm" variant="primary" className="mt-2 w-full" onClick={() => useEditor.getState().setTool('zone')}>Draw a zone (Z)</Button>
      {fp.zones.length > 0 && (
        <ul className="mt-2.5 space-y-0.5 text-[11.5px]">
          {fp.zones.map((z) => {
            const c = cats.find((q) => q.id === z.categoryId);
            return (
              <li key={z.id}>
                <button className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left hover:bg-sunken" onClick={() => useEditor.getState().select({ kind: 'zone', ids: [z.id] })}>
                  <Swatch color={c?.color ?? z.color ?? '#cfd5de'} />
                  <span className="min-w-0 flex-1 truncate text-ink-2">{z.name}</span>
                  <span className={c ? 'text-mute' : 'text-warn'}>{c ? c.name : 'No category'}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {unusedBuiltIns.length > 0 && (
        <div className="mt-2.5 rounded-lg bg-warn-soft px-2 py-1.5 text-[11px] leading-snug text-warn">
          Built-in categories with no zone: {unusedBuiltIns.map((c) => c.name).join(', ')}. They still count in the simulation.
          <Button size="sm" className="mt-1 w-full" onClick={() => useProject.getState().removeUnusedBuiltIns()}>Remove them</Button>
        </div>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="border-b border-line px-4 py-3.5">
      <div className="mb-2.5 text-[10px] font-semibold uppercase tracking-wider text-faint">{title}</div>
      {children}
    </div>
  );
}

/** The shared value of a size field, or null when the items differ (shown as "Mixed"). */
export function commonValue(objs: FloorPlanObject[], key: 'width' | 'depth' | 'height'): number | null {
  const v = objs[0]?.[key];
  return objs.every((o) => o[key] === v) ? v : null;
}

/** One table row of the type panel; only unlocked rows have editable X and Y. */
export function typeRows(objs: FloorPlanObject[], zones: Zone[]) {
  return objs.map((o) => ({
    id: o.id, name: o.name, x: o.x, y: o.y, editable: !o.locked,
    size: `${o.width.toFixed(1)} × ${o.depth.toFixed(1)} × ${o.height.toFixed(1)}`,
    rotation: Math.round(o.rotation), zone: zoneAt(o, zones)?.name ?? '—',
  }));
}


function TypePanel({ objs }: { objs: FloorPlanObject[] }) {
  const zones = useProject((s) => s.project.floorPlan.zones);
  const [skipped, setSkipped] = useState(0);
  const kind = objs[0].kind;
  const wall = kind === 'wall';
  const ids = objs.map((o) => o.id);
  const shared = (key: 'width' | 'depth' | 'height', label: string, min: number, max?: number) => {
    const v = commonValue(objs, key);
    return (
      <Field label={label} hint={v === null ? 'Mixed' : undefined}>
        <NumberInput value={v ?? NaN} min={min} max={max} suffix="m" onChange={(n) => setSkipped(resizeObjects(ids, { [key]: n }).skipped)} />
      </Field>
    );
  };
  return (
    <>
      <Section title="Items">
        <div className="-mx-1 overflow-x-auto">
          <table className="tnum w-full min-w-[400px] text-[11px]">
            <thead>
              <tr className="text-left text-faint">
                <th className="px-1 font-medium">Name</th><th className="px-1 font-medium">X</th><th className="px-1 font-medium">Y</th>
                <th className="px-1 font-medium">W × D × H</th><th className="px-1 font-medium">Rot</th><th className="px-1 font-medium">Zone</th>
              </tr>
            </thead>
            <tbody>
              {typeRows(objs, zones).map((r) => (
                <tr key={r.id} className="border-t border-line">
                  <td className="max-w-[84px] truncate px-1 py-1"><button className="text-left text-accent-ink hover:underline" onClick={() => useEditor.getState().select({ kind: 'object', ids: [r.id] })}>{r.name}</button></td>
                  {r.editable ? (['x', 'y'] as const).map((k) => (
                    <td key={k} className="min-w-[54px] px-1"><NumberInput className="[&_input]:h-6 [&_input]:px-1 [&_input]:text-[11px]" decimals={1} value={r[k]} onChange={(v) => patchObjects([r.id], { [k]: v })} /></td>
                  )) : (
                    <td colSpan={2} className="whitespace-nowrap px-1 text-mute"><Lock size={11} className="mr-1 inline" />{r.x.toFixed(1)}, {r.y.toFixed(1)}</td>
                  )}
                  <td className="whitespace-nowrap px-1">{r.size}</td><td className="px-1">{r.rotation}°</td><td className="whitespace-nowrap px-1">{r.zone}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
      <Section title="Shared size">
        <div className="grid grid-cols-2 gap-2">
          {shared('width', wall ? 'Length' : 'Width', 0.05)}
          {shared('depth', wall ? 'Thickness' : 'Depth', 0.05)}
          {shared('height', 'Height', 0.1, 10)}
        </div>
        {skipped > 0 && <p className="mt-2 text-[11px] text-mute">{skipped} locked item{skipped > 1 ? 's' : ''} skipped</p>}
      </Section>
    </>
  );
}

const PREVIEW_KINDS = ['shelf', 'gondola', 'fixture', 'table', 'counter'];

/** What the preview card shows: the item being placed, else the one selected fixture, else nothing (D5). */
export function previewItem(tool: Tool, selection: Selection, objects: FloorPlanObject[], pick: { size: keyof typeof GONDOLA_SIZES; finish: NonNullable<FloorPlanObject['finish']> }): PreviewItem | null {
  if (tool === 'gondola') return { kind: 'gondola', ...GONDOLA_SIZES[pick.size], rotation: 0, finish: pick.finish };
  if (tool === 'shelf' || tool === 'table') {
    const c = CATALOGUE[tool];
    return { kind: tool, width: c.width, depth: c.depth, height: c.height, rotation: 0 };
  }
  const o = selection.kind === 'object' && selection.ids.length === 1 ? objects.find((q) => q.id === selection.ids[0]) : undefined;
  return o && PREVIEW_KINDS.includes(o.kind) ? o : null;
}

/** The one preview mount; each Inspector state renders it first. */
function PreviewSlot() {
  const tool = useEditor((s) => s.tool);
  const selection = useEditor((s) => s.selection);
  const pick = useEditor((s) => s.gondolaPick);
  const catColours = useEditor((s) => s.layers.categoryColours);
  const fp = useProject((s) => s.project.floorPlan);
  const cats = useProject((s) => s.project.context.categories);
  const o = previewItem(tool, selection, fp.objects, pick);
  // only a placed item (from the store, it has an id) takes its zone colour; the placing preview stays plain grey (G2)
  const catId = catColours && o && 'id' in o ? fixtureZone(o as FloorPlanObject, fp.zones)?.categoryId : undefined;
  return <PreviewSection o={o} tint={cats.find((c) => c.id === catId)?.color} />;
}

/** One panel shell, so the preview canvas stays mounted while the selection changes (no WebGL context churn). */
export function Inspector({ mobileOpen = false }: { mobileOpen?: boolean }) {
  return (
    <aside data-mobile-open={mobileOpen} className="editor-inspector soft-sidebar my-2 ml-1 mr-2 h-[calc(100%-1rem)] w-[290px] shrink-0 overflow-y-auto rounded-[18px]">
      <PreviewSlot />
      <InspectorContent />
    </aside>
  );
}

function InspectorContent() {
  const project = useProject((s) => s.project);
  const fp = project.floorPlan;
  const cats = project.context.categories;
  const selection = useEditor((s) => s.selection);

  const header = (title: string, sub?: ReactNode) => (
    <div className="border-b border-line px-4 py-3">
      <div className="text-[13px] font-semibold">{title}</div>
      {sub && <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-mute">{sub}</div>}
    </div>
  );

  /* ---------- Nothing selected: floor-plan properties ---------- */
  if (!selection.ids.length) {
    const checks = layoutChecks(project);
    return (
      <>
        {header('Floor plan', <span>No selection</span>)}
        <CategoryZoning />
        <Section title="Dimensions">
          <div className="grid grid-cols-2 gap-2">
            <Field label="Width"><NumberInput value={fp.widthM} min={4} max={200} step={0.5} suffix="m" onChange={(v) => useProject.getState().resizePlan(v, fp.depthM)} /></Field>
            <Field label="Depth"><NumberInput value={fp.depthM} min={4} max={200} step={0.5} suffix="m" onChange={(v) => useProject.getState().resizePlan(fp.widthM, v)} /></Field>
            <Field label="Wall height" className="col-span-2" hint="Used for new walls and 3D extrusion (default 3.2 m).">
              <NumberInput value={fp.wallHeight} min={2} max={8} step={0.1} suffix="m" onChange={(v) => useProject.getState().patchFloorPlan({ wallHeight: v })} />
            </Field>
          </div>
        </Section>
        <Section title="Layout checks">
          <ul className="space-y-2">
            {checks.map((c) => (
              <li key={c.id} className="flex gap-2 text-[12px]">
                <span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${c.status === 'pass' ? 'bg-ok' : c.status === 'warn' ? 'bg-warn' : 'bg-bad'}`} />
                <span>
                  <span className="font-medium text-ink-2">{c.label}</span>
                  <span className="block text-[11px] text-mute">{c.detail}</span>
                </span>
              </li>
            ))}
          </ul>
        </Section>
        <Section title="Summary">
          <dl className="grid grid-cols-2 gap-y-1 text-[12px]">
            <dt className="text-mute">Objects</dt><dd className="tnum text-right">{fp.objects.length}</dd>
            <dt className="text-mute">Zones</dt><dd className="tnum text-right">{fp.zones.length}</dd>
            <dt className="text-mute">Walkpaths</dt><dd className="tnum text-right">{fp.walkpaths.length}</dd>
            <dt className="text-mute">Layout version</dt><dd className="tnum text-right">v{fp.layoutVersion}</dd>
          </dl>
        </Section>
        <div className="px-4 py-3 text-[11px] text-faint">Select an object, zone or walkpath on the canvas to edit its properties.</div>
      </>
    );
  }

  /* ---------- Zone ---------- */
  if (selection.kind === 'zone') {
    const z = fp.zones.find((q) => q.id === selection.ids[0]);
    if (!z) return null;
    const poly = !!z.polygon; // centre/size edits would not move a polygon
    const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const suggested = z.suggestedCategory && !z.categoryId ? cats.find((c) => new RegExp(`\\b${esc(c.name)}\\b`, 'i').test(z.suggestedCategory!)) : undefined;
    const inZone = fp.objects.filter((o) => o.visible && fixtureZone(o, fp.zones)?.id === z.id);
    const byKind = FIXTURE_KINDS.map((k) => [k, inZone.filter((o) => o.kind === k).length] as const).filter(([, n]) => n);
    return (
      <>
        {header(z.name, <Badge tone={z.categoryId ? 'accent' : 'warn'}>{z.categoryId ? 'Category zone' : 'No category yet'}</Badge>)}
        <Section title="Category zoning">
          <div className="space-y-2.5">
            {!storeTypeAnswered(project.context) && (
              <div className="rounded-lg border border-warn/40 bg-warn-soft/50 p-2">
                <div className="mb-1 flex items-center gap-1.5 text-[11.5px] font-semibold text-ink">What type of store are you designing for? <Badge tone="warn">Required</Badge></div>
                <StoreTypePicker />
              </div>
            )}
            <p className="text-[12.5px] font-medium leading-snug text-ink">What is sold in this zone?</p>
            <p className="-mt-1.5 text-[11px] leading-snug text-mute">Pick one of your categories, or type a new one (for example “Running shoes”). Fixtures standing in this zone take its category; shoppers only visit fixtures in a category zone.</p>
            <Field
              label="Category"
              hint={
                z.suggestedCategory && !z.categoryId ? (
                  <span className="flex items-center justify-between gap-2">
                    Suggested: {suggested?.name ?? z.suggestedCategory}
                    {suggested && <Button size="sm" onClick={() => patchZone(z.id, { categoryId: suggested.id })}>Accept</Button>}
                  </span>
                ) : undefined
              }
            >
              <CategoryChips newColor={z.color} value={z.categoryId} onPick={(id) => patchZone(z.id, { categoryId: id, ...(!z.categoryId && /^Zone \d+$/.test(z.name) && { name: useProject.getState().project.context.categories.find((c) => c.id === id)?.name ?? z.name }) })} />
            </Field>
            <Field label="Zone name"><Input value={z.name} onChange={(e) => patchZone(z.id, { name: e.target.value })} /></Field>
            <Field label="Description"><Input value={z.description ?? ''} placeholder="Notes about this zone" onChange={(e) => patchZone(z.id, { description: e.target.value })} /></Field>
          </div>
        </Section>
        <Section title="Geometry">
          <div className="grid grid-cols-2 gap-2">
            <Field label="Centre X"><NumberInput disabled={poly} value={z.x} suffix="m" onChange={(v) => patchZone(z.id, { x: v })} /></Field>
            <Field label="Centre Y"><NumberInput disabled={poly} value={z.y} suffix="m" onChange={(v) => patchZone(z.id, { y: v })} /></Field>
            <Field label="Width"><NumberInput disabled={poly} value={z.width} min={0.3} suffix="m" onChange={(v) => patchZone(z.id, { width: v })} /></Field>
            <Field label="Depth"><NumberInput disabled={poly} value={z.depth} min={0.3} suffix="m" onChange={(v) => patchZone(z.id, { depth: v })} /></Field>
          </div>
          <div className="mt-2 text-[11px] text-mute">Area {zoneArea(z).toFixed(1)} m²</div>
        </Section>
        <Section title="Contents">
          <dl className="grid grid-cols-2 gap-y-1 text-[12px]">
            <dt className="text-mute">Fixtures</dt><dd className="tnum text-right">{inZone.length}</dd>
            {byKind.map(([k, n]) => (
              <Fragment key={k}>
                <dt className="pl-2 text-[11px] text-faint">{KIND_LABEL[k]}</dt><dd className="tnum text-right text-[11px] text-faint">{n}</dd>
              </Fragment>
            ))}
          </dl>
        </Section>
        <Actions />
      </>
    );
  }

  /* ---------- Walkpath ---------- */
  if (selection.kind === 'path') {
    const w = fp.walkpaths.find((q) => q.id === selection.ids[0]);
    if (!w) return null;
    return (
      <>
        {header(w.name, <Badge tone="accent">Walkpath</Badge>)}
        <Section title="Behaviour">
          <div className="space-y-2.5">
            <Field label="Name"><Input value={w.name} onChange={(e) => patchPath(w.id, { name: e.target.value })} /></Field>
            <Field label="Mode" hint={w.mode === 'blocked' ? 'Hard obstacle — shoppers cannot cross it.' : w.mode === 'restricted' ? 'Strongly discouraged in route choice.' : 'Behavioural preference — shoppers favour but are not forced onto it.'}>
              <Select value={w.mode} onChange={(e) => patchPath(w.id, { mode: e.target.value as typeof w.mode })}>
                <option value="preferred">Preferred corridor</option>
                <option value="restricted">Restricted</option>
                <option value="blocked">Blocked</option>
              </Select>
            </Field>
            <Field label="Corridor width"><NumberInput value={w.width} min={0.6} max={6} step={0.1} suffix="m" onChange={(v) => patchPath(w.id, { width: v })} /></Field>
          </div>
        </Section>
        <Section title="Geometry">
          <dl className="grid grid-cols-2 gap-y-1 text-[12px]">
            <dt className="text-mute">Nodes</dt><dd className="tnum text-right">{w.nodes.length}</dd>
            <dt className="text-mute">Length</dt><dd className="tnum text-right">{polylineLength(w.nodes).toFixed(1)} m</dd>
          </dl>
          <Button className="mt-2.5 w-full" onClick={() => useEditor.getState().startExtend(w.id)}><Route size={13} /> Extend path</Button>
          <p className="mt-2 text-[11px] text-faint">Drag nodes to reshape. Double-click the line to add a node, or a node to remove it. Extend path adds nodes after the last one. To branch, start a new path on this one: it joins at that point.</p>
        </Section>
        <Actions />
      </>
    );
  }

  /* ---------- Objects (single or multi) ---------- */
  const objs = fp.objects.filter((o) => selection.ids.includes(o.id));
  if (!objs.length) return null;
  const single = objs.length === 1 ? objs[0] : null;
  const allLocked = objs.every((o) => o.locked);
  const allVisible = objs.every((o) => o.visible);
  const ids = objs.map((o) => o.id);
  const allInvalid = findInvalidObjectIds(fp.objects, fp.widthM, fp.depthM);
  const isInvalid = objs.some((o) => allInvalid.has(o.id));
  const merch = objs.filter((o) => FIXTURE_KINDS.includes(o.kind));
  const merchCats = [...new Set(merch.map((o) => fixtureZone(o, fp.zones)?.categoryId ?? null))];
  const locked = single?.locked ?? false;
  const kind = sameKind(objs);
  const turnable = objs.filter((o) => FIXTURE_KINDS.includes(o.kind));
  const turnOff = turnable.every((o) => o.locked);
  const rotateButtons = turnable.length ? (
    <div className="flex items-end gap-1">
      <IconButton disabled={turnOff} title="Rotate 45° anticlockwise (R)" onClick={() => rotateSelected(-45)}><RotateCcw size={15} /></IconButton>
      <IconButton disabled={turnOff} title="Rotate 45° clockwise (Shift+R)" onClick={() => rotateSelected(45)}><RotateCw size={15} /></IconButton>
    </div>
  ) : <div />;

  return (
    <>
      {header(
        single ? single.name : kind ? `${objs.length} ${KIND_LABEL[kind]} items` : `${objs.length} objects selected`,
        single ? (
          <>
            <Badge>{KIND_LABEL[single.kind]}</Badge>
            <Badge tone={PROV[single.provenance].tone}>{PROV[single.provenance].label}</Badge>
            {single.permanent && <Badge tone="neutral">Permanent</Badge>}
          </>
        ) : undefined,
      )}
      {isInvalid && (
        <div className="mx-4 mt-3 flex gap-2 rounded-md border border-bad/30 bg-bad-soft px-2.5 py-2 text-[11.5px] text-bad">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          Overlaps another solid object or extends outside the floor plan. Shoppers cannot path through this.
        </div>
      )}
      {merch.length > 0 && (
        <Section title="Category zoning">
          <p className="mb-1 text-[12.5px] font-medium leading-snug text-ink">Which category {merch.length === 1 ? 'is this fixture' : 'are these fixtures'} for?</p>
          <div className="mb-2 text-[11.5px] text-ink-2">
            {merchCats.length === 1 && merchCats[0] ? <>In <b>{cats.find((c) => c.id === merchCats[0])?.name ?? 'a zone'}</b>.</> : merchCats.length > 1 ? 'In different categories.' : <span className="text-warn">Not in a category zone, so shoppers ignore {merch.length === 1 ? 'it' : 'them'}.</span>}
            {' '}Assign to category:
          </div>
          <CategoryChips value={merchCats.length === 1 ? merchCats[0] : null} onPick={(id) => id && zoneAroundObjects(merch.map((o) => o.id), id)} allowNone={false} />
          <p className="mt-1.5 text-[10.5px] text-faint">Draws a zone just around the selection. Select several fixtures (drag a box or Shift-click) to give a whole area one category.</p>
        </Section>
      )}
      {single && (
        <>
          <Section title="Identity">
            <Field label="Name"><Input value={single.name} onChange={(e) => patchObjects(ids, { name: e.target.value })} /></Field>
          </Section>
          <Section title="Transform">
            <div className="grid grid-cols-2 gap-2">
              <Field label="X"><NumberInput disabled={locked} value={single.x} suffix="m" onChange={(v) => patchObjects(ids, { x: v })} /></Field>
              <Field label="Y"><NumberInput disabled={locked} value={single.y} suffix="m" onChange={(v) => patchObjects(ids, { y: v })} /></Field>
              <Field label="Rotation"><NumberInput disabled={locked} value={single.rotation} step={5} suffix="°" decimals={1} onChange={(v) => patchObjects(ids, { rotation: ((v % 360) + 360) % 360 })} /></Field>
              {rotateButtons}
              <Field label={single.kind === 'wall' ? 'Length' : 'Width'}><NumberInput disabled={locked} value={single.width} min={0.05} suffix="m" onChange={(v) => patchObjects(ids, { width: v })} /></Field>
              <Field label={single.kind === 'wall' ? 'Thickness' : 'Depth'}><NumberInput disabled={locked} value={single.depth} min={0.05} suffix="m" onChange={(v) => patchObjects(ids, { depth: v })} /></Field>
              <Field label="Height"><NumberInput disabled={locked} value={single.height} min={0.1} max={10} suffix="m" onChange={(v) => patchObjects(ids, { height: v })} /></Field>
            </div>
            {locked && <p className="mt-2 text-[11px] text-mute">Locked — unlock to edit transform.</p>}
          </Section>
          {FIXTURE_KINDS.includes(single.kind) && (
            <Section title="Observed attractiveness">
              <Field label="Multiplier" hint="Fill only from observed data (e.g. this fixture's stop rate ÷ the store average). Default 1. Used only when the scenario turns fixture attractiveness on.">
                <NumberInput value={single.attractiveness ?? 1} min={0} max={5} step={0.05} decimals={2} suffix="×" onChange={(v) => patchObjects(ids, { attractiveness: v })} />
              </Field>
            </Section>
          )}
        </>
      )}
      {kind && <TypePanel key={ids.join(",")} objs={objs} />}
      {objs.length > 0 && objs.every((o) => o.kind === 'gondola') && (
        <Section title="Gondola">
          <GondolaOptions value={gondolaVariant(objs[0])} onChange={(c) => ('size' in c ? setGondolaSize(ids, c.size) : setFinish(ids, c.finish))} />
        </Section>
      )}
      {!single && turnable.length > 0 && <Section title="Rotate">{rotateButtons}</Section>}
      {alignTargets(selection, fp.objects) && (() => {
        const sel = selection.ids.map((id) => fp.objects.find((o) => o.id === id)!); // selection order: first is the anchor
        const two = sel.length === 2;
        const off = two && !!sel[1].locked;
        const lockedN = sel.slice(1).filter((o) => o.locked).length;
        return (
          <Section title="Align">
            <div className={two ? 'grid grid-cols-2 gap-2' : 'grid gap-2'}>
              {two && <Button disabled={off} onClick={() => alignPair('side')}>Side by side</Button>}
              {two && <Button disabled={off} onClick={() => alignPair('back')}>Back to back</Button>}
              <Button className={two ? 'col-span-2' : undefined} onClick={alignRowColumn}>{alignDirection(sel[0], sel[1]) === 'row' ? 'Align in row' : 'Align in column'}</Button>
            </div>
            <p className="mt-2 text-[11px] text-mute">{off ? 'The second item is locked — unlock it to align.' : lockedN ? `${lockedN} locked item${lockedN > 1 ? 's' : ''} will stay put.` : 'The first selected stays put; the others move to it.'}</p>
          </Section>
        );
      })()}
      <Section title="State">
        <div className="grid grid-cols-2 gap-2">
          <Button onClick={() => patchObjects(ids, { locked: !allLocked })}>
            {allLocked ? <Unlock size={13} /> : <Lock size={13} />} {allLocked ? 'Unlock' : 'Lock'}
          </Button>
          <Button onClick={() => patchObjects(ids, { visible: !allVisible })}>
            {allVisible ? <EyeOff size={13} /> : <Eye size={13} />} {allVisible ? 'Hide' : 'Show'}
          </Button>
        </div>
        {objs.some((o) => o.permanent) && <p className="mt-2 text-[11px] text-faint">Permanent architecture is locked by default to prevent accidental moves.</p>}
      </Section>
      <Actions disableDelete={objs.every((o) => o.locked)} />
    </>
  );
}

function Actions({ disableDelete }: { disableDelete?: boolean }) {
  return (
    <div className="grid grid-cols-2 gap-2 px-4 py-3.5">
      <Button onClick={duplicateSelection}><Copy size={13} /> Duplicate</Button>
      <Button variant="danger" disabled={disableDelete} title={disableDelete ? 'Unlock to delete' : 'Delete (Del)'} onClick={deleteSelection}><Trash2 size={13} /> Delete</Button>
    </div>
  );
}
