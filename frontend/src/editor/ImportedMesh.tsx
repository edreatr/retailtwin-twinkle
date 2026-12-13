/**
 * Real geometry from an imported 3D model (SketchUp, COLLADA, glTF, OBJ).
 * - `ImportedBody`: an object's own mesh, in the object's local frame (centred, y up), scaled when the object is resized.
 * - `ModelShell`: the building shell (everything that is not an editable object), in plan coordinates, not pickable.
 * Clones share geometry and materials with the parsed model, so many objects and the fixture preview cost little.
 */
import { useContext, createContext, useEffect, useMemo, type ReactNode } from 'react';
import { Mesh, type Material, type Object3D } from 'three';
import type { FloorPlanObject } from '../domain/types';
import { useModel } from '../store/modelAssets';
import { useProject } from '../store/projectStore';

const noRay = () => {};

function prepare(src: Object3D, pickable: boolean): Object3D {
  const c = src.clone(true);
  c.position.set(0, 0, 0);
  c.rotation.set(0, 0, 0);
  c.scale.set(1, 1, 1);
  c.traverse((n) => {
    if (n instanceof Mesh) {
      n.castShadow = true;
      n.receiveShadow = true;
      if (!pickable) n.raycast = noRay;
    }
  });
  return c;
}

/** The object's imported mesh, or `fallback` while the model loads or if it is missing (e.g. storage was cleared). */
/** The model a 3D view is showing, when it is not the project's own (a plan being reviewed before it is saved). */
export const ModelAssetContext = createContext<string | undefined>(undefined);

export function ImportedBody({ o, fallback }: { o: FloorPlanObject; fallback: ReactNode }) {
  const own = useProject((s) => s.project.floorPlan.model3d?.asset);
  const shown = useContext(ModelAssetContext);
  const asset = shown ?? own;
  const model = useModel(asset);
  const src = o.mesh ? model?.nodes.get(o.mesh.node) : undefined;
  const obj = useMemo(() => (src ? prepare(src, true) : null), [src]);
  if (!obj || !o.mesh) return <>{fallback}</>;
  const k = (a: number, b: number) => (b > 1e-6 ? a / b : 1);
  return <primitive object={obj} scale={[k(o.width, o.mesh.width), k(o.height, o.mesh.height), k(o.depth, o.mesh.depth)]} />;
}

/** The model's building shell (walls, floor finishes, shopfront…) exactly as drawn. Clicks pass through it.
 *  `opacity` < 1 makes it see-through (its own material copies, so object meshes are not affected). */
export function ModelShell({ asset, opacity = 1 }: { asset: string; opacity?: number }) {
  const model = useModel(asset);
  const src = model?.nodes.get('backdrop');
  const obj = useMemo(() => {
    if (!src) return null;
    const c = prepare(src, false);
    c.traverse((n) => {
      if (!(n instanceof Mesh)) return;
      const own = (m: Material) => {
        const k = m.clone();
        k.userData.base = { opacity: m.opacity, transparent: m.transparent, depthWrite: m.depthWrite };
        return k;
      };
      n.material = Array.isArray(n.material) ? n.material.map(own) : own(n.material);
    });
    return c;
  }, [src]);
  useEffect(() => {
    obj?.traverse((n) => {
      if (!(n instanceof Mesh)) return;
      for (const m of Array.isArray(n.material) ? n.material : [n.material]) {
        const b = m.userData.base as { opacity: number; transparent: boolean; depthWrite: boolean };
        const t = b.transparent || opacity < 1;
        m.opacity = b.opacity * opacity;
        m.depthWrite = opacity === 1 && b.depthWrite;
        if (m.transparent !== t) {
          m.transparent = t;
          m.needsUpdate = true;
        }
      }
      n.castShadow = opacity === 1;
    });
  }, [obj, opacity]);
  return obj ? <primitive object={obj} /> : null;
}

/** True when the 3D view draws the model's shell, so traced walls should only be invisible hit boxes. */
export const useShellShown = () => useProject((s) => !!s.project.floorPlan.model3d?.showShell);
