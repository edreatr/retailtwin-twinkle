// STUB(round11): replaced by the Form builder (api/clientFormApi.ts, and the two store actions in projectStore.ts).
import { useProject } from '../store/projectStore';

export interface ClientFormRead { formId: string; values: Record<string, unknown>; reading: unknown; warnings: string[]; error?: string }
export const readClientForm = async (_file: File): Promise<ClientFormRead> => ({ formId: '', values: {}, reading: null, warnings: [], error: 'Client form reading is not connected yet.' });
export const BLANK_FORM_PDF_URL = '/api/v1/client-form/blank.pdf';
export const BLANK_FORM_DOCX_URL = '/api/v1/client-form/blank.docx';

export interface ApplyResult { matched: number; unmatched: { row: number; name: string }[]; warnings: string[] }
// The real actions live on the store; until they merge these are guarded calls.
type FormActions = { applyClientForm?: (reading: unknown, fileName: string) => ApplyResult; matchFormZone?: (formRow: number, zoneId: string) => void };
const actions = () => useProject.getState() as unknown as FormActions;
export const applyClientForm = (reading: unknown, fileName: string): ApplyResult => actions().applyClientForm?.(reading, fileName) ?? { matched: 0, unmatched: [], warnings: [] };
export const matchFormZone = (formRow: number, zoneId: string) => actions().matchFormZone?.(formRow, zoneId);
