import { isCheckoutZone } from '../domain/checkoutArea';
import { AlertTriangle, Check, Copy, X, Eye, EyeOff, Lock, Pencil, Route, RotateCcw, RotateCw, Trash2, Unlock } from 'lucide-react';
import { Fragment, useState, type ReactNode } from 'react';
import { Badge, Button, Field, IconButton, Input, NumberInput, Select, cx } from '../components/ui';
import { FIXTURE_KINDS, KIND_LABEL, sameKind } from '../domain/catalogue';
import { doorType, isDoorKind, type DoorKind } from '../domain/doorTypes';
import { findInvalidObjectIds, fixtureZone, polylineLength, zoneArea, zoneAt } from '../domain/geometry';
import { layoutChecks } from '../domain/progress';
import { estimateChecked } from '../domain/categoryEstimate';
import { DemandValue } from './StoreCategories';
import { openStep } from './flowState';
import type { FloorPlanObject, Provenance, Zone } from '../domain/types';
import { useEditor, type Selection, type Tool } from '../store/editorStore';
import { zoneUntold } from '../domain/zoneCategories';
import { pullLabel } from '../domain/categories';
import { useProject } from '../store/projectStore';
import { GONDOLA_SIZES, gondolaVariant } from '../domain/gondola';
import { CATALOGUE } from '../domain/catalogue';
import { GondolaOptions } from './GondolaOptions';
import { PreviewSection, type PreviewItem } from './FixturePreview';
import { zoneAroundObjects, deleteSelection, duplicateSelection, alignDirection, alignPair, alignRowColumn, alignTargets, rotateSelected, patchObjects, patchPath, patchZone, resizeObjects, setDoorType, setFinish, setGondolaSize } from './actions';
import { DoorTypePicker } from './DoorTypePicker';

const PROV: Record<Provenance, { label: string; tone: 'neutral' | 'warn' | 'accent' | 'ok' }> = {
  sample: { label: 'Seeded demo', tone: 'warn' },
  imported: { label: 'Imported', tone: 'accent' },
  inferred: { label: 'Inferred from 2D', tone: 'warn' },
  user: { label: 'User-created', tone: 'ok' },
};

/** Plan size and wall height: the Floor plan step of the Design page shows these. */
export function PlanSize() {
  const fp = useProject((s) => s.project.floorPlan);
  return (
    <div className="grid grid-cols-3 gap-2">
      <Field label="Width"><NumberInput value={fp.widthM} min={4} max={200} step={0.5} suffix="m" onChange={(v) => useProject.getState().resizePlan(v, fp.depthM)} /></Field>
      <Field label="Depth"><NumberInput value={fp.depthM} min={4} max={200} step={0.5} suffix="m" onChange={(v) => useProject.getState().resizePlan(fp.widthM, v)} /></Field>
      <Field label="Walls" hint="height"><NumberInput value={fp.wallHeight} min={2} max={8} step={0.1} suffix="m" onChange={(v) => useProject.getState().patchFloorPlan({ wallHeight: v })} /></Field>
    </div>
  );
}

