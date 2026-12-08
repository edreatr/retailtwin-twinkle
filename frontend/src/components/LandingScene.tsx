import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { RoundedBox } from '@react-three/drei';
import { Component, useEffect, useMemo, useRef, type ReactNode } from 'react';
import * as THREE from 'three';

/** Normalised pointer (-1..1), shared by every object in the scene. */
const pointer = { x: 0, y: 0, sx: 0, sy: 0 };

const SLATE = '#7f8a9e';
const SLATE_DEEP = '#4f5c72';
const PINK = '#eca5b8';
const SAND = '#d9d3c7';
const CLAY = '#c79a68';
const CREAM = '#f3f1ec';

interface Item {
  kind: 'shelf' | 'crate' | 'pillar' | 'lipstick' | 'shoe' | 'phone' | 'headphones' | 'ring';
  pos: [number, number, number];
  rot: number;
  scale: number;
  color: string;
  speed: number;
  phase: number;
}

// Placed mostly toward the edges and behind the content cards, so they frame the page instead of covering copy.
const ITEMS: Item[] = [
  { kind: 'shelf', pos: [-6.4, 2.6, -1], rot: 0.5, scale: 1.1, color: SLATE, speed: 0.6, phase: 0 },
  { kind: 'shelf', pos: [6.6, -2.4, -2], rot: -0.6, scale: 1.25, color: PINK, speed: 0.5, phase: 2 },
  { kind: 'shelf', pos: [-3.2, -3.6, -4], rot: 0.9, scale: 0.9, color: CLAY, speed: 0.7, phase: 4 },
  { kind: 'shelf', pos: [3.4, 3.8, -5], rot: -0.3, scale: 1, color: SLATE_DEEP, speed: 0.55, phase: 1 },
  { kind: 'crate', pos: [-7.4, -1.2, 0.5], rot: 0.4, scale: 0.8, color: CLAY, speed: 0.9, phase: 3 },
  { kind: 'crate', pos: [7.2, 2.2, -0.5], rot: 0.8, scale: 0.7, color: SLATE, speed: 0.8, phase: 5 },
  { kind: 'crate', pos: [0.4, -4.4, -2], rot: 0.2, scale: 0.6, color: PINK, speed: 1, phase: 6 },
  { kind: 'pillar', pos: [-5, 4.2, -3], rot: 0, scale: 1, color: SAND, speed: 0.4, phase: 2 },
  { kind: 'pillar', pos: [5.2, -4.4, -4], rot: 0, scale: 1.2, color: SAND, speed: 0.45, phase: 5 },
  { kind: 'lipstick', pos: [-2.6, 3.7, 0], rot: 0.3, scale: 1.5, color: PINK, speed: 1.1, phase: 1 },
  { kind: 'shoe', pos: [2.8, -3.3, 1], rot: -0.5, scale: 1.1, color: SLATE, speed: 1.2, phase: 4 },
  { kind: 'phone', pos: [7.8, 4, -2], rot: -0.4, scale: 1.4, color: '#3c4046', speed: 0.9, phase: 2 },
  { kind: 'headphones', pos: [-7.6, 0.6, -1], rot: 0.5, scale: 1.3, color: CLAY, speed: 0.8, phase: 5 },
  { kind: 'ring', pos: [-7.8, -4, -2], rot: 0.6, scale: 1, color: SLATE, speed: 0.5, phase: 3 },
  { kind: 'ring', pos: [1.2, 5, -6], rot: -0.4, scale: 1.4, color: SAND, speed: 0.4, phase: 0 },
];

const std = (color: string, extra: Partial<THREE.MeshStandardMaterialParameters> = {}) => (
  <meshStandardMaterial color={color} roughness={0.62} metalness={0.04} {...extra} />
);

function Shelf({ color }: { color: string }) {
  // Product blocks are fixed so the shelf never re-randomises on re-render.
  const products = useMemo(() => {
    const palette = [PINK, SLATE, CLAY, CREAM, SLATE_DEEP];
    return [0, 1, 2].flatMap((row) => Array.from({ length: 4 }, (_, i) => ({
      key: `${row}-${i}`,
      x: -0.66 + i * 0.44,
      y: -0.38 + row * 0.5 + 0.11,
      h: 0.16 + ((row * 7 + i * 3) % 4) * 0.045,
      color: palette[(row * 2 + i) % palette.length],
    })));
  }, []);
  return (
    <group>
      <RoundedBox args={[0.1, 1.7, 0.58]} radius={0.03} position={[-0.9, 0.1, 0]}>{std(color)}</RoundedBox>
      <RoundedBox args={[0.1, 1.7, 0.58]} radius={0.03} position={[0.9, 0.1, 0]}>{std(color)}</RoundedBox>
      {[0, 1, 2].map((row) => (
        <RoundedBox key={row} args={[1.9, 0.07, 0.6]} radius={0.025} position={[0, -0.38 + row * 0.5, 0]}>{std(CREAM)}</RoundedBox>
      ))}
      {products.map((p) => (
        <RoundedBox key={p.key} args={[0.32, p.h, 0.34]} radius={0.04} position={[p.x, p.y + p.h / 2 - 0.1, 0]}>{std(p.color)}</RoundedBox>
      ))}
    </group>
  );
}

