import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Edges, OrbitControls, PerspectiveCamera } from '@react-three/drei';
import { memo, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { CanvasTexture, Color, DoubleSide, MeshStandardMaterial, MOUSE, Object3D, Shape, Vector2, Vector3, type Group, type InstancedMesh, type Material, type Mesh } from 'three';
import { fixtureZone, rad } from '../domain/geometry';
import { boxOf, zoneBox } from '../domain/snap';
import { zoneLabelSpot } from '../domain/zoneLabel';
import { MISSIONS } from '../domain/missions';
import type { Category, FloorPlan, FloorPlanObject } from '../domain/types';
import { Body, FIXTURE_TINT_3D, Ink, ISO_FOV, isoPose, ModelLights, setWallFade, WALL_MAT, wallParts } from '../editor/Scene3D';
import { tintToward } from '../domain/gondola';
import type { AgentSnapshot } from '../sim/engine';
import { FIGURE, followPose, HeadingTracker, markerFor } from './sim3dMath';
import { eyePose, Walker } from '../editor/Walk3D';

export type SimCamera = 'iso' | 'top' | 'eye' | 'follow';

/** Product colour the editor uses for fixtures outside a categorised zone (Body tints only other colours). */
const NEUTRAL_PRODUCT = '#c4c9d1';
const MARKER_COLOR = { browsing: new Color('#1d2129'), impulse: new Color('#e0a23a') };
/** Wall opacity when "see-through walls" is on. */
export const SEE_THROUGH = 0.28;

/* ------------------------------------------------------------------ */
/* Static store: read-only, built from the editor's own pieces         */
/* ------------------------------------------------------------------ */

function StaticWall({ o, openings }: { o: FloorPlanObject; openings: FloorPlanObject[] }) {
  const parts = wallParts(o, openings);
  return (
    <group position={[o.x, 0, o.y]} rotation={[0, -rad(o.rotation), 0]}>
      {parts.map((p, i) => (
        <mesh key={i} position={[(p.a + p.b) / 2, (p.y0 + p.y1) / 2, 0]} castShadow receiveShadow material={WALL_MAT}>
          <boxGeometry args={[p.b - p.a, p.y1 - p.y0, o.depth]} />
          <Ink />
        </mesh>
      ))}
    </group>
  );
}

/** One shared material per tint colour (and per shading: smooth, or flat for meshes saved without normals). */
const TINTS = new Map<string, MeshStandardMaterial>();
const tintMat = (c: string, flat: boolean) => {
  const key = `${c}|${flat ? 'flat' : 'smooth'}`;
  let m = TINTS.get(key);
  // Imported models often have no normals; a lit material then renders black. Flat shading works the facing out
  // in the shader, so those meshes shade correctly.
  if (!m) TINTS.set(key, (m = new MeshStandardMaterial({ color: c, roughness: 0.7, flatShading: flat })));
  return m;
};

/**
 * Paints everything inside it one colour (the analysis map colours whole fixtures by a result). Imported models load
 * after mount, so the paint is re-applied for a few frames; the original materials come back on unmount.
 */
export function Tinted({ color, children }: { color: string; children: ReactNode }) {
  const ref = useRef<Group>(null);
  const saved = useRef(new Map<Mesh, Material | Material[]>());
  const frames = useRef(0);
  const paint = () => {
    ref.current?.traverse((x) => {
      const m = x as Mesh;
      if (!m.isMesh) return;
      if (!saved.current.has(m)) saved.current.set(m, m.material);
      m.material = tintMat(color, !m.geometry?.attributes?.normal);
    });
  };
  useLayoutEffect(() => {
    frames.current = 0;
    paint();
    const map = saved.current;
    return () => {
      for (const [m, mat] of map) m.material = mat;
      map.clear();
    };
  });
  useFrame(() => {
    if (frames.current++ < 120 && frames.current % 10 === 0) paint();
  });
  return <group ref={ref}>{children}</group>;
}

export const SimStore = memo(function SimStore({ fp, cats, tint }: { fp: FloorPlan; cats: Category[]; tint?: Map<string, string> }) {
  const W = fp.widthM;
  const D = fp.depthM;
  const span = Math.max(W, D);
  const catColor = useMemo(() => new Map(cats.map((c) => [c.id, c.color])), [cats]);
  const openings = useMemo(() => fp.objects.filter((o) => o.visible && ['door', 'entrance', 'exit', 'window'].includes(o.kind)), [fp.objects]);
  return (
    <>
      <ModelLights W={W} D={D} />
      {/* unlit paper around the store and a warm white floor, as in Design */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[W / 2, -0.02, D / 2]} receiveShadow>
        <planeGeometry args={[span * 4, span * 4]} />
        <meshBasicMaterial color="#f4f4f1" />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[W / 2, 0, D / 2]} receiveShadow>
        <planeGeometry args={[W, D]} />
        <meshStandardMaterial color="#f1f0ec" roughness={0.9} />
      </mesh>

      {fp.zones.map((z) => {
        const color = (z.categoryId && catColor.get(z.categoryId)) || '#8a93a1';
        const mat = <><meshBasicMaterial color={color} transparent opacity={0.16} depthWrite={false} side={DoubleSide} /><Edges color={color} lineWidth={1.4} threshold={15} /></>;
        if (z.polygon && z.polygon.length >= 3) {
          // Shape in (x, −y): the plane is rotated −90° about X, which maps shape y to world −z.
          const shape = new Shape(z.polygon.map((q) => new Vector2(q.x, -q.y)));
          return (
            <mesh key={z.id} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.006, 0]}>
              <shapeGeometry args={[shape]} />
              {mat}
            </mesh>
          );
        }
        return (
          <mesh key={z.id} rotation={[-Math.PI / 2, 0, 0]} position={[z.x, 0.006, z.y]}>
            <planeGeometry args={[z.width, z.depth]} />
            {mat}
          </mesh>
        );
      })}

      <ZoneLabels3D fp={fp} catColor={catColor} />

      {fp.objects.map((o) => {
        if (!o.visible) return null;
        if (o.kind === 'wall') return <StaticWall key={o.id} o={o} openings={openings} />;
        const catId = fixtureZone(o, fp.zones)?.categoryId;
        return (
          <group key={o.id} position={[o.x, 0, o.y]} rotation={[0, -rad(o.rotation), 0]}>
            {tint?.has(o.id) ? (
              <Tinted color={tint.get(o.id)!}><Body o={o} productColor={NEUTRAL_PRODUCT} /></Tinted>
            ) : (
              <Body o={o} productColor={(() => { const c = catId && catColor.get(catId); return c ? tintToward(c, '#ffffff', FIXTURE_TINT_3D) : NEUTRAL_PRODUCT; })()} />
            )}
          </group>
        );
      })}
    </>
  );
});

