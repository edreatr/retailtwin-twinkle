import { Maximize2, X } from 'lucide-react';
import { useEffect, useState, type ComponentProps } from 'react';
import { createPortal } from 'react-dom';
import { FloorPlanPreview } from './FloorPlanPreview';
import { ZoomPan } from './ZoomPan';

/** The side map: click it (or the expand button) to see the plan large, with zoom and pan. */
export function PlanCard(props: Omit<ComponentProps<typeof FloorPlanPreview>, 'className'>) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [open]);
  return (
    <div className="sd-card sd-map plan-card">
      <button type="button" className="plan-card-open" onClick={() => setOpen(true)} aria-label="View the plan bigger">
        <FloorPlanPreview {...props} className="block h-auto w-full" />
        <span className="plan-card-btn"><Maximize2 size={13} /> View bigger</span>
      </button>
      {open && createPortal(
        <div className="uc-modal" role="dialog" aria-modal="true" aria-label="Floor plan" onClick={() => setOpen(false)}>
          <div className="uc-modal-card plan-big" onClick={(e) => e.stopPropagation()}>
            <div className="plan-big-head">
              <span>Floor plan <i>Scroll to zoom, drag to move</i></span>
              <button type="button" className="plan-big-x" onClick={() => setOpen(false)} aria-label="Close"><X size={16} /></button>
            </div>
            <ZoomPan className="plan-big-zoom"><FloorPlanPreview {...props} highlight={undefined} className="block h-full w-full" /></ZoomPan>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
