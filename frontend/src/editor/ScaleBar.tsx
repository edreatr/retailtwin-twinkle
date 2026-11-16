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

export function ScaleBar() {
  const ppm = useEditor((s) => pxPerMetre(s.view2d));
  const len = niceScaleLength(ppm);
  const w = len * ppm;
  return (
    <div className="soft-panel-low pointer-events-none absolute bottom-3 left-3 z-10 flex flex-col gap-1 rounded-[14px] px-3 py-2 text-[11px]">
      <div className="flex h-2 border border-ink bg-white" style={{ width: w }}>
        <div className="w-1/2 bg-ink" />
      </div>
      <div className="flex justify-between gap-2 font-mono text-mute" style={{ width: w }}>
        <span>0</span>
        <span>{formatScaleLength(len)}</span>
      </div>
    </div>
  );
}
