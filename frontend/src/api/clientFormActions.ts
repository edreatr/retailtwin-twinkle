// The client form's API plus the two store actions, as plain functions for the pages.
import type { ApplyFormResult, ClientFormRead } from '../domain/clientForm';
import { useProject } from '../store/projectStore';

export { BLANK_FORM_DOCX_URL, BLANK_FORM_PDF_URL, readClientForm } from './clientFormApi';
export type { ClientFormRead };
export type ApplyResult = Omit<ApplyFormResult, 'project'>;
export const applyClientForm = (read: ClientFormRead, fileName: string): ApplyResult => useProject.getState().applyClientForm(read, fileName);
export const matchFormZone = (formRow: number, zoneId: string, replace?: boolean) => useProject.getState().matchFormZone(formRow, zoneId, replace);
