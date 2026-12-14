/**
 * Imported 3D models (GLB bytes) kept in IndexedDB: they are far bigger than the ~5 MB localStorage autosave.
 * The project only stores `FloorPlan.model3d.asset`, the key here. Parsed models are cached in memory per asset.
 *
 * Every call degrades gracefully: with IndexedDB unavailable (private window, blocked storage) a model still shows for
 * the current session from memory, and after a reload objects fall back to their catalogue bodies.
 */
import { useEffect, useState } from 'react';
import type { Object3D } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const DB = 'retailtwin-models';
const STORE = 'glb';
const memory = new Map<string, ArrayBuffer>();

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB is not available'));
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const r = run(t.objectStore(STORE));
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
      t.onabort = () => reject(t.error ?? new Error('IndexedDB transaction aborted')); // e.g. a value over Chromium's size cap: never hang
    });
  } finally {
    db.close();
  }
}

/** Store a model; other stored models are removed (one imported model per browser, the current plan's). */
/** Keep a model in memory only (not saved), so a plan being reviewed can show its real fixtures before it is saved. */
export function holdModel(id: string, glb: ArrayBuffer) {
  memory.set(id, glb);
  if (ready.get(id) === null) { parsed.delete(id); ready.delete(id); }
}

export async function putModel(id: string, glb: ArrayBuffer): Promise<boolean> {
  memory.set(id, glb);
  try {
    const keys = await tx('readonly', (s) => s.getAllKeys());
    for (const k of keys) if (k !== id) await tx('readwrite', (s) => s.delete(k));
    // As a Blob: Chromium caps one stored value at ~127 MB but keeps Blobs outside the database, so big models fit.
    await tx('readwrite', (s) => s.put(new Blob([glb]), id));
    return true;
  } catch {
    return false; // kept in memory for this session only
  }
}

export async function getModel(id: string): Promise<ArrayBuffer | null> {
  const m = memory.get(id);
  if (m) return m;
  try {
    const got = await tx<Blob | ArrayBuffer | undefined>('readonly', (s) => s.get(id));
    const v = got instanceof Blob ? await got.arrayBuffer() : got; // older saves hold the ArrayBuffer itself
    if (v) memory.set(id, v);
    return v ?? null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Parsed models                                                       */
/* ------------------------------------------------------------------ */

export interface LoadedModel {
  /** Top-level nodes by name ("backdrop", object ids). */
  nodes: Map<string, Object3D>;
}

const parsed = new Map<string, Promise<LoadedModel | null>>();
const ready = new Map<string, LoadedModel | null>();

function parse(buf: ArrayBuffer): Promise<LoadedModel> {
  return new Promise((resolve, reject) => {
    new GLTFLoader().parse(buf, '', (gltf) => {
      const nodes = new Map<string, Object3D>();
      for (const child of gltf.scene.children) nodes.set(child.name, child);
      resolve({ nodes });
    }, reject);
  });
}

export function loadModel(id: string): Promise<LoadedModel | null> {
  let p = parsed.get(id);
  if (!p) {
    p = getModel(id).then((buf) => (buf ? parse(buf) : null)).catch(() => null);
    // A model not found yet (not saved, not held) is looked for again next time instead of being remembered as missing.
    p.then((m) => { if (m) ready.set(id, m); else { parsed.delete(id); ready.delete(id); } });
    parsed.set(id, p);
  }
  return p;
}

/** The parsed model for an asset id (null while loading, when missing, or when `id` is undefined). */
export function useModel(id: string | undefined | null): LoadedModel | null {
  const [m, setM] = useState<LoadedModel | null>(() => (id ? ready.get(id) ?? null : null));
  useEffect(() => {
    if (!id) return setM(null);
    let live = true;
    void loadModel(id).then((v) => live && setM(v));
    return () => {
      live = false;
    };
  }, [id]);
  return m;
}

/* ------------------------------------------------------------------ */
/* GLB helpers                                                         */
/* ------------------------------------------------------------------ */

/** The JSON chunk of a GLB file. */
export function readGlbJson(buf: ArrayBuffer): Record<string, unknown> {
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('Not a GLB file.'); // "glTF"
  const len = dv.getUint32(12, true);
  if (dv.getUint32(16, true) !== 0x4e4f534a) throw new Error('GLB has no JSON chunk.'); // "JSON"
  return JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, len)));
}
