import type { FloorPlanObject } from '../domain/types';

/** Gondola 3D body (PLAN-7 T1 stub: the round-6 double-sided look; T9 replaces it with the oval model). Local frame: centred, y up. */
export function GondolaModel({ o, productColor }: { o: FloorPlanObject; productColor: string }) {
  const frame = '#8f97a3';
  const levels = Math.max(2, Math.min(6, Math.round(o.height / 0.38)));
  const gap = (o.height - 0.12) / levels;
  const sideD = o.depth / 2;
  return (
    <group>
      <mesh position={[0, 0.06, 0]} castShadow receiveShadow>
        <boxGeometry args={[o.width, 0.12, o.depth]} />
        <meshStandardMaterial color="#7d8591" roughness={0.6} metalness={0.3} />
      </mesh>
      <mesh position={[0, o.height / 2, 0]} castShadow receiveShadow>
        <boxGeometry args={[o.width, o.height, 0.04]} />
        <meshStandardMaterial color={frame} roughness={0.55} metalness={0.25} />
      </mesh>
      {[-1, 1].map((s) => (
        <mesh key={s} position={[(s * (o.width - 0.04)) / 2, o.height / 2, 0]} castShadow>
          <boxGeometry args={[0.04, o.height, o.depth]} />
          <meshStandardMaterial color={frame} roughness={0.55} metalness={0.25} />
        </mesh>
      ))}
      {[-1, 1].map((side) =>
        Array.from({ length: levels }, (_, i) => {
          const y = 0.12 + gap * i + 0.015;
          const zc = (side * o.depth) / 4;
          return (
            <group key={`${side}-${i}`}>
              <mesh position={[0, y, zc]} receiveShadow>
                <boxGeometry args={[o.width - 0.08, 0.03, sideD - 0.02]} />
                <meshStandardMaterial color="#eceef1" roughness={0.5} />
              </mesh>
              <mesh position={[0, y + 0.015 + (gap * 0.55) / 2, zc]}>
                <boxGeometry args={[o.width - 0.14, gap * 0.55, sideD * 0.62]} />
                <meshStandardMaterial color={productColor} roughness={0.85} />
              </mesh>
            </group>
          );
        }),
      )}
    </group>
  );
}
