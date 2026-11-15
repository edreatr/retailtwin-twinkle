import { lazy, Suspense, useEffect, useState } from 'react';
import { useReducedMotion } from 'motion/react';

const LandingScene = lazy(() => import('./LandingScene'));

const hasWebGL = () => {
  try {
    const canvas = document.createElement('canvas');
    return !!(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  } catch {
    return false;
  }
};

/**
 * Layered, decorative landing backdrop: drifting colour glows, dot grid, a cursor spotlight,
 * a lazy-loaded 3D scene and a film-grain overlay. Everything is pointer-events: none.
 */
export function LandingBackdrop() {
  const reduceMotion = useReducedMotion() ?? false;
  const [webgl, setWebgl] = useState(false);

  useEffect(() => {
    setWebgl(hasWebGL());
    if (reduceMotion) return;
    const root = document.documentElement;
    let frame = 0;
    const move = (event: PointerEvent) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        root.style.setProperty('--mx', `${event.clientX}px`);
        root.style.setProperty('--my', `${event.clientY}px`);
      });
    };
    window.addEventListener('pointermove', move, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', move);
      root.style.removeProperty('--mx');
      root.style.removeProperty('--my');
    };
  }, [reduceMotion]);

  return (
    <div className="landing-backdrop" aria-hidden="true">
      <div className="landing-aurora landing-aurora-a" />
      <div className="landing-aurora landing-aurora-b" />
      <div className="landing-aurora landing-aurora-c" />
      <div className="landing-dots" />
      {webgl && <Suspense fallback={null}><LandingScene reduceMotion={reduceMotion} /></Suspense>}
      <div className="landing-spotlight" />
      <div className="landing-vignette" />
      <div className="landing-grain" />
    </div>
  );
}
