import { Canvas, useFrame } from '@react-three/fiber';
import { Line, OrbitControls, PerspectiveCamera } from '@react-three/drei';
import { Hand, Minus, Plus, RotateCcw, Rotate3d } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { CanvasTexture, DoubleSide, MOUSE, Shape, SRGBColorSpace, TOUCH, Vector2, type Group, type Material, type Mesh } from 'three';
import { rad } from '../domain/geometry';
import type { Category, FloorPlan, FloorPlanObject, Zone } from '../domain/types';
import { ISO_FOV, setWallFade } from '../editor/Scene3D';
import { cx } from '../components/ui';
import { SEE_THROUGH, SimStore } from '../simulation/Sim3D';
import type { FixtureRow } from './insight';
import { FOCUS, PICK, zoneRing, type ZoneFocus } from './ShopperMap';

/** Fixture colour on the floor-heat layers: plain, so the floor reads. */
const PLAIN = '#d6d8dd';

/** The smooth heat image (the same one the 2D map draws) laid on the floor. */
function FloorHeat({ canvas, width, depth }: { canvas: HTMLCanvasElement; width: number; depth: number }) {
  const texture = useMemo(() => {
    const t = new CanvasTexture(canvas);
    t.colorSpace = SRGBColorSpace;
    return t;
  }, [canvas]);
  useEffect(() => () => texture.dispose(), [texture]);
  // Image row 0 is plan y = 0; the plane is rotated −90° about X, so the texture's top edge lies at world z = 0.
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[width / 2, 0.012, depth / 2]}>
      <planeGeometry args={[width, depth]} />
      <meshBasicMaterial map={texture} transparent depthWrite={false} />
    </mesh>
  );
}

/** Zone outlines just above the floor heat, in each zone's category colour, so the zoning stays readable. */
function ZoneLines({ fp, cats }: { fp: FloorPlan; cats: Category[] }) {
  const col = new Map(cats.map((c) => [c.id, c.color]));
  return (
    <>
      {fp.zones.map((z) => {
        const ring = z.polygon?.length
          ? z.polygon
          : [
              { x: z.x - z.width / 2, y: z.y - z.depth / 2 },
              { x: z.x + z.width / 2, y: z.y - z.depth / 2 },
              { x: z.x + z.width / 2, y: z.y + z.depth / 2 },
              { x: z.x - z.width / 2, y: z.y + z.depth / 2 },
            ];
        const points = [...ring, ring[0]].map((q) => [q.x, 0.02, q.y] as [number, number, number]);
        return <Line key={z.id} points={points} color={(z.categoryId && col.get(z.categoryId)) || '#8a93a1'} lineWidth={2} dashed dashSize={0.3} gapSize={0.18} />;
      })}
    </>
  );
}

/** The focused zone(s): a light floor wash and a thick dark outline, so it is clear where to look. */
function FocusZones({ focus }: { focus: ZoneFocus }) {
  return (
    <>
      {focus.zones.map((z) => {
        const ring = zoneRing(z);
        // The shape lies in the XY plane; turned −90° about X, its y becomes −z, so plan y is negated here.
        const shape = new Shape(ring.map((q) => new Vector2(q.x, -q.y)));
        return (
          <group key={z.id}>
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.025, 0]}>
              <shapeGeometry args={[shape]} />
              <meshBasicMaterial color="#ffffff" transparent opacity={0.35} depthWrite={false} side={DoubleSide} />
            </mesh>
            <Line points={[...ring, ring[0]].map((q) => [q.x, 0.04, q.y] as [number, number, number])} color={FOCUS} lineWidth={4} />
          </group>
        );
      })}
    </>
  );
}

/** One pulse cycle, seconds; the same beat as the 2D map's pulse. */
const PULSE_SEC = 1.6;
const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Phase of the pulse, 0 → 1 each cycle (0 with reduced motion: a still ring). */
const pulsePhase = (t: number) => (reducedMotion() ? 0.35 : (t % PULSE_SEC) / PULSE_SEC);

