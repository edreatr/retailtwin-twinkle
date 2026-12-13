import { reviewZoneColour } from './FloorPlanPreview';

/** A small drawing of what a zone layout looks like: a plan with named, coloured areas and the entrance. */
export function ZoneExample({ className }: { className?: string }) {
  const zones = [
    { x: 14, y: 14, w: 92, h: 58, name: 'Skincare' },
    { x: 106, y: 14, w: 80, h: 58, name: 'Fragrance' },
    { x: 14, y: 72, w: 118, h: 44, name: 'Make-up' },
    { x: 132, y: 72, w: 54, h: 44, name: 'Tills' },
  ];
  return (
    <figure className={className ? `zone-example ${className}` : 'zone-example'}>
      <svg viewBox="0 0 200 132" role="img" aria-label="Example of a zone layout: a floor plan split into Skincare, Fragrance, Make-up and Tills">
        {zones.map((z, i) => (
          <g key={z.name}>
            <rect x={z.x} y={z.y} width={z.w} height={z.h} fill={reviewZoneColour(i)} fillOpacity={0.22} stroke={reviewZoneColour(i)} strokeWidth={1} />
            <text x={z.x + z.w / 2} y={z.y + z.h / 2 + 3} textAnchor="middle">{z.name}</text>
          </g>
        ))}
        <rect x={14} y={14} width={172} height={102} fill="none" stroke="currentColor" strokeWidth={2.2} />
        <path d="M84 116 h32" stroke="#fff" strokeWidth={3} />
        <path d="M100 130 v-10 m-4 4 l4 -4 l4 4" fill="none" stroke="#c42e2d" strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <figcaption>Example: a plan with each area marked and named.</figcaption>
    </figure>
  );
}
