import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { useRef } from 'react';
import { Raycaster, Vector2, Vector3, type Camera, type Material, type Mesh, type Object3D } from 'three';

const mats = (o: Object3D): Material[] => ((o as Mesh).isMesh ? [(o as Mesh).material].flat() : []);

/** Hides what is behind it: a visible opaque mesh (walls at full opacity, pillars, fixtures, gondolas, doors). Faded walls, glass, hit boxes and markers are transparent. */
const solid = (o: Object3D) => (o as Mesh).isMesh && o.visible && mats(o).every((m) => !m.transparent);

/** P8: `e.intersections` has a blocking solid nearer than this handle's own hit, so the press is not for the handle. */
export const blockedPress = (e: Pick<ThreeEvent<PointerEvent>, 'intersections' | 'distance'>) => e.intersections.some((i) => i.distance < e.distance && solid(i.object));

const rc = new Raycaster();
const ndc = new Vector2();
const v = new Vector3();
/** P4: one ray from the camera through world point `p`: does a mesh of `faded` lie in front of it? */
export function fadedInFront(camera: Camera, p: Vector3, faded: Object3D[]): boolean {
  v.copy(p).project(camera);
  rc.setFromCamera(ndc.set(v.x, v.y), camera);
  const d = v.copy(p).sub(rc.ray.origin).dot(rc.ray.direction);
  return rc.intersectObjects(faded, false).some((h) => h.distance < d - 0.01);
}

const FADED_MARKER = 0.25;
const pos = new Vector3();
/**
 * C3: while the wall fade is on (`fadeMats` set), each marker (`userData.marker`) with a faded wall/window/door in front
 * drops to 25% of its normal opacity, decided per marker. Rays run only when the camera or a marker moves.
 */
export function useMarkerFade(fadeMats: Material[] | null) {
  const last = useRef('');
  useFrame(({ camera, scene }) => {
    if (!fadeMats && !last.current) return;
    const markers: Object3D[] = [];
    const faded: Object3D[] = [];
    scene.traverse((o) => (o.userData.marker ? markers.push(o) : fadeMats && mats(o).some((m) => fadeMats.includes(m)) && faded.push(o)));
    const key = fadeMats ? [...camera.matrixWorld.elements, ...camera.projectionMatrix.elements, faded.length, ...markers.flatMap((m) => [+m.visible, ...m.matrixWorld.elements.slice(12, 15)])].join() : '';
    if (key === last.current) return;
    last.current = key;
    for (const m of markers) {
      const f = fadeMats && fadedInFront(camera, m.getWorldPosition(pos), faded) ? FADED_MARKER : 1;
      m.traverse((o) =>
        mats(o).forEach((mt) => {
          mt.userData.baseOpacity ??= mt.opacity;
          mt.opacity = mt.userData.baseOpacity * f;
        }),
      );
    }
  });
}