const GOLD = '#c9a66b';

function Lipstick({ color }: { color: string }) {
  return (
    <group>
      <mesh position={[0, -0.38, 0]}><cylinderGeometry args={[0.2, 0.2, 0.42, 32]} />{std('#3c4046', { roughness: 0.3, metalness: 0.4 })}</mesh>
      <mesh position={[0, -0.05, 0]}><cylinderGeometry args={[0.17, 0.17, 0.28, 32]} />{std(GOLD, { roughness: 0.25, metalness: 0.7 })}</mesh>
      <mesh position={[0, 0.2, 0]}><cylinderGeometry args={[0.13, 0.13, 0.26, 32]} />{std(color, { roughness: 0.35 })}</mesh>
      <mesh position={[0, 0.39, 0]} rotation={[0, 0, -0.45]} scale={[1, 1.1, 1]}><sphereGeometry args={[0.13, 24, 24, 0, Math.PI * 2, 0, Math.PI / 2]} />{std(color, { roughness: 0.35 })}</mesh>
    </group>
  );
}

function Sneaker({ color }: { color: string }) {
  return (
    <group rotation={[0, 0, 0.04]}>
      <RoundedBox args={[1.6, 0.16, 0.62]} radius={0.07} position={[0, -0.22, 0]}>{std(CREAM)}</RoundedBox>
      <RoundedBox args={[0.9, 0.5, 0.56]} radius={0.16} position={[-0.3, 0.1, 0]}>{std(color)}</RoundedBox>
      <mesh position={[0.4, -0.02, 0]} scale={[0.62, 0.34, 0.3]}><sphereGeometry args={[1, 32, 24]} />{std(color)}</mesh>
      <mesh position={[0.62, -0.08, 0]} scale={[0.34, 0.24, 0.29]}><sphereGeometry args={[1, 24, 20]} />{std(CREAM)}</mesh>
      <RoundedBox args={[0.5, 0.05, 0.4]} radius={0.02} position={[0.05, 0.3, 0]} rotation={[0, 0, -0.35]}>{std(CREAM)}</RoundedBox>
      <RoundedBox args={[0.6, 0.1, 0.58]} radius={0.04} position={[-0.3, 0.14, 0]}>{std(PINK)}</RoundedBox>
      <RoundedBox args={[0.55, 0.16, 0.5]} radius={0.06} position={[-0.52, 0.38, 0]}>{std('#3c4046')}</RoundedBox>
    </group>
  );
}

function Phone({ color }: { color: string }) {
  return (
    <group>
      <RoundedBox args={[0.62, 1.2, 0.08]} radius={0.08} smoothness={4}>{std(color, { roughness: 0.3, metalness: 0.5 })}</RoundedBox>
      <mesh position={[0, 0, 0.042]}><planeGeometry args={[0.54, 1.12]} /><meshStandardMaterial color="#a9d2ea" roughness={0.15} emissive="#7fb5d6" emissiveIntensity={0.35} /></mesh>
      <mesh position={[0, 0.5, 0.045]}><circleGeometry args={[0.025, 16]} /><meshBasicMaterial color="#1b1e22" /></mesh>
      <mesh position={[0.12, 0.38, -0.06]} rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[0.07, 0.07, 0.04, 20]} />{std('#1b1e22')}</mesh>
      <mesh position={[0.12, 0.2, -0.06]} rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[0.07, 0.07, 0.04, 20]} />{std('#1b1e22')}</mesh>
    </group>
  );
}

function Headphones({ color }: { color: string }) {
  return (
    <group>
      <mesh position={[0, 0.05, 0]}><torusGeometry args={[0.55, 0.06, 16, 48, Math.PI]} />{std('#3c4046', { roughness: 0.4 })}</mesh>
      {[-0.55, 0.55].map((x) => (
        <group key={x} position={[x, 0.05, 0]}>
          <mesh rotation={[0, 0, Math.PI / 2]}><cylinderGeometry args={[0.28, 0.28, 0.2, 32]} />{std(color, { roughness: 0.4 })}</mesh>
          <mesh position={[x > 0 ? -0.11 : 0.11, 0, 0]} rotation={[0, 0, Math.PI / 2]}><cylinderGeometry args={[0.24, 0.24, 0.06, 32]} />{std(CREAM, { roughness: 0.9 })}</mesh>
        </group>
      ))}
    </group>
  );
}

