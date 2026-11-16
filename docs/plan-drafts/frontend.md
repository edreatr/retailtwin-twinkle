# Frontend draft (import UI and wiring)

All paths are after the move (`frontend/...`). No new npm dependency: `fetch`, `DOMParser`, canvas and `THREE.Shape` are enough.

## 1. Tasks
1. **Types** (`types.ts`): add optional `confidence?: number` to `FloorPlanObject` and `Zone`, and `polygon?: {x,y}[]` to `Zone`. Add `export const LOW_CONFIDENCE = 0.6`. No migration, so old projects still load.
2. **API client** (`src/api/importApi.ts`, about 60 lines): hand-written `RawPrimitives` and `ImportResult` types that mirror `shared/geometry.schema.json`, plus `health()`, `parseFile(file)` (multipart) and `mapRaw(raw, metresPerUnit?)`. Every call uses `AbortSignal.timeout(60s)`. Errors become one `ImportApiError(message)`:
   - `fetch` throws or `/api` returns 502/504 → "The import service is not running. Start it with `cd backend && uv run fastapi dev` and try again."
   - 4xx → show the server's `detail` text (for example corrupt or unsupported file).
   - timeout → "The file took too long to read."
3. **Vite proxy**: add `server.proxy: { '/api': 'http://localhost:8000' }` to `vite.config.ts`.
4. **Formats** (`importers.ts`): DXF, SVG, PNG, JPG and PDF become `support: 'geometry'`, with updated `detail` text. GLB, GLTF and OBJ stay `planned`. Keep `inspectDxf` (it is tested). Make `inspectSvg` also return the viewBox `x, y`, which is needed to place the underlay.
5. **ImportPage flow** (a small diff): keep the client checks (extension, empty file, 25 MB, and image decode for PNG/JPG, so a corrupt image fails fast). Then run `parseFile` → `mapRaw(raw)` → phase `review`. Remove the DXF/PDF `fail()` branches, the "Assume width" mode and the 24 m default (**never assume a scale**). Show the `<ImportReview>` panel where the old review section was.
6. **Review panel** (new `src/components/ImportReview.tsx`):
   - **Scale step first.** It shows the scale source:
     - *file units*: "1 unit = 1 m (from file)", ready to confirm;
     - *dimension-text*: "Suggested from '12.21 m'", prefilled but not confirmed;
     - *none*: the user must type a known value.
   - The input is "Drawing width = __ m". From it, `metresPerUnit = W / (bounds.maxX - bounds.minX)`. For raster files it also keeps the existing two-point calibration (that code moves here from ImportPage). **Apply** calls `mapRaw(raw, mpu)` again. The file is not uploaded again.
   - **Edit step.** Build a draft `FloorPlan` and render it with the existing `FloorPlanPreview` (in metres). The source sits under it:
     - PNG, JPG, SVG: as the `underlay`;
     - DXF, PDF: as faint raw primitives passed in as `children`.

     Clickable hit shapes go on top. Items with confidence below 0.6 get an amber dashed outline and are listed first.
   - **List.** Each row has a kind `<select>` (objects, using `ObjectKind`), a category `<select>` (from `project.context.categories`), the confidence %, and a delete button. Clicking a row highlights that item in the preview.
   - If the user changes the scale after editing, show a confirm: "Re-mapping resets your edits."
   - **Confirm** is disabled until the scale is confirmed. It returns the `FloorPlan`.
7. **Confirm** (ImportPage): `replaceFloorPlan({ ...emptyFloorPlan(name, widthM, depthM), objects, zones, underlay, source })`.
   - `widthM` and `depthM` come from `ImportResult` **unrounded** (fixes audit finding 2).
   - `source` is `{ type, fileName, status: 'confirmed', scaleConfirmed: true, notes: [scale source, ...warnings] }`.
   - Nothing else changes, so the 2D, 3D and nav grid code paths stay the same.
8. **Underlay size** (audit finding 4):
   - (a) Downscale PNG/JPG to a long edge of at most 2000 px with a canvas, then call `toDataURL('image/webp', 0.85)`. A line drawing then takes about 0.2–0.5 MB.
   - (b) Keep the SVG underlay only if it is under 1 MB. DXF and PDF have no underlay, because the geometry is enough.
   - (c) In `projectStore.ts`, use a custom persist `storage`. If `setItem` throws `QuotaExceededError`, save again with `underlay: null` and show one `window.alert`: "Reference image too large to autosave; it stays until reload and is included in Export." This avoids silent data loss.