/** A changed zone: a pink floor wash and its outline swelling outward and fading, over and over. */
function PulseZone({ z }: { z: Zone }) {
  const ring = useMemo(() => zoneRing(z), [z]);
  const cx = ring.reduce((s, q) => s + q.x, 0) / ring.length;
  const cy = ring.reduce((s, q) => s + q.y, 0) / ring.length;
  const local = [...ring, ring[0]].map((q) => [q.x - cx, 0, q.y - cy] as [number, number, number]);
  const shape = useMemo(() => new Shape(ring.map((q) => new Vector2(q.x, -q.y))), [ring]);
  const grow = useRef<Group>(null);
  const line = useRef<{ material: Material & { opacity: number } } | null>(null);
  useFrame(({ clock }) => {
    const k = pulsePhase(clock.elapsedTime);
    grow.current?.scale.set(1 + 0.22 * k, 1, 1 + 0.22 * k);
    if (line.current) line.current.material.opacity = 1 - k;
  });
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.03, 0]}>
        <shapeGeometry args={[shape]} />
        <meshBasicMaterial color={PICK} transparent opacity={0.16} depthWrite={false} side={DoubleSide} />
      </mesh>
      <Line points={local.map(([x, , z2]) => [x + cx, 0.05, z2 + cy] as [number, number, number])} color={PICK} lineWidth={2.5} />
      <group ref={grow} position={[cx, 0.06, cy]}>
        <Line ref={line as never} points={local} color={PICK} lineWidth={4} transparent />
      </group>
    </group>
  );
}

/** A changed fixture: a pink box round it that swells and fades, over and over. */
function PulseBox({ o }: { o: FloorPlanObject }) {
  const h = Math.max(0.2, o.height);
  const args: [number, number, number] = [o.width + 0.15, h + 0.15, o.depth + 0.15];
  const wave = useRef<Mesh>(null);
  useFrame(({ clock }) => {
    const k = pulsePhase(clock.elapsedTime);
    const m = wave.current;
    if (!m) return;
    m.scale.setScalar(1 + 0.35 * k);
    (m.material as Material & { opacity: number }).opacity = 0.4 * (1 - k);
  });
  return (
    <group position={[o.x, h / 2, o.y]} rotation={[0, -rad(o.rotation), 0]}>
      <mesh>
        <boxGeometry args={args} />
        <meshBasicMaterial color={PICK} wireframe />
      </mesh>
      <mesh ref={wave}>
        <boxGeometry args={args} />
        <meshBasicMaterial color={PICK} transparent opacity={0.4} depthWrite={false} />
      </mesh>
    </group>
  );
}

/** Pulses on every changed fixture and zone (by id), as on the 2D map. */
function PulseItems({ fp, ids }: { fp: FloorPlan; ids: readonly string[] }) {
  const set = new Set(ids);
  return (
    <>
      {fp.zones.filter((z) => set.has(z.id)).map((z) => <PulseZone key={z.id} z={z} />)}
      {fp.objects.filter((o) => set.has(o.id)).map((o) => <PulseBox key={o.id} o={o} />)}
    </>
  );
}

/** Outline round the selected fixture. */
function SelectBox({ o }: { o: FloorPlanObject }) {
  const args: [number, number, number] = [o.width + 0.12, Math.max(0.2, o.height) + 0.12, o.depth + 0.12];
  return (
    <group position={[o.x, o.height / 2, o.y]} rotation={[0, -rad(o.rotation), 0]}>
      <mesh>
        <boxGeometry args={args} />
        <meshBasicMaterial color={PICK} transparent opacity={0.22} depthWrite={false} />
      </mesh>
      <mesh>
        <boxGeometry args={args} />
        <meshBasicMaterial color={PICK} wireframe />
      </mesh>
    </group>
  );
}

/** Invisible box over a fixture, so a click picks it on the floor-heat layers too. */
function HitBox({ o, onPick, onHover }: { o: FloorPlanObject; onPick: () => void; onHover: (on: boolean) => void }) {
  return (
    <mesh
      position={[o.x, o.height / 2, o.y]}
      rotation={[0, -rad(o.rotation), 0]}
      onClick={(e) => (e.stopPropagation(), onPick())}
      onPointerOver={(e) => (e.stopPropagation(), onHover(true))}
      onPointerOut={() => onHover(false)}
    >
      <boxGeometry args={[o.width, Math.max(0.2, o.height), o.depth]} />
      <meshBasicMaterial transparent opacity={0} depthWrite={false} />
    </mesh>
  );
}

/**
 * The analysis map in 3D: the store as in Simulation, with walls see-through. On "Seen by" each fixture is painted
 * by the share of shoppers who walk past it, as on the 2D map; on the other layers the heat is painted on the floor
 * and fixtures are plain. Clicking a fixture selects it, as on the 2D map.
 */
