import { afterEach, describe, expect, it, vi } from 'vitest';
import { ImportApiError, health, mapRaw, parseFile, type RawPrimitives } from '../api/importApi';

const raw: RawPrimitives = { source: { type: 'svg', fileName: 'a.svg' }, units: { name: 'mm', metresPerUnit: 0.001 }, bounds: { minX: 0, minY: 0, maxX: 1, maxY: 1 }, primitives: [], warnings: [] };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const mockFetch = (impl: (url: string, init?: RequestInit) => Promise<Response>) => {
  const f = vi.fn(impl);
  vi.stubGlobal('fetch', f);
  return f;
};

afterEach(() => vi.unstubAllGlobals());

describe('import API client', () => {
  it('posts the file as multipart to the versioned parse route', async () => {
    const f = mockFetch(async () => json(200, raw));
    const file = new File(['<svg/>'], 'a.svg', { type: 'image/svg+xml' });
    await expect(parseFile(file)).resolves.toEqual(raw);
    const [url, init] = f.mock.calls[0];
    expect(url).toBe('/api/v1/import/parse');
    expect(init?.method).toBe('POST');
    expect((init?.body as FormData).get('file')).toBeInstanceOf(File);
  });

  it('sends raw and the scale to the map route, and omits an unset scale', async () => {
    const f = mockFetch(async () => json(200, { ok: 1 }));
    await mapRaw(raw, 0.002);
    await mapRaw(raw);
    expect(f.mock.calls[0][0]).toBe('/api/v1/import/map');
    expect(JSON.parse(f.mock.calls[0][1]!.body as string)).toEqual({ raw, metresPerUnit: 0.002 });
    expect(JSON.parse(f.mock.calls[1][1]!.body as string)).toEqual({ raw });
  });

  it('shows the server detail for a 4xx', async () => {
    mockFetch(async () => json(415, { detail: 'This file type is not supported.' }));
    await expect(parseFile(new File(['x'], 'a.glb'))).rejects.toThrow('This file type is not supported.');
  });

  it('a 4xx without a detail still gives a readable message', async () => {
    mockFetch(async () => new Response('oops', { status: 422 }));
    await expect(parseFile(new File(['x'], 'a.dxf'))).rejects.toBeInstanceOf(ImportApiError);
  });

  it.each([502, 503, 504])('proxy %i means the backend is down', async (status) => {
    mockFetch(async () => new Response('', { status }));
    await expect(parseFile(new File(['x'], 'a.dxf'))).rejects.toThrow(/^The import service is not running/);
  });

  it('a network error means the backend is down', async () => {
    mockFetch(async () => { throw new TypeError('Failed to fetch'); });
    await expect(mapRaw(raw)).rejects.toThrow(/^The import service is not running/);
    await expect(health()).resolves.toBe(false);
  });

  it('a timeout says it took too long', async () => {
    mockFetch(async () => { throw new DOMException('timed out', 'TimeoutError'); });
    await expect(parseFile(new File(['x'], 'a.pdf'))).rejects.toThrow(/took too long/);
  });

  it('health is true when the backend answers', async () => {
    const f = mockFetch(async () => json(200, { status: 'ok' }));
    await expect(health()).resolves.toBe(true);
    expect(f.mock.calls[0][0]).toBe('/api/v1/health');
  });
});
