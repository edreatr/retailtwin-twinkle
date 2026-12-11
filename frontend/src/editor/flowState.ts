import { create } from 'zustand';

/** The Design page's guided steps, in order. Store type, zones and zone demand are required; the floor plan is checked. */
export type FlowStep = 'storeType' | 'layout' | 'zones' | 'demand';
export const FLOW_STEPS: FlowStep[] = ['storeType', 'layout', 'zones', 'demand'];

/** Which step is open in the guided panel (one at a time; null = all folded). */
export const useFlow = create<{ open: FlowStep | null }>(() => ({ open: null }));
export const openStep = (open: FlowStep | null) => useFlow.setState({ open });

/** A step to open when the Design page next opens (the start-up page asks for the floor plan after an import). */
let requested: FlowStep | null = null;
export const requestStep = (step: FlowStep | null) => { requested = step; };
/** The requested step, for this opening only; with none, a zone layout waiting to be lined up opens Zones. */
export function takeRequestedStep(): FlowStep | null {
  const step = requested ?? (useZoningFile.getState().file ? 'zones' : null);
  // Cleared after this tick, so a development double-run of the opening effect still sees it.
  if (requested) window.setTimeout(() => { requested = null; }, 0);
  return step;
}

/** A zoning plan chosen on the Design page (drop zone, toolbar or a file dropped on the canvas), reviewed in Zones. */
export const useZoningFile = create<{ file: File | null }>(() => ({ file: null }));
export const ZONING_ACCEPT = '.pdf,.png,.jpg,.jpeg,.svg,.dxf';
const ZONING_EXT = ZONING_ACCEPT.split(',');
export const isZoningFile = (f: File) => ZONING_EXT.some((e) => f.name.toLowerCase().endsWith(e));
/** Take a zoning plan from anywhere on the page: open the Zones step, where it is lined up and reviewed. */
export function takeZoningFile(f: File | null) {
  useZoningFile.setState({ file: f });
  if (f) openStep('zones');
}

/** Editing one step in Design from the start-up pages: active, the set-up page to go back to (2 the overview,
 *  3 store details, 4 zone demand) and the step being edited. Kept for the browser tab, so a reload stays in the same edit. */
type SetupReturn = { active: boolean; page: number; step: FlowStep };
const SETUP_KEY = 'retail-twin-setup-return';
function savedSetupReturn(): SetupReturn {
  try {
    const v = JSON.parse(sessionStorage.getItem(SETUP_KEY) ?? 'null');
    if (v && typeof v.active === 'boolean') return { active: v.active, page: v.page === 3 || v.page === 4 ? v.page : 2, step: v.step === 'zones' ? 'zones' : 'layout' };
  } catch { /* storage unavailable or damaged: start fresh */ }
  return { active: false, page: 2, step: 'layout' };
}
export const useSetupReturn = create<SetupReturn>(() => savedSetupReturn());
export const setSetupReturn = (active: boolean, page = 2, step: FlowStep = 'layout') => {
  useSetupReturn.setState({ active, page, step });
  try { sessionStorage.setItem(SETUP_KEY, JSON.stringify({ active, page, step })); } catch { /* not kept: fine */ }
};
