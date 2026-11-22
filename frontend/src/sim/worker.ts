/** Web Worker entry: runs a full simulation off the main thread. Protocol and loop are in runner.ts. */
import { createRunner, type FromWorker, type ToWorker } from './runner';

const ctx = self as unknown as { postMessage(m: FromWorker): void; onmessage: ((e: MessageEvent<ToWorker>) => void) | null };
const handle = createRunner((m) => ctx.postMessage(m), (fn) => setTimeout(fn, 0));
ctx.onmessage = (e) => handle(e.data);
