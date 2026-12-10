/**
 * Bringing a zoning plan into Design: a drop zone in the Zones step, a toolbar button, and the canvas itself, which
 * takes a file dropped anywhere on it. Each route ends in the Zones step's review (components/ZoningReview.tsx).
 */
import { FileUp, Upload } from 'lucide-react';
import { useEffect, useRef, useState, type DragEvent, type HTMLAttributes, type ReactNode } from 'react';
import { cx } from '../components/ui';
import { isZoningFile, takeZoningFile, ZONING_ACCEPT } from './flowState';

const FORMATS = ['PDF', 'PNG', 'JPG', 'SVG', 'DXF'];
const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');

/** A hidden file input and a function that opens it, for any button that should pick a zoning plan. */
export function useZoningPicker(): [() => void, ReactNode] {
  const ref = useRef<HTMLInputElement>(null);
  const input = (
    <input ref={ref} type="file" hidden accept={ZONING_ACCEPT} aria-label="Choose a zone layout"
      onChange={(e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (f) takeZoningFile(f); }} />
  );
  return [() => ref.current?.click(), input];
}

/** Once the plan has zones: the upload shrinks to one quiet link (a file can still be dropped on the canvas). */
export function ZoningLink() {
  const [pick, input] = useZoningPicker();
  return (
    <p className="mt-2.5 text-center text-[12px] text-mute">
      {input}
      or{' '}
      <button className="inline-flex items-center gap-1 font-medium text-accent-ink underline-offset-2 hover:underline" onClick={pick}>
        <Upload size={12} /> upload a zone layout
      </button>
    </p>
  );
}

/** The drop zone in the Zones step: says what a zoning plan does, takes a drop or a click. */
export function ZoningDropCard({ compact }: { compact?: boolean }) {
  const [pick, input] = useZoningPicker();
  const [over, setOver] = useState(false);
  const [bad, setBad] = useState('');
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label="Upload a zone layout: drop a file here or press to browse"
      onClick={pick}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } }}
      onDragOver={(e) => { if (!hasFiles(e)) return; e.preventDefault(); e.stopPropagation(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setOver(false);
        const f = e.dataTransfer.files?.[0];
        if (!f) return;
        if (!isZoningFile(f)) return setBad(`${f.name} isn't a zone layout. Use ${FORMATS.join(', ')}.`);
        setBad('');
        takeZoningFile(f);
      }}
      className={cx('dz-zoning group', over && 'is-over', compact && 'is-compact')}
    >
      {input}
      <span className="dz-zoning-icon" aria-hidden><Upload size={compact ? 15 : 18} /></span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-semibold text-ink">{over ? 'Drop to import zones' : 'Upload a zone layout'}</span>
        <span className="block text-[11.5px] leading-snug text-mute">
          {compact ? 'Drop a file, or click to browse' : 'Drag a file here, or click to browse. Its zones and entrances are read and lined up with your plan.'}
        </span>
        {!compact && (
          <span className="mt-1.5 flex flex-wrap gap-1" aria-label="Formats">
            {FORMATS.map((f) => <span key={f} className="dz-zoning-fmt">{f}</span>)}
          </span>
        )}
        {bad && <span className="mt-1 block text-[11.5px] text-warn" role="alert">{bad}</span>}
      </span>
    </div>
  );
}

/**
 * Wraps the Design canvas: a file dragged over it shows a full-canvas drop target, and dropping a zoning plan opens
 * it in the Zones step. Other drags (fixtures, panning) are left alone.
 */
export function CanvasZoningDrop({ children, ...rest }: HTMLAttributes<HTMLDivElement> & { 'data-view'?: string }) {
  const [over, setOver] = useState(false);
  const [bad, setBad] = useState('');
  const depth = useRef(0);
  useEffect(() => {
    if (!bad) return;
    const t = window.setTimeout(() => setBad(''), 3200);
    return () => window.clearTimeout(t);
  }, [bad]);
  return (
    <div
      {...rest}
      onDragEnter={(e) => { if (!hasFiles(e)) return; e.preventDefault(); depth.current += 1; setOver(true); }}
      onDragOver={(e) => { if (hasFiles(e)) e.preventDefault(); }}
      onDragLeave={() => { depth.current = Math.max(0, depth.current - 1); if (!depth.current) setOver(false); }}
      onDrop={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        depth.current = 0;
        setOver(false);
        const f = e.dataTransfer.files?.[0];
        if (!f) return;
        if (!isZoningFile(f)) return setBad(`${f.name} can't be read as a zone layout. Use ${FORMATS.join(', ')}.`);
        takeZoningFile(f);
      }}
    >
      {children}
      {over && (
        <div className="dz-canvas pointer-events-none absolute inset-2 z-30 flex items-center justify-center" aria-hidden>
          <div className="dz-canvas-card">
            <span className="dz-zoning-icon"><FileUp size={22} /></span>
            <span className="text-[15px] font-semibold text-ink">Drop your zone layout</span>
            <span className="text-[12px] text-mute">Zones and entrances are read and lined up with this plan · {FORMATS.join(' · ')}</span>
          </div>
        </div>
      )}
      {bad && <div role="alert" className="dp-fade-up absolute left-1/2 top-16 z-30 -translate-x-1/2 rounded-full border border-warn/40 bg-panel px-3 py-1 text-[12px] text-warn shadow-panel">{bad}</div>}
    </div>
  );
}
