/** The client form: read a filled form (PDF or the Word copy) and the blank form's download links. */
import type { ClientFormRead } from '../domain/clientForm';

const BASE = '/api/v1/client-form';
export const BLANK_FORM_PDF_URL = `${BASE}/blank.pdf`;
export const BLANK_FORM_DOCX_URL = `${BASE}/blank.docx`;

const DOWN = 'The import service is not running. Start it with `cd backend && uv run uvicorn app.main:app --port 8000` and try again.';

/** Read a filled form. A file that is not the form comes back with `error` set (and nothing read), not as a throw;
 *  this throws only when the service can't be reached. */
export async function readClientForm(file: File): Promise<ClientFormRead> {
  const body = new FormData();
  body.append('file', file);
  let res: Response;
  try {
    res = await fetch(`${BASE}/read`, { method: 'POST', body, signal: AbortSignal.timeout(120_000) /* a written brief is read by the AI: ~20 s */ });
  } catch {
    throw new Error(DOWN);
  }
  if (res.status >= 502 && res.status <= 504) throw new Error(DOWN); // the Vite proxy, with nothing on :8000
  if (!res.ok) {
    const detail = (await res.json().catch(() => null))?.detail;
    throw new Error(typeof detail === 'string' ? detail : `The form could not be read (error ${res.status}).`);
  }
  return res.json() as Promise<ClientFormRead>;
}