/** Label height on the floor, metres (the plan scales it with the zoom, like the floor itself). */
const FLOOR_LABEL_H = 0.38;

/** A zone name drawn into a texture: semibold uppercase in the zone's colour, on a transparent background. */
function labelTexture(text: string, color: string): { tex: CanvasTexture; aspect: number } {
  const px = 96;
  const c = document.createElement('canvas');
  const g = c.getContext('2d')!;
  const font = `600 ${px}px Inter, system-ui, -apple-system, sans-serif`;
  g.font = font;
  const w = Math.ceil(g.measureText(text).width + px * 0.2);
  c.width = w;
  c.height = Math.ceil(px * 1.25);
  g.font = font; // resizing the canvas resets the context
  g.fillStyle = color;
  g.globalAlpha = 0.95;
  g.textBaseline = 'middle';
  g.fillText(text, px * 0.1, c.height / 2);
  const tex = new CanvasTexture(c);
  tex.anisotropy = 8;
  return { tex, aspect: c.width / c.height };
}

/**
 * Zone names lying flat on the floor, as on the 2D plan: semibold uppercase in the zone's colour at the zone's top-left,
 * moved to a spot no fixture covers (Design's rule), reading the same way as the plan seen from above.
 */
function ZoneLabels3D({ fp, catColor }: { fp: FloorPlan; catColor: Map<string, string> }) {
  const labels = useMemo(() => {
    const blockers = fp.objects.filter((o) => o.visible !== false).map(boxOf);
    return fp.zones.flatMap((z) => {
      const text = z.name.trim().toUpperCase();
      if (!text) return [];
      const color = (z.categoryId && catColor.get(z.categoryId)) || z.color || '#8a93a1';
      const { tex, aspect } = labelTexture(text, color);
      const box = zoneBox(z);
      const h = Math.min(FLOOR_LABEL_H, (box.maxY - box.minY) * 0.3);
      const w = h * aspect;
      const p = zoneLabelSpot(box, blockers, w, h, 0.5, h * 0.4, h * 0.3);
      return [{ id: z.id, tex, x: p.x + w / 2, y: p.y + h / 2, w, h }];
    });
  }, [fp.zones, fp.objects, catColor]);
  useEffect(() => () => labels.forEach((l) => l.tex.dispose()), [labels]);
  return (
    <>
      {labels.map((l) => (
        // Plane local +y maps to world −z (the plan's top), so the text reads as on the 2D plan.
        <mesh key={l.id} rotation={[-Math.PI / 2, 0, 0]} position={[l.x, 0.012, l.y]} renderOrder={2}>
          <planeGeometry args={[l.w, l.h]} />
          <meshBasicMaterial map={l.tex} transparent depthWrite={false} toneMapped={false} />
        </mesh>
      ))}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Shoppers: instanced figures, updated in place each frame            */
/* ------------------------------------------------------------------ */

const CAPACITY_STEP = 256;

function Shoppers({ agents, followId, onPick }: { agents: AgentSnapshot[]; followId: number | null; onPick: (id: number) => void }) {
  const capacity = Math.max(CAPACITY_STEP, Math.ceil(agents.length / CAPACITY_STEP) * CAPACITY_STEP);
  const bodies = useRef<InstancedMesh>(null);
  const heads = useRef<InstancedMesh>(null);
  const rings = useRef<InstancedMesh>(null);
  const pointer = useRef<Mesh>(null);
  const ids = useRef<number[]>([]);
  const dummy = useMemo(() => new Object3D(), []);
  const tmp = useMemo(() => new Color(), []);

  // Every instance needs a colour before the first render, so the shader is compiled with instance colours.
  // Declared first so it runs before the update below on mount.
  useLayoutEffect(() => {
    for (const mesh of [bodies.current, heads.current, rings.current]) {
      if (!mesh) continue;
      for (let i = 0; i < capacity; i++) mesh.setColorAt(i, MARKER_COLOR.browsing);
    }
  }, [capacity]);

  useLayoutEffect(() => {
    const b = bodies.current;
    const h = heads.current;
    const r = rings.current;
    if (!b || !h || !r) return;
    ids.current = agents.map((a) => a.id);
    agents.forEach((a, i) => {
      tmp.set(MISSIONS[a.mission].color);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.position.set(a.x, FIGURE.bodyHeight / 2, a.y);
      dummy.updateMatrix();
      b.setMatrixAt(i, dummy.matrix);
      b.setColorAt(i, tmp);
      dummy.position.set(a.x, FIGURE.headY, a.y);
      dummy.updateMatrix();
      h.setMatrixAt(i, dummy.matrix);
      h.setColorAt(i, tmp);
      const m = markerFor(a);
      dummy.position.set(a.x, 0.012, a.y);
      dummy.rotation.set(-Math.PI / 2, 0, 0);
      dummy.scale.setScalar(m === 'none' ? 0 : 1);
      dummy.updateMatrix();
      r.setMatrixAt(i, dummy.matrix);
      r.setColorAt(i, m === 'impulse' ? MARKER_COLOR.impulse : MARKER_COLOR.browsing);
    });
    for (const mesh of [b, h, r]) {
      mesh.count = agents.length;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    b.computeBoundingSphere(); // keeps click-to-follow raycasts accurate as shoppers move
    const f = followId === null ? undefined : agents.find((a) => a.id === followId);
    if (pointer.current) {
      pointer.current.visible = !!f;
      if (f) pointer.current.position.set(f.x, FIGURE.headY + 0.42, f.y);
    }
  });

  const pick = (e: ThreeEvent<MouseEvent>) => {
    if (e.instanceId === undefined || e.delta > 4) return;
    e.stopPropagation();
    const id = ids.current[e.instanceId];
    if (id !== undefined) onPick(id);
  };

  return (
    <group key={capacity}>
      <instancedMesh ref={bodies} args={[undefined, undefined, capacity]} castShadow frustumCulled={false} onClick={pick}>
        <capsuleGeometry args={[FIGURE.radius, FIGURE.bodyHeight - 2 * FIGURE.radius, 4, 12]} />
        <meshStandardMaterial roughness={0.6} />
      </instancedMesh>
      <instancedMesh ref={heads} args={[undefined, undefined, capacity]} castShadow frustumCulled={false} onClick={pick}>
        <sphereGeometry args={[FIGURE.headRadius, 14, 10]} />
        <meshStandardMaterial roughness={0.5} />
      </instancedMesh>
      <instancedMesh ref={rings} args={[undefined, undefined, capacity]} frustumCulled={false}>
        <ringGeometry args={[0.25, 0.34, 28]} />
        <meshBasicMaterial transparent opacity={0.85} depthWrite={false} />
      </instancedMesh>
      {/* the followed shopper: a small marker floating above their head */}
      <mesh ref={pointer} visible={false} rotation={[Math.PI, 0, 0]}>
        <coneGeometry args={[0.14, 0.28, 16]} />
        <meshBasicMaterial color="#505b6e" />
      </mesh>
    </group>
  );
}

/* ------------------------------------------------------------------ */
/* Cameras                                                             */
/* ------------------------------------------------------------------ */

type Controls = { target: Vector3; update: () => void; enabled: boolean } | null;

function CameraRig({ fp, mode, followId, agents }: { fp: FloorPlan; mode: SimCamera; followId: number | null; agents: AgentSnapshot[] }) {
  const W = fp.widthM;
  const D = fp.depthM;
  // Read when a preset is chosen, not a trigger: only choosing a view (or a new store size) moves the camera.
  const plan = useRef(fp);
  plan.current = fp;
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const controls = useThree((s) => s.controls) as unknown as Controls;
  const tracker = useMemo(() => new HeadingTracker(), []);
  const latest = useRef(agents);
  latest.current = agents;
  const look = useRef(new Vector3(W / 2, 0, D / 2));

  useEffect(() => tracker.update(agents), [agents, tracker]);

  // Fixed presets: set once when chosen (a window resize must not reset the user's view).
  useEffect(() => {
    if (mode === 'follow' || !controls) return;
    const cx = W / 2;
    const cz = D / 2;
    const span = Math.max(W, D);
    let pos: [number, number, number];
    let target: [number, number, number];
    if (mode === 'top') {
      pos = [cx, span * 1.55, cz + 0.001];
      target = [cx, 0, cz];
    } else if (mode === 'eye') {
      ({ position: pos, target } = eyePose(plan.current));
    } else {
      const p = isoPose(W, D, size, false);
      pos = p.position;
      target = p.target;
    }
    camera.position.set(...pos);
    controls.target.set(...target);
    controls.update();
  }, [mode, controls, camera, W, D]);

  // Follow: glide behind the shopper every frame (frame-rate independent smoothing).
  useFrame((_, dt) => {
    if (mode !== 'follow' || followId === null) return;
    const a = latest.current.find((x) => x.id === followId);
    const h = tracker.heading(followId);
    if (!a || !h) return;
    const pose = followPose(a, h);
    const k = 1 - Math.exp(-dt * 3.5);
    camera.position.lerp(new Vector3(...pose.position), k);
    look.current.lerp(new Vector3(...pose.target), k);
    camera.lookAt(look.current);
    if (controls) controls.target.copy(look.current);
  });
  return null;
}

/* ------------------------------------------------------------------ */
/* View                                                                */
/* ------------------------------------------------------------------ */

const ORBIT = { LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN };
const TOP = { LEFT: MOUSE.PAN, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN };

/** Read-only 3D store with animated shoppers. Clicking a shopper asks to follow them. */
export function Sim3D({ fp, cats, agents, camera, seeThrough, followId, onPick }: {
  fp: FloorPlan;
  cats: Category[];
  agents: AgentSnapshot[];
  camera: SimCamera;
  seeThrough: boolean;
  followId: number | null;
  onPick: (id: number) => void;
}) {
  // Walls, windows and doors share materials with the editor: fade them here and restore on leaving.
  useEffect(() => {
    setWallFade(seeThrough ? SEE_THROUGH : 1);
    return () => setWallFade(1);
  }, [seeThrough]);
  const eye = camera === 'eye';
  return (
    <Canvas shadows="soft" flat dpr={[1, 2]} gl={{ antialias: true }} style={{ background: '#f4f4f1' }}>
      <PerspectiveCamera makeDefault fov={ISO_FOV} near={0.05} far={600} position={[20, 18, 28]} />
      <OrbitControls
        makeDefault
        enabled={camera !== 'follow'}
        mouseButtons={camera === 'top' ? TOP : ORBIT}
        enableRotate={camera !== 'top'}
        enableDamping
        dampingFactor={0.12}
        maxPolarAngle={eye ? Math.PI * 0.85 : Math.PI / 2.02}
        minPolarAngle={eye ? Math.PI * 0.15 : 0}
        minDistance={eye ? 0 : 2}
        maxDistance={140}
        enableZoom={!eye}
        enablePan={!eye}
        rotateSpeed={eye ? 0.4 : 1}
        target={[fp.widthM / 2, 0, fp.depthM / 2]}
      />
      <CameraRig fp={fp} mode={camera} followId={followId} agents={agents} />
      <Walker active={eye} />
      <SimStore fp={fp} cats={cats} />
      <Shoppers agents={agents} followId={followId} onPick={onPick} />
    </Canvas>
  );
}
