import { useEditor } from '../store/editorStore';
import { pxPerMetre } from './viewTransform';

// {1,2,2.5,5} x 10^n m, from 1 cm to 500 m
const LENGTHS = [-2, -1, 0, 1, 2].flatMap((e) => [1, 2, 2.5, 5].map((m) => Number((m * 10 ** e).toPrecision(2))));

/** Largest nice length (m) whose on-screen width is at most maxPx; 1 cm if even that is too wide. */
export function niceScaleLength(pxPerMetre: number, maxPx = 160): number {
  let best = LENGTHS[0];
  for (const len of LENGTHS) if (len * pxPerMetre <= maxPx) best = len;
  return best;
}

export const formatScaleLength = (m: number) => (m < 1 ? `${Number((m * 100).toPrecision(3))} cm` : `${m} m`);

/** Drawing title and scale bar, bottom left, in the landing page's drawing-sheet format: four alternating segments. */
export function ScaleBar() {
  const ppm = useEditor((s) => pxPerMetre(s.view2d));
  const len = niceScaleLength(ppm);
  const w = len * ppm;
  return (
    <div className="arch-scalebar plan-scalebar" aria-hidden="true">
      <span className="arch-scalebar-title">Floor plan</span>
      <div className="arch-scalebar-bar" style={{ width: w }}>{[0, 1, 2, 3].map((k) => <i key={k} />)}</div>
      <div className="arch-scalebar-labels" style={{ width: w }}><span>0</span><span>{formatScaleLength(len / 2)}</span><span>{formatScaleLength(len)}</span></div>
    </div>
  );
}