function Body({ item }: { item: Item }) {
  switch (item.kind) {
    case 'shelf': return <Shelf color={item.color} />;
    case 'crate': return <RoundedBox args={[1, 0.8, 1]} radius={0.1} smoothness={4}>{std(item.color)}</RoundedBox>;
    case 'pillar': return <mesh><cylinderGeometry args={[0.28, 0.28, 3.2, 28]} />{std(item.color)}</mesh>;
    case 'lipstick': return <Lipstick color={item.color} />;
    case 'shoe': return <Sneaker color={item.color} />;
    case 'phone': return <Phone color={item.color} />;
    case 'headphones': return <Headphones color={item.color} />;
    case 'ring': return <mesh><torusGeometry args={[1, 0.12, 24, 64]} />{std(item.color, { roughness: 0.4 })}</mesh>;
  }
}

function Floating({ item, animate }: { item: Item; animate: boolean }) {
  const ref = useRef<THREE.Group>(null);
  // Nearer objects react more to the pointer, which is what sells the depth.
  const depth = THREE.MathUtils.clamp(1 + item.pos[2] * 0.12, 0.25, 1.4);

  useFrame(({ clock }) => {
    const group = ref.current;
    if (!group || !animate) return;
    const t = clock.elapsedTime * item.speed + item.phase;
    group.position.x = item.pos[0] + pointer.sx * 0.6 * depth;
    group.position.y = item.pos[1] + Math.sin(t) * 0.22 + pointer.sy * 0.4 * depth;
    group.rotation.y = item.rot + Math.sin(t * 0.7) * 0.18 + pointer.sx * 0.35 * depth;
    group.rotation.x = Math.cos(t * 0.6) * 0.08 - pointer.sy * 0.2 * depth;
    if (item.kind === 'ring') group.rotation.z = t * 0.35;
  });

  return (
    <group ref={ref} position={item.pos} rotation={[0, item.rot, 0]} scale={item.scale}>
      <Body item={item} />
    </group>
  );
}

function Rig({ animate }: { animate: boolean }) {
  const light = useRef<THREE.PointLight>(null);
  const { camera, viewport } = useThree();

  useFrame((_, delta) => {
    // Ease the shared pointer so motion feels weighty rather than twitchy.
    const k = 1 - Math.exp(-delta * 3.2);
    pointer.sx += (pointer.x - pointer.sx) * k;
    pointer.sy += (pointer.y - pointer.sy) * k;
    if (!animate) return;
    camera.position.x = pointer.sx * 0.9;
    camera.position.y = pointer.sy * 0.55;
    camera.lookAt(0, 0, 0);
    if (light.current) {
      light.current.position.x = pointer.sx * viewport.width * 0.5;
      light.current.position.y = pointer.sy * viewport.height * 0.5;
    }
  });

  return <pointLight ref={light} position={[0, 0, 4]} intensity={26} distance={14} color="#fff4e4" />;
}

class SceneBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? null : this.props.children; }
}

/** Fixed, pointer-reactive 3D backdrop of floating store fixtures. Purely decorative. */
export default function LandingScene({ reduceMotion }: { reduceMotion: boolean }) {
  useEffect(() => {
    const move = (event: PointerEvent) => {
      pointer.x = (event.clientX / window.innerWidth) * 2 - 1;
      pointer.y = -((event.clientY / window.innerHeight) * 2 - 1);
    };
    const leave = () => { pointer.x = 0; pointer.y = 0; };
    window.addEventListener('pointermove', move, { passive: true });
    document.addEventListener('pointerleave', leave);
    return () => {
      window.removeEventListener('pointermove', move);
      document.removeEventListener('pointerleave', leave);
    };
  }, []);

  return (
    <SceneBoundary>
      <Canvas
        className="landing-scene-canvas"
        frameloop={reduceMotion ? 'demand' : 'always'}
        dpr={[1, 1.75]}
        camera={{ position: [0, 0, 11], fov: 42 }}
        gl={{ antialias: true, alpha: true, powerPreference: 'low-power' }}
        aria-hidden="true"
      >
        <fog attach="fog" args={['#e7e5e3', 9, 22]} />
        <hemisphereLight args={['#fffaf2', '#b9b4aa', 1.15]} />
        <directionalLight position={[5, 8, 6]} intensity={1.5} />
        <Rig animate={!reduceMotion} />
        {ITEMS.map((item, i) => <Floating key={i} item={item} animate={!reduceMotion} />)}
      </Canvas>
    </SceneBoundary>
  );
}
