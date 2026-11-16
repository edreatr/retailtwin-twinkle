# Phase 1 Audit: file import

Branch `fix/file-import`, based on `d9990a8`. This is a read-only audit; no code was changed. Baseline: `vitest` passes 14/14 and `tsc --noEmit` is clean.
Assumed load: one designer at a time, running locally in their own browser. There is no server and there are no shared users.

## What this repo does
A single-page React app for planning a retail store. You import or draw a floor plan, edit it in a 2D canvas, and see it as an extruded 3D scene. Then you set the shopper context and scenarios. The simulation and results stages are placeholders.

## Stack and entry points
- React 18, TypeScript (strict), Vite 8, Tailwind 4, Zustand (persisted to `localStorage`), Konva (2D), three.js / R3F / drei (3D), Vitest.
- Entry: `index.html` → `src/main.tsx` → `src/App.tsx`. The app is routed by URL hash: `#/import` (landing), then `editor`, `context`, `scenario`, `simulation`, `results`.
- **There is no backend.** Everything runs in the browser and nothing calls `fetch`. Persistence is `localStorage` (`src/store/projectStore.ts:166`) plus JSON export.
- Front end vs back end: every file in `src/` is front end. `src/domain/` is pure TypeScript with no React and could be shared.

## The shared geometry model (`src/domain/types.ts`)
- Units are metres, with +x east and +y south. Rotation is in degrees, clockwise (`types.ts:1-5`).
- `FloorPlan { widthM, depthM, wallHeight, objects[], zones[], walkpaths[], underlay, source, layoutVersion }` (`types.ts:93-107`).
- `FloorPlanObject` is an **oriented box**: centre `x,y`, `rotation`, `width`, `depth`, `height`, `kind`, `categoryId`, `provenance` (`types.ts:26-42`). The kinds are `wall | door | entrance | exit | window | pillar | shelf | gondola | fixture` (`types.ts:14-23`).
  - A wall is a box whose width runs along the wall's length.
  - Openings (door, entrance, exit, window) are separate boxes that sit on a wall. The 3D view cuts them out of that wall (`Scene3D.tsx:22 wallParts`).
- `Zone` is an **axis-aligned rectangle** only: centre plus width and depth (`types.ts:47-56`). Polygon zones cannot be represented.
- `Underlay { dataUrl, widthM, pxWidth, pxHeight, opacity, offsetX, offsetY }` is a reference image (`types.ts:69-80`).
- `Provenance` already includes `'imported' | 'inferred'` (`types.ts:12`), so imported items can be flagged without a schema change.
- Default sizes per kind are in `src/domain/catalogue.ts`; for example, walls are 3.2 m high.
- Everything reads `project.floorPlan` and nothing else: the 2D canvas, 3D view, nav grid, preview and checks.

## How PNG and SVG flow today
1. **Upload**: `src/pages/ImportPage.tsx:113 prepareFile` checks the extension, size (25 MB limit) and support level against `FORMATS` (`src/domain/importers.ts:13-22`).
2. **SVG**: `inspectSvg` (`importers.ts:81`) reads only the viewBox (or width and height) and counts elements. **No geometry is extracted.** PNG is decoded only to read its pixel size (`ImportPage.tsx:137-148`).
3. **Review**: the user picks either "Assume width" (24 m by default) or "Calibrate" (two points plus a known distance) (`ImportPage.tsx:344-355`).
4. **State**: `confirmImport` (`ImportPage.tsx:159-188`) calls `replaceFloorPlan` with `emptyFloorPlan(...)`. The plan has `objects: []` and `zones: []`, and the file is attached only as `underlay` (`:168-171`). The note it writes says so directly: *"Reference underlay only — trace walls…"* (`:178`).
5. **2D**: the underlay image is drawn under an empty plan (`src/editor/Canvas2D.tsx:355-362`, `src/components/FloorPlanPreview.tsx:33-34`). You can see the image, but no objects exist.
6. **3D**: `StoreScene` (`src/editor/Scene3D.tsx:263+`) draws a floor plane of `W × D` (`:302-305`), then the zones and objects. **The underlay is never read in 3D.** With no objects, the result is the flat grey plane in `negative_import_svg_3d.jpg`.

## Why the depth reads 17.0 m instead of 16.0 m
`ImportPage.tsx:166-168`: `depthM = widthM * heightPx / widthPx`, then `emptyFloorPlan(..., Math.ceil(widthM), Math.ceil(depthM))`.
- Any SVG whose viewBox is even slightly taller than 2:3 (for example, a margin or stroke padding) gives a depth such as 16.1 m, which is rounded **up** to 17.
- If the SVG has no viewBox and no numeric width or height, the size falls back to 1000×700 (`importers.ts:87-88`), which gives 16.8 m and also rounds to 17.
- The width is not read from the file. It is *assumed* to be 24 m unless the user calibrates, and SVG units such as mm or cm are ignored.
- The plan bounds are rounded but the underlay is not, so the image and the room are slightly different sizes.