export function ShopperMap3D({ fp, cats, rows, colors, heat, selectedId, onSelect, onHover, focus, pulseIds }: {
  fp: FloorPlan;
  cats: Category[];
  rows: FixtureRow[];
  /** Exposure layer: per fixture id, its colour on the ramp. */
  colors: Map<string, string> | null;
  heat: { canvas: HTMLCanvasElement; width: number; depth: number } | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
  focus: ZoneFocus | null;
  /** Fixtures and zones to pulse (e.g. what a new layout changed). */
  pulseIds?: readonly string[];
}) {
  useEffect(() => {
    setWallFade(SEE_THROUGH);
    return () => setWallFade(1);
  }, []);
  const byId = useMemo(() => new Map(fp.objects.map((o) => [o.id, o])), [fp.objects]);
  const W = fp.widthM;
  const D = fp.depthM;
  const span = Math.max(W, D);
  const tint = useMemo(() => new Map(rows.map((x) => [x.id, colors?.get(x.id) ?? PLAIN])), [rows, colors]);
  const sel = selectedId ? byId.get(selectedId) : undefined;
  // Left drag turns the view, or moves it (pan) in "Move" mode; right drag always moves, scroll zooms. Moving slides
  // along the floor, so dragging up and down travels through the store instead of lifting off it.
  const [mode, setMode] = useState<'turn' | 'move'>('turn');
  const [viewKey, setViewKey] = useState(0);
  const controls = useRef<ComponentRef<typeof OrbitControls>>(null);
  const zoom = (f: number) => {
    const c = controls.current;
    if (!c) return;
    const cam = c.object;
    cam.position.sub(c.target).multiplyScalar(f).add(c.target);
    c.update();
  };
  const btn = 'grid h-8 w-8 place-items-center rounded-full text-ink-2 hover:bg-sunken';
  return (
    <div className="relative h-full w-full">
    <Canvas key={viewKey} shadows="soft" flat dpr={[1, 2]} gl={{ antialias: true }} style={{ background: '#f4f4f1' }} onPointerMissed={() => onHover(null)}>
      <PerspectiveCamera makeDefault fov={ISO_FOV} near={0.1} far={600} position={[W / 2 + span * 0.55, span * 0.85, D / 2 + span * 0.95]} />
      <OrbitControls
        ref={controls}
        makeDefault
        enableDamping
        dampingFactor={0.12}
        screenSpacePanning={false}
        panSpeed={1.2}
        keyPanSpeed={20}
        mouseButtons={mode === 'move' ? { LEFT: MOUSE.PAN, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.ROTATE } : { LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN }}
        touches={mode === 'move' ? { ONE: TOUCH.PAN, TWO: TOUCH.DOLLY_ROTATE } : { ONE: TOUCH.ROTATE, TWO: TOUCH.DOLLY_PAN }}
        maxPolarAngle={Math.PI / 2.05}
        minDistance={1}
        maxDistance={span * 4}
        target={[W / 2, 0, D / 2]}
      />
      <SimStore fp={fp} cats={cats} tint={tint} />
      {heat && <FloorHeat {...heat} />}
      {heat && <ZoneLines fp={fp} cats={cats} />}
      {rows.map((x) => {
        const o = byId.get(x.id);
        if (!o) return null;
        const pick = () => onSelect(x.id);
        const hover = (on: boolean) => onHover(on ? x.id : null);
        return <HitBox key={x.id} o={o} onPick={pick} onHover={hover} />;
      })}
      {focus && <FocusZones focus={focus} />}
      {pulseIds?.length ? <PulseItems fp={fp} ids={pulseIds} /> : null}
      {sel && <SelectBox o={sel} />}
    </Canvas>
      {/* View controls: turn or move with the mouse, zoom in and out, back to the starting view */}
      <div className="absolute bottom-3 right-3 z-10 flex items-center gap-0.5 rounded-full bg-panel/90 p-1 shadow-sm backdrop-blur">
        <button type="button" className={cx(btn, mode === 'turn' && 'bg-ink text-white hover:bg-ink')} onClick={() => setMode('turn')} title="Drag to turn the view" aria-pressed={mode === 'turn'}><Rotate3d size={15} /></button>
        <button type="button" className={cx(btn, mode === 'move' && 'bg-ink text-white hover:bg-ink')} onClick={() => setMode('move')} title="Drag to move around the store (up, down, sideways)" aria-pressed={mode === 'move'}><Hand size={15} /></button>
        <span className="mx-1 h-5 w-px bg-line" aria-hidden />
        <button type="button" className={btn} onClick={() => zoom(0.8)} title="Zoom in"><Plus size={15} /></button>
        <button type="button" className={btn} onClick={() => zoom(1.25)} title="Zoom out"><Minus size={15} /></button>
        <button type="button" className={btn} onClick={() => setViewKey((k) => k + 1)} title="Back to the starting view"><RotateCcw size={15} /></button>
      </div>
    </div>
  );
}
