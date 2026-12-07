import { Canvas } from '@react-three/fiber';
import { Line, OrbitControls, PerspectiveCamera } from '@react-three/drei';
import { useEffect, useMemo } from 'react';
import { CanvasTexture, DoubleSide, Shape, SRGBColorSpace, Vector2 } from 'three';
import { rad } from '../domain/geometry';
import type { Category, FloorPlan, FloorPlanObject } from '../domain/types';
import { ISO_FOV, setWallFade } from '../editor/Scene3D';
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
export function ShopperMap3D({ fp, cats, rows, colors, heat, selectedId, onSelect, onHover, focus }: {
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
  return (
    <Canvas shadows dpr={[1, 2]} gl={{ antialias: true }} style={{ background: '#e1dfdc' }} onPointerMissed={() => onHover(null)}>
      <PerspectiveCamera makeDefault fov={ISO_FOV} near={0.1} far={600} position={[W / 2 + span * 0.55, span * 0.85, D / 2 + span * 0.95]} />
      <OrbitControls makeDefault enableDamping dampingFactor={0.12} maxPolarAngle={Math.PI / 2.05} minDistance={2} maxDistance={140} target={[W / 2, 0, D / 2]} />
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
      {sel && <SelectBox o={sel} />}
    </Canvas>
  );
}