## Why PDF and DXF are rejected
- **DXF**: `inspectDxf` (`importers.ts:44`) counts entities, layers and `$INSUNITS`. Then `ImportPage.tsx:127-131` **always** calls `fail(...)`: *"geometry conversion is not supported yet"*. No parser turns DXF into geometry.
- **PDF**: `ImportPage.tsx:132` fails straight away. `FORMATS` calls it "preview", but no preview or rasterising code exists. The README claims "PDF preview" under Import, which is out of date.
- GLB, GLTF and OBJ are rejected as `planned` (`:120`). That is out of scope.

## Hypothesis: **confirmed**, with one refinement
PNG and SVG are stored only as an `Underlay` image (`ImportPage.tsx:171`) and are never converted into `objects` or `zones`. Because 3D draws only `objects` and `zones` (`Scene3D.tsx:311-330`), the result is a flat plane. PDF has no import path. DXF has a metadata reader (`importers.ts:44`) but no conversion, and is then rejected. The 3D extrusion itself works and needs no change: it already handles walls, cut-out openings, pillars, fixtures and tinted zones correctly for the sample.

## Audit findings (ponytail-audit)

### Must fix
1. **Imports produce no geometry** (`ImportPage.tsx:159-188`)
   - **What this is:** The confirm step builds the plan from the uploaded file.
   - **Problem:** It always builds an empty plan with only an image underlay, so 3D shows a bare floor and the nav grid has no walls or entrance.
   - **Fix:** Have an importer return `objects` and `zones` in the existing model and pass them into `replaceFloorPlan`. This is Phase 4.
   - **If we skip it:** The core feature does not work.
2. **Plan depth rounded up to the next whole metre** (`ImportPage.tsx:168`)
   - **What this is:** It sets the room size from the image's aspect ratio.
   - **Problem:** `Math.ceil` turns 16.05 m into 17 m, and the underlay keeps the unrounded size, so the two no longer match.
   - **Fix:** Take the bounds from the file's units, or from the extent of the mapped walls, and do not round.
   - **If we skip it:** Every import is the wrong size, which is the 17.0 m bug.
3. **DXF and PDF always rejected** (`ImportPage.tsx:127-132`)
   - **What this is:** Format handling.
   - **Problem:** Both formats end in `fail()`, even for a valid file.
   - **Fix:** Route both through the new parse → map flow.
   - **If we skip it:** Half of the required formats are missing.

### Should fix
4. **A large underlay can break autosave** (`projectStore.ts:166`, `ImportPage.tsx:17,171`)
   - **What this is:** The whole project, including the underlay `dataUrl`, is saved to `localStorage`.
   - **Problem:** The upload limit is 25 MB, but `localStorage` is usually limited to about 5 MB. A large PNG becomes an even larger base64 string, and the save then fails with a quota error. Most likely the project is quietly not saved, so after a reload you see the previous project. I inferred this from the limits and did not run it.
   - **Fix:** Downscale the underlay before storing it, or keep the underlay out of `localStorage` (only in exported JSON). This matters more once PDF pages are rasterised to an underlay.
   - **If we skip it:** Users lose their work on reload after importing a large image.
5. **The import scale maths and the SVG inspector have no tests** (`src/test/domain.test.ts:107-115`)
   - **What this is:** Only `inspectDxf` is tested.
   - **Problem:** The 17 m bug would have been caught by one test that imports a 24×16 drawing.
   - **Fix:** Add one test per format in which the 24×16 fixture gives `widthM=24` and `depthM=16`. That is QA's job in Phase 4.
6. **Zones can only be rectangles** (`types.ts:47-56`)
   - **What this is:** The zone schema.
   - **Problem:** A closed L-shaped zone polygon from DXF or SVG cannot be stored, and the mapper would have to replace it with its bounding box.
   - **Fix:** Use the bounding box and flag the zone as low-confidence. Only extend the schema if you want polygon zones; that is a question for you below.
7. **README out of date** (`README.md`, "Import" bullet)
   - **Problem:** It claims PDF preview works, but the code rejects PDFs.
   - **Fix:** Update it with the reorganisation.

Verdict: the 3D pipeline is fine. Imports never create geometry, so fix #1–#3 first.
Not checked: Konva and three.js rendering at runtime (read the code, did not click through), the Context, Scenario, Simulation and Results pages, CSS, and the landing animations.