9. **Polygon zones in renderers:**
   - `FloorPlanPreview`: draw `<polygon>` when `z.polygon` is set.
   - `Scene3D`: build a `THREE.Shape` from `(x, -y)` points, then `<shapeGeometry args={[shape]}>` with rotation `-PI/2` at `[0, 0.012, 0]`.
   - `Canvas2D`: draw a closed Konva `Line` with the same props as the rect. Dragging translates the polygon. The Transformer gets `resizeEnabled={false}` when the selection is a polygon zone.
10. **Zone helpers** (`geometry.ts`): `pointInZone(p, z)` (ray casting when there is a polygon, otherwise the box), `translateZone(z, dx, dy)` and `zoneArea(z)` (shoelace formula).
    - Use `pointInZone` in Canvas2D:145 (the category auto-assign).
    - Use `translateZone` in Canvas2D drag and in `actions.ts` nudge and duplicate.
    - **Note:** `navgrid.ts` never reads zones, so it needs no change. The reachability check in `progress.ts` uses the zone's bbox centre and `nearestWalkable`, which is acceptable.
11. **Confidence in the editor:**
    - `Canvas2D` gives objects and zones below 0.6 an amber (`#d17a00`) dashed stroke.
    - The `Inspector` shows a "Low confidence 45%" badge and a "Mark as checked" button that clears `confidence`.
    - For a polygon zone, the Inspector shows the vertex count and the polygon area. Width and depth are disabled, and the centre X/Y fields translate the zone.
12. **Self-check:** `tsc` and the existing 14 vitest tests stay green, and I add one test for `pointInZone`/`zoneArea` with an L-shape. QA owns the per-format import tests.

## 2. Files (one owner: Frontend)
- New: `frontend/src/api/importApi.ts`, `frontend/src/components/ImportReview.tsx`
- Edit:
  - `frontend/src/domain/types.ts`, `frontend/src/domain/importers.ts`, `frontend/src/domain/geometry.ts`
  - `frontend/src/pages/ImportPage.tsx`, `frontend/src/store/projectStore.ts`
  - `frontend/src/components/FloorPlanPreview.tsx`, `frontend/src/editor/Canvas2D.tsx`, `frontend/src/editor/Scene3D.tsx`, `frontend/src/editor/Inspector.tsx`, `frontend/src/editor/actions.ts`
  - `frontend/vite.config.ts` (the proxy line only; the Organiser owns the move)
  - one test in `frontend/src/test/domain.test.ts` (or QA owns that file; Lead decides)
- Not touched: `navgrid.ts` (it never reads zones).

## 3. New dependencies
None. PDF and DXF previews are drawn from the `RawPrimitives` the backend returns, so pdf.js is not needed.

## 4. Hand-offs
- **From Backend:**
  - `/parse`, `/map` and `/health` exactly as in the contract.
  - Errors are `{detail: string}` with 4xx, written for the user.
  - `.jpg/.jpeg` are accepted as the raster (`png`) path. Fallback: I re-encode JPG to PNG in a canvas before upload.
  - `ImportResult.floorPlan.objects` are complete `FloorPlanObject`s (id, name, height, locked, visible, permanent, `provenance: 'imported'`, `categoryId: null`).
- **From the Lead or Backend (contract gap):**
  - (a) Where is the floorPlan origin in file units? I propose `(bounds.minX, bounds.minY)`, so `metres = (p - min) * mpu`. I need it to align the source preview and the underlay.
  - (b) What does `/map` return when the scale is unknown and nothing is suggested? I propose: `scale.metresPerUnit = null`, `needsConfirmation = true`, and empty `objects/zones`. The review then shows only the source in file units until the user enters a width.
  - (c) The suggested scale goes in `scale.metresPerUnit` with `source: 'dimension-text'` and `needsConfirmation: true`. The text it came from goes in `warnings` or in a new optional `scale.evidence` string.
- **From the Organiser:** the final paths and the `npm` scripts after the move.
- **To QA:** the error strings for backend-down, corrupt and unsupported files. The stable test IDs `data-testid="import-review"`, `"scale-input"`, `"confirm-import"` and the per-item `"review-item-<id>"`. The review shows the low-confidence count.

## 5. Risks and open questions
- Re-mapping after a scale change throws away edits made in review. This is accepted for now (the user gets a warning). Upgrade later: keep edits keyed by primitive id.
- Polygon zones cannot be resized in the 2D editor in this phase. They can only be moved or deleted.
- The `/parse` call for a 25 MB PNG plus OpenCV may take several seconds. I show the existing "processing" state and do not add a progress bar.
- A downscaled underlay loses detail on very large sheets. That is acceptable for a reference image.
- Should `progress.ts` add a "N items still low-confidence" warning? It is cheap, but nobody asked for it, so I skip it unless the Lead wants it.
