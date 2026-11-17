import { AlertTriangle, Copy, Eye, EyeOff, Lock, Route, Trash2, Unlock } from 'lucide-react';
import { Fragment, type ReactNode } from 'react';
import { Badge, Button, Field, Input, NumberInput, Select } from '../components/ui';
import { FIXTURE_KINDS, KIND_LABEL } from '../domain/catalogue';
import { findInvalidObjectIds, fixtureZone, polylineLength, zoneArea } from '../domain/geometry';
import { layoutChecks } from '../domain/progress';
import type { Provenance } from '../domain/types';
import { useEditor } from '../store/editorStore';
import { useProject } from '../store/projectStore';
import { deleteSelection, duplicateSelection, patchObjects, patchPath, patchZone } from './actions';

const PROV: Record<Provenance, { label: string; tone: 'neutral' | 'warn' | 'accent' | 'ok' }> = {
  sample: { label: 'Seeded demo', tone: 'warn' },
  imported: { label: 'Imported', tone: 'accent' },
  inferred: { label: 'Inferred from 2D', tone: 'warn' },
  user: { label: 'User-created', tone: 'ok' },
};

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="border-b border-line px-4 py-3.5">
      <div className="mb-2.5 text-[10px] font-semibold uppercase tracking-wider text-faint">{title}</div>
      {children}
    </div>
  );
}

export function Inspector({ mobileOpen = false }: { mobileOpen?: boolean }) {
  const project = useProject((s) => s.project);
  const fp = project.floorPlan;
  const cats = project.context.categories;
  const selection = useEditor((s) => s.selection);
  const view = useEditor((s) => s.view);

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
      <aside data-mobile-open={mobileOpen} className="editor-inspector soft-sidebar my-2 ml-1 mr-2 h-[calc(100%-1rem)] w-[290px] shrink-0 overflow-y-auto rounded-[18px]">
        {header('Floor plan', <span>No selection</span>)}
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
      </aside>
    );
  }

  /* ---------- Zone ---------- */
  if (selection.kind === 'zone') {
    const z = fp.zones.find((q) => q.id === selection.ids[0]);
    if (!z) return null;
    const ro = view === '3d'; // zones are edited in 2D only
    const poly = !!z.polygon; // centre/size edits would not move a polygon
    const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const suggested = z.suggestedCategory && !z.categoryId ? cats.find((c) => new RegExp(`\\b${esc(c.name)}\\b`, 'i').test(z.suggestedCategory!)) : undefined;
    const inZone = fp.objects.filter((o) => o.visible && fixtureZone(o, fp.zones)?.id === z.id);
    const byKind = FIXTURE_KINDS.map((k) => [k, inZone.filter((o) => o.kind === k).length] as const).filter(([, n]) => n);
    return (
      <aside data-mobile-open={mobileOpen} className="editor-inspector soft-sidebar my-2 ml-1 mr-2 h-[calc(100%-1rem)] w-[290px] shrink-0 overflow-y-auto rounded-[18px]">
        {header(z.name, <Badge tone="accent">Category zone</Badge>)}
        <Section title="Identity">
          <div className="space-y-2.5">
            <Field label="Name"><Input disabled={ro} value={z.name} onChange={(e) => patchZone(z.id, { name: e.target.value })} /></Field>
            <Field
              label="Category"
              hint={
                z.suggestedCategory && !z.categoryId ? (
                  <span className="flex items-center justify-between gap-2">
                    Suggested: {suggested?.name ?? z.suggestedCategory}
                    {suggested && !ro && <Button size="sm" onClick={() => patchZone(z.id, { categoryId: suggested.id })}>Accept</Button>}
                  </span>
                ) : undefined
              }
            >
              <Select disabled={ro} value={z.categoryId ?? ''} onChange={(e) => patchZone(z.id, { categoryId: e.target.value || null })}>
                <option value="">Unassigned</option>
                {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </Field>
            <Field label="Description"><Input disabled={ro} value={z.description ?? ''} placeholder="Notes about this zone" onChange={(e) => patchZone(z.id, { description: e.target.value })} /></Field>
          </div>
        </Section>
        <Section title="Geometry">
          <div className="grid grid-cols-2 gap-2">
            <Field label="Centre X"><NumberInput disabled={ro || poly} value={z.x} suffix="m" onChange={(v) => patchZone(z.id, { x: v })} /></Field>
            <Field label="Centre Y"><NumberInput disabled={ro || poly} value={z.y} suffix="m" onChange={(v) => patchZone(z.id, { y: v })} /></Field>
            <Field label="Width"><NumberInput disabled={ro || poly} value={z.width} min={0.3} suffix="m" onChange={(v) => patchZone(z.id, { width: v })} /></Field>
            <Field label="Depth"><NumberInput disabled={ro || poly} value={z.depth} min={0.3} suffix="m" onChange={(v) => patchZone(z.id, { depth: v })} /></Field>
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
        {ro ? <div className="px-4 py-3 text-[11px] text-faint">Edit zones in 2D Plan.</div> : <Actions />}
      </aside>
    );
  }

  /* ---------- Walkpath ---------- */
  if (selection.kind === 'path') {
    const w = fp.walkpaths.find((q) => q.id === selection.ids[0]);
    if (!w) return null;
    return (
      <aside data-mobile-open={mobileOpen} className="editor-inspector soft-sidebar my-2 ml-1 mr-2 h-[calc(100%-1rem)] w-[290px] shrink-0 overflow-y-auto rounded-[18px]">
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
          <p className="mt-2 text-[11px] text-faint">Drag nodes to reshape. Double-click the line to add a node, or a node to remove it. Extend path adds nodes after the last one.</p>
        </Section>
        <Actions />
      </aside>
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
  const locked = single?.locked ?? false;

  return (
    <aside data-mobile-open={mobileOpen} className="editor-inspector soft-sidebar my-2 ml-1 mr-2 h-[calc(100%-1rem)] w-[290px] shrink-0 overflow-y-auto rounded-[18px]">
      {header(
        single ? single.name : `${objs.length} objects selected`,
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
              <div />
              <Field label={single.kind === 'wall' ? 'Length' : 'Width'}><NumberInput disabled={locked} value={single.width} min={0.05} suffix="m" onChange={(v) => patchObjects(ids, { width: v })} /></Field>
              <Field label={single.kind === 'wall' ? 'Thickness' : 'Depth'}><NumberInput disabled={locked} value={single.depth} min={0.05} suffix="m" onChange={(v) => patchObjects(ids, { depth: v })} /></Field>
              <Field label="Height"><NumberInput disabled={locked} value={single.height} min={0.1} max={10} suffix="m" onChange={(v) => patchObjects(ids, { height: v })} /></Field>
            </div>
            {locked && <p className="mt-2 text-[11px] text-mute">Locked — unlock to edit transform.</p>}
          </Section>
        </>
      )}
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
    </aside>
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