/** The layout checks (entrance, boundary, zones, reach) as a short list; `only` limits it to some checks. */
export function LayoutCheckList({ only }: { only?: string[] }) {
  const project = useProject((s) => s.project);
  const checks = layoutChecks(project).filter((c) => !only || only.includes(c.id));
  return (
    <ul className="space-y-1.5">
      {checks.map((c) => (
        <li key={c.id} className="flex gap-2 text-[12px]">
          {c.status === 'pass'
            ? <Check size={13} strokeWidth={3} className="mt-0.5 shrink-0 text-ok" />
            : <AlertTriangle size={13} className={cx('mt-0.5 shrink-0', c.status === 'warn' ? 'text-warn' : 'text-bad')} />}
          <span className="min-w-0">
            <span className="font-medium text-ink">{c.label}</span>
            <span className="block text-[11.5px] leading-snug text-mute">{c.detail}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="border-b border-line px-4 py-3.5">
      <div className="mb-2.5 text-[10px] font-semibold uppercase tracking-wider text-label">{title}</div>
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
              <tr className="text-left text-label">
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

/**
 * One panel shell, so the preview canvas stays mounted while the selection changes (no WebGL context churn). On the
 * Design page it is shown only while something is selected or being placed; otherwise it folds away (still mounted)
 * and the plan takes the room.
 */
export function Inspector({ mobileOpen = false }: { mobileOpen?: boolean }) {
  const tool = useEditor((s) => s.tool);
  const selection = useEditor((s) => s.selection);
  const pick = useEditor((s) => s.gondolaPick);
  const objects = useProject((s) => s.project.floorPlan.objects);
  const shown = selection.ids.length > 0 || !!previewItem(tool, selection, objects, pick);
  return (
    <aside
      data-mobile-open={mobileOpen && shown}
      data-shown={shown}
      aria-label="Selection properties"
      aria-hidden={!shown}
      className={cx('editor-inspector soft-sidebar relative h-full shrink-0 overflow-y-auto rounded-[14px]', shown ? 'w-[290px]' : 'pointer-events-none w-0 border-0 opacity-0')}
    >
      {shown && (
        <button
          className="absolute right-2 top-2 z-10 rounded-md p-1 text-mute hover:bg-sunken hover:text-ink"
          title="Close (Esc)"
          aria-label="Close properties"
          onClick={() => { useEditor.getState().clearSelection(); useEditor.getState().setTool('select'); }}
        >
          <X size={15} />
        </button>
      )}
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

  const header = (title: ReactNode, sub?: ReactNode) => (
    <div className="border-b border-line py-3 pl-4 pr-10">
      <div className="text-[13px] font-semibold">{title}</div>
      {sub && <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-label">{sub}</div>}
    </div>
  );

  /* ---------- Nothing selected: only while placing (the preview above shows what) ---------- */
  if (!selection.ids.length) {
    return <div className="px-4 py-3 text-[12px] leading-snug text-ink-2">Click on the plan to place it. Press Esc to stop.</div>;
  }

  /* ---------- Zone ---------- */
  if (selection.kind === 'zone') {
    const z = fp.zones.find((q) => q.id === selection.ids[0]);
    if (!z) return null;
    const poly = !!z.polygon; // centre/size edits would not move a polygon
    const inZone = fp.objects.filter((o) => o.visible && fixtureZone(o, fp.zones)?.id === z.id);
    const byKind = FIXTURE_KINDS.map((k) => [k, inZone.filter((o) => o.kind === k).length] as const).filter(([, n]) => n);
    return (
      <>
        {header(
          // The zone's name is edited right here in the title (a label only: it never changes the simulation).
          <label className="group flex items-center gap-1.5">
            <input
              value={z.name}
              aria-label="Zone name"
              title="Click to rename this zone"
              onChange={(e) => patchZone(z.id, { name: e.target.value })}
              className="-mx-1 min-w-0 flex-1 rounded-md bg-transparent px-1 py-0.5 text-[13px] font-semibold text-ink outline-none hover:bg-sunken focus:bg-sunken focus:ring-1 focus:ring-accent/50"
            />
            <Pencil size={12} className="shrink-0 text-faint group-hover:text-mute" />
          </label>,
          (() => {
            const c = cats.find((q) => q.id === z.categoryId);
            if (isCheckoutZone(z)) return <Badge tone="neutral">Checkout area</Badge>;
            if (!c || zoneUntold(c)) return <Badge tone="warn">Name or describe it</Badge>;
            return (
              <>
                <span className="text-ink-2">Demand</span>
                <DemandValue cat={c} withLabel />
                <span className="text-ink-2">{pullLabel(c.weight)}</span>
                <button className="ml-auto font-medium text-accent-ink hover:underline" onClick={() => openStep('demand')}>{estimateChecked(project.context) ? 'Edit' : 'Review'}</button>
              </>
            );
          })(),
        )}
        <Section title="About this zone">
          <Field label="Description" hint="What is here, e.g. “new arrivals, new equipment”. The AI reads the zone’s name and this together to estimate demand.">
            <textarea
              className="soft-inset w-full rounded-lg px-2 py-1.5 text-[12px] leading-relaxed"
              rows={3}
              maxLength={600}
              value={z.description ?? ''}
              placeholder="What is sold or shown in this zone?"
              onChange={(e) => patchZone(z.id, { description: e.target.value })}
            />
          </Field>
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
                <dt className="pl-2 text-[11px] text-label">{KIND_LABEL[k]}</dt><dd className="tnum text-right text-[11px] text-label">{n}</dd>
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
          <p className="mt-2 text-[11px] text-label">Drag nodes to reshape. Double-click the line to add a node, or a node to remove it. Extend path adds nodes after the last one. To branch, start a new path on this one: it joins at that point.</p>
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
  const merchZones = [...new Map(merch.map((o) => { const z = fixtureZone(o, fp.zones) ?? null; return [z?.id ?? null, z] as const; })).values()];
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
        <Section title="Zone">
          <div className="mb-2 text-[11.5px] text-ink-2">
            {merchZones.length === 1 && merchZones[0] ? <>In <b>{merchZones[0].name}</b>.</> : merchZones.length > 1 ? 'In different zones.' : <span className="text-warn">Not in a zone, so shoppers ignore {merch.length === 1 ? 'it' : 'them'}.</span>}
          </div>
          {!(merchZones.length === 1 && merchZones[0]) && (
            <Button size="sm" className="w-full" onClick={() => zoneAroundObjects(merch.map((o) => o.id))}>Draw a zone around {merch.length === 1 ? 'it' : 'them'}</Button>
          )}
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
      {objs.length > 0 && objs.every((o) => isDoorKind(o.kind)) && (() => {
        const kinds = [...new Set(objs.map((o) => o.kind as DoorKind))];
        return (
          <Section title={objs.length > 1 ? 'Door type (all selected)' : 'Door type'}>
            <DoorTypePicker stacked value={kinds.length === 1 ? kinds[0] : null} onChange={(k) => setDoorType(ids, k)} />
            <p className="mt-1.5 text-[11px] leading-snug text-mute">{kinds.length === 1 ? doorType(kinds[0]).hint : 'Mixed types. Pick one to set them all.'}</p>
          </Section>
        );
      })()}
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
        {objs.some((o) => o.permanent) && <p className="mt-2 text-[11px] text-label">Permanent architecture is locked by default to prevent accidental moves.</p>}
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
