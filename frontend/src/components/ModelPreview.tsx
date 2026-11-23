/** The uploaded 3D model as it is, to compare with the plan read from it. */
import { Canvas } from '@react-three/fiber';
import { Bounds, Grid, OrbitControls } from '@react-three/drei';
import type { Object3D } from 'three';

export function ModelPreview({ model }: { model: Object3D }) {
  return (
    <Canvas dpr={[1, 2]} camera={{ position: [12, 10, 12], fov: 40, near: 0.05, far: 2000 }} style={{ background: '#e1dfdc', width: '100%', height: '100%' }}>
      <ambientLight intensity={0.9} />
      <directionalLight position={[10, 20, 8]} intensity={1.4} />
      <Bounds fit clip observe margin={1.15}>
        <primitive object={model} />
      </Bounds>
      <Grid infiniteGrid cellSize={1} sectionSize={5} cellColor="#cfcac4" sectionColor="#b5aea6" fadeDistance={80} />
      <OrbitControls makeDefault enableDamping />
    </Canvas>
  );
}
