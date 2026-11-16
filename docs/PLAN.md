# PLAN: fix file import (PNG, SVG, PDF, DXF)

Status: **awaiting user approval**. No code is written, moved or deleted until you approve this plan.
Branch: `fix/file-import`. The detailed drafts from each teammate are in `docs/plan-drafts/`. If they disagree with this file, this file wins.

## 1. Summary
- **Root cause** (see `docs/AUDIT.md`): an imported PNG or SVG is stored only as a background image (`ImportPage.tsx:171`). It never becomes `objects` or `zones`, and the 3D view draws only those, so you see a flat plane. DXF and PDF always end in `fail()` (`ImportPage.tsx:127-132`). The depth of 17 m instead of 16 m comes from an assumed 24 m width plus `Math.ceil` (`ImportPage.tsx:166-168`).
- **Approach**: a new local **Python FastAPI backend** with versioned routes (`/api/v1/...`), so later APIs (for example the simulation engine) can be added next to it. It works in two steps:
  1. `parse(file) → RawPrimitives` (lines, polygons, text, dimensions and units in the file's own coordinates).
  2. `map(raw, scale) → ImportResult` (the existing `FloorPlan` objects and zones, in metres).

  The frontend shows a review step, then calls the existing `replaceFloorPlan`. The 2D, 3D, nav grid and extrusion code stay as they are. There is no second pipeline.
- **Your decisions**:
  1. Python backend.
  2. Samples are in `test_case/`.
  3. PNG files are auto-traced for **walls and columns only**.
  4. The scale is **never assumed**.
  5. Low-confidence items **still import**, flagged.
  6. Zones **support polygons**.
  7. The reorganisation and this feature land on this branch before the team works on the code.
  8. **The current UI does not change.** Import is fitted into the screens, panels, controls and styles that already exist. There are no new screens, panels, editor controls or restyling. (Added after your review of this plan.)
- **Findings from the samples** (all read-only):
  - The SVG, PDF and PNG are one drawing marked "Not to scale". Its dimension labels and 2 m scale bar all agree on 93.43 px/m, so the backend **suggests** a scale from the labels and you confirm it.
  - The **DXF is a different plan**: about 12.1 × 8.6 m, with dimensions of 8.28, 8.38 and 11.35 m. It states its units (metres), so its scale is exact. Each sample is tested against its own expected values.
  - The PNG has no readable text (we do not add OCR), so its scale always comes from you.

## 2. Target folder structure (Phase 3, moves only)
```
frontend/   index.html package.json package-lock.json tsconfig.json vite.config.ts src/   (git mv, 100% renames)
backend/    pyproject.toml uv.lock .python-version
            app/main.py  app/models.py  app/api/v1/{__init__,import_parse,import_map}.py
            app/importers/{common,dxf,svg,pdf,png,parse}.py
            app/mapping/{scale,noise,walls,openings,objects,zones,geom}.py
            tests/
shared/     geometry.schema.json   (generated from backend/app/models.py, which defines the wire format)
fixtures/   store_24x16/ (one plan in 4 formats), test_case/ (copies), bad/, generate.py
docs/       AUDIT.md PLAN.md IMPORT.md CHANGE_REPORT.md
root:       README.md .gitignore skills-lock.json; 'import file/' and test_case/ stay untracked
```
- **Files that move:** `index.html`, `package.json`, `package-lock.json`, `tsconfig.json`, `vite.config.ts` and `src/` move into `frontend/`. Nothing else moves.
- **Config edits:**
  - `frontend/vite.config.ts` gains a proxy, `/api → http://localhost:8000`.
  - `.gitignore` gains the Python entries.
  - The README gets the new run commands and its wrong "PDF preview" claim is fixed.
- **Run commands** (two terminals):
  ```
  cd backend  && uv sync && uv run uvicorn app.main:app --reload --port 8000
  cd frontend && npm ci && npm run dev        # http://localhost:5173
  tests: (cd backend && uv run pytest)  (cd frontend && npm test)
  ```

## 3. Shared contract (Lead-owned: `backend/app/models.py` → `shared/geometry.schema.json`)
```
RawPrimitives {
  source:  { type: 'dxf'|'svg'|'pdf'|'png', fileName, page?: int }
  units:   { name: 'm'|'cm'|'mm'|'in'|'ft'|'px'|'pt'|null, metresPerUnit: float|null }
  bounds:  { minX, minY, maxX, maxY }            # file units, y DOWN (the DXF parser flips y)
  primitives: Primitive[]
  raster:  { pxWidth, pxHeight } | null
  warnings: string[]
}
Primitive { id, type: 'line'|'polyline'|'polygon'|'arc'|'circle'|'text'|'dimension', layer: str|null,
  points?: [x,y][], holes?: [x,y][][], closed?: bool, center?: [x,y], radius?, startAngle?, endAngle?,
  text?, fontSize?, angle?, fill?, stroke?, strokeWidth?,
  measurement?: float|null,     # dimension value in file units (DXF)
  measurementM?: float|null }   # the dimension label parsed to metres (SVG/PDF), e.g. "12.21 m" → 12.21

ImportResult {
  scale:  { metresPerUnit: float|null, source: 'file-units'|'dimension-text'|'user'|null,
            needsConfirmation: bool, evidence?: str }        # evidence, e.g. "12.21 m, 12.52 m (2 labels agree)"
  origin: { x, y }                                        # file units; plan (0,0) = top-left wall centreline
  floorPlan: { widthM, depthM, objects: FloorPlanObject[], zones: Zone[] }   # metres, never rounded
  warnings: string[]
}
```
- **Frontend schema additions** (`frontend/src/domain/types.ts`): all optional, so saved projects load with no migration.
  - `FloorPlanObject.confidence?: number` and `Zone.confidence?: number` (0–1; below 0.6 is "low").
  - `Zone.polygon?: {x,y}[]` in absolute metres. `x, y, width, depth` stay as the bounding box, so existing code keeps working.
- **Object values:**
  - Objects are complete `FloorPlanObject`s: `provenance: 'imported'`, `categoryId: null`, catalogue heights, and `permanent`/`locked` set on architecture.
  - Ids are stable (`imp-<kind>-<n>`), so mapping again with a new scale keeps the same ids.
- **Units rule** (decision 4):
  - DXF uses `$INSUNITS`.
  - An SVG with absolute `width`/`height` and a viewBox passes those units through.
  - The mapper uses file units only if the wall extent comes out between **2 and 500 m**. An A4 paper size fails this check and so is never used as the world scale.
  - Otherwise the scale comes from dimension labels: the median of the votes, `needsConfirmation: true`.
  - Otherwise `null`. The map step then returns empty objects, and the review asks for a known dimension.
- **Plan bounds** follow the sample's convention: **wall centrelines**, with no rounding. The 24 × 16 store comes out as exactly 24.0 × 16.0.
- **API:**
  - `POST /api/v1/import/parse` takes a multipart `file` and returns `RawPrimitives`.
  - `POST /api/v1/import/map` takes `{raw, metresPerUnit?}` and returns `ImportResult`.
  - `GET /api/v1/health`.
  - Errors are `{detail}` written for the user: 415 unsupported, 413 over 25 MB, 422 corrupt or unreadable.
  - `.jpg` and `.jpeg` take the PNG path. The file type is detected from its content (magic bytes), not its extension.

## 4. Tasks by teammate
### Lead / Architect
1. Write `backend/app/models.py` (Pydantic, the contract above) and generate `shared/geometry.schema.json`. This is done **first in Phase 4**, within the first hour, so everyone codes against it.
2. Own `backend/pyproject.toml` and `uv.lock` in Phase 4. Teammates ask the Lead and the Lead adds their dependencies, so the lock file never gets edit conflicts.
3. Own `backend/app/api/v1/__init__.py` (it includes the parse and map routers), `README.md`, `docs/IMPORT.md` and `docs/CHANGE_REPORT.md`.
4. Review each teammate's short plan before they code, run ponytail-review before each merge, and be the only one who talks to you.

### Repo Organiser (Phase 3, alone)
1. Record a baseline: tests 14/14, `tsc`, a `dist/assets` listing, and the sample store in 2D/3D.
2. `git mv` the files into `frontend/`, add the proxy and the `.gitignore` entries.
3. Create the backend skeleton (uv, Python 3.12, fastapi, uvicorn; pytest and httpx for dev) with **only** `/api/v1/health` and one test. Add `shared/.gitkeep` and update the README.
4. Verify:
   - every file under `frontend/` is a 100% rename;
   - tests 14/14 and `tsc` clean;
   - the `dist` asset sizes match the baseline;
   - health answers directly and through the proxy;
   - the sample store matches `positive_2d.jpg` and `positive_3d.jpg` by eye.
5. Commit `chore: split into frontend/ and backend/`, then unblock the others.

### Parsing Engineer (backend)
**Files:** `backend/app/importers/{__init__,common,dxf,svg,pdf,png,parse}.py`, `backend/app/api/v1/import_parse.py`.
- `common.py`: sniffs the file type from magic bytes, enforces the 25 MB limit, rejects SVGs with `<!DOCTYPE`/`<!ENTITY`, normalises colours, removes duplicate halo text and pairs dimension labels with lines. This pairing is the source of `measurementM`.
- **DXF** (ezdxf):
  - Reads LINE, LWPOLYLINE, POLYLINE, ARC, CIRCLE, TEXT, MTEXT, DIMENSION (value from `get_measurement()`) and HATCH boundaries, and expands blocks (INSERT).
  - Uses `$INSUNITS` for units, flips y, and uses `recover` mode for broken files.
- **SVG** (svgelements): resolves viewBox, transforms (including text matrices), clip paths and units. It drops invisible items, halo duplicates and the page-background rect.
- **PDF** (pdfplumber): reads vector paths and characters (grouped into strings). A page with fewer than 5 vector items and a large image is treated as a scan, rendered with pypdfium2 and sent down the PNG path.
- **PNG/JPG** (OpenCV headless):
  - flattens alpha, converts to grey and thresholds (grey below 230);
  - applies a morphological open to remove text and dimension lines;
  - runs `findContours(RETR_CCOMP)` and approxPolyDP, and outputs polygons **with holes** on layer `RASTER`.
- Saves the RawPrimitives JSON of each sample for the Mapper and QA, with the expected values from `plan-drafts/parsing.md`.

### Geometry Mapping Engineer (backend)
**Files:** `backend/app/mapping/{__init__,scale,noise,walls,openings,objects,zones,geom}.py`, `backend/app/api/v1/import_map.py`, `backend/tests/mapping/test_rules.py`.
- A pure function, with this rule: **a primitive becomes something only if a rule claims it**. Everything else is ignored and counted in one warning.
- **Scale:** follows the order in §3. If file units and the dimension labels disagree by more than 2%, keep the file units and require confirmation.
- **Noise:**
  - Drop anything outside the wall area +5%, and frames that enclose all the walls.
  - Drop layers named `DIM|TITLE|NORTH|LOGO|BORDER|FRAME|DEFPOINTS` (after they have been used for the scale).
  - Drop the scale bar (a thin bar with "0" and a length label), the north arrow (a small shape next to "N"), label boxes, and dimension ticks.
- **Walls:**
  - Candidates are wall layers, filled bands (0.05–0.6 m thick, aspect ≥3), double parallel lines, and thick strokes.
  - Bands that nearly fill their rectangle become one box (shapely's minimum rotated rectangle). L, U and ring shapes are split into boxes on a grid.
  - Duplicate boxes are removed.
  - Walls get a height of 3.2 m and are marked `permanent` and `locked`.
- **Openings:**
  - from layers (`DOOR|OPENING|WINDOW|GLAZ`);
  - from a gap of 0.7–6 m between collinear walls (the largest exterior gap becomes the entrance, the next the exit, the rest doors);
  - from door-swing arcs;
  - from thin rectangles inside a wall band (windows);
  - from "ENTRANCE"/"EXIT" text, which overrides the kind.

  Each opening gets the wall's rotation and depth, so `wallParts` cuts it out in 3D.
- **Columns:**
  - a square (0.2–1.2 m) or a circle (radius 0.1–0.6 m) becomes a pillar.
- **Fixtures:**
  - other closed rectangles of 0.2–10 m²;
  - near a wall and ≤0.6 m deep → shelf, 1.8–4 m long → gondola, otherwise fixture;
  - a layer or label named SHELF or GONDOLA overrides the kind.
- **Zones:** a room/zone layer, or a filled non-wall polygon of ≥1 m², becomes a zone with a `polygon` and its bounding box. Its name comes from a text inside it, skipping area and number texts.
- **Confidence:** base values per rule (layer 0.9, inferred 0.55–0.75), clamped to 0–1. Below 0.6 is flagged.
- **PNG:** the same rules on the `RASTER` polygons. Wall thickness is the median run length. Only walls and columns are mapped (decision 3).

### Frontend Engineer
**Rule (decision 8): the current UI does not change.** The landing page, drop zone, format chips, error box, review panel, editor, Inspector and 3D view keep their layout, controls and styles. Import is fitted into them. There are **no new components, CSS classes, panels or editor controls**.

**Files:**
- New: `frontend/src/api/importApi.ts` (no UI).
- Edit: `frontend/src/domain/{types,importers,geometry}.ts`, `frontend/src/pages/ImportPage.tsx`, `frontend/src/store/projectStore.ts`, `frontend/src/components/FloorPlanPreview.tsx`, `frontend/src/editor/{Canvas2D,Scene3D,actions}.ts(x)`.

**Tasks:**
1. Add the optional fields to `types.ts`, plus `LOW_CONFIDENCE = 0.6`.
2. Write `importApi.ts`, a typed `fetch` client. Its errors appear in the **existing** `landing-error` box with its "Choose another file" button:
   - backend down → "The import service is not running. Start it with `cd backend && uv run uvicorn app.main:app --port 8000`";
   - a 4xx → the server's `detail` text;
   - a timeout of 60 s → a timeout message.
3. In `ImportPage`, keep the existing flow and phases (`feeding → processing → review → success`), the mascot and the browser-side checks.
   - In `processing`, call `parse` → `map`.
   - Remove only the DXF/PDF `fail()` branches. The existing file input already accepts `.dxf .svg .pdf .png .jpg`, and the chips already list them.
4. **The review step reuses the existing review panel** (`landing-review`, same layout and classes):
   - **Left box:** shows the detected walls, zones and fixtures with the existing `FloorPlanPreview` instead of the raw `<img>`. For raster files it still shows the image for two-point calibration.
   - **Right side:** keeps the existing `Segmented` and `Field`/`NumberInput` controls. The two options become:
     - **"From drawing"**: the file's units or the suggested scale, prefilled with the evidence ("from '12.21 m'") as the existing hint text;
     - **"Calibrate"**: the existing two-point calibration, unchanged.

     "Assume width" and its 24 m default go away (decision 4). Changing the scale maps again without uploading the file again.
   - **Hint line:** the existing `landing-scale-hint` shows a one-line summary such as "8 walls · 5 zones · 36 fixtures · 3 to check".
   - **Confirm:** the existing **Confirm & open Design** button, disabled until the scale is set.
5. **Editing happens in the existing editor** (decision 5) with the existing tools: select, move, delete, draw, and Inspector category and size fields. The review panel gets no list for re-labelling or deleting, because that would be new UI.
6. **Flag low confidence without new UI.**
   - Each low-confidence item's name gets " (check)", for example "Wall (check)", so it shows in the existing Inspector title and object labels.
   - Low-confidence items stay **unlocked**, so they can be moved or deleted straight away.
   - The count goes in the review hint line and in `source.notes`.
7. Confirm with `replaceFloorPlan({...emptyFloorPlan(name, widthM, depthM), objects, zones, underlay, source})`, with **unrounded** sizes. A zone label that matches a category name (ignoring case) gets that `categoryId`, so zones are tinted like `positive_3d.jpg`.
8. **Polygon zones** use the **same colours, opacity and dash styles** as today's rectangle zones. Only the shape is different.
   - `FloorPlanPreview` draws a `<polygon>`;
   - `Scene3D` uses `THREE.Shape`;
   - `Canvas2D` draws a closed Konva `Line` (move only; the resize handles are hidden for polygon zones).
   - Add the `pointInZone`, `translateZone` and `zoneArea` helpers in `geometry.ts`, and use them in Canvas2D and `actions.ts`.
   - `navgrid.ts` does not read zones, so it does not change. Rectangle zones render exactly as before.
9. Fix audit finding 4, with no visible change:
   - downscale raster underlays to 2000 px WebP;
   - keep an SVG underlay only if it is under 1 MB;
   - DXF and PDF need no underlay;
   - in the persist `storage`, catch `QuotaExceededError`, save again without the underlay and warn once with `window.alert`, the same pattern as the existing `window.confirm` prompts.

**New dependencies:** none.

### QA / Verifier
**Files:** `fixtures/**`, `backend/tests/**` except `tests/mapping/`, and `frontend/src/test/{fixtureSource,importApi,importReview,zonePolygon,sampleRegression}.test.ts`. QA owns all new frontend tests, and the existing `domain.test.ts` is not changed.
1. **Fixtures first (day 1):**
   - `fixtureSource.test.ts` writes `fixtures/store_24x16/store.json` from `sample.ts`, and fails if the two drift apart.
   - `fixtures/generate.py` (dev-only `uv run --with ezdxf --with reportlab --with pillow`) writes the same store in four formats:
     - DXF: layered, `$INSUNITS=6`;
     - SVG: `24000mm`, viewBox in mm;
     - PDF: reportlab, 1:100, no units, so the scale comes from the "24.0 m" label;
     - PNG: Pillow, 50 px/m.
   - Also `bad/` files (truncated, garbage, wrong extension, empty, no geometry, `.glb`) and copies of `test_case/` with an `expected.json`.
2. **pytest:**
   - **Per format:** units, scale source, counts, and the store mapping to **24.0 × 16.0 m ±1%** (PNG ±2%, never 17). The expected objects:
     - 8 walls, 4 columns;
     - an entrance and an exit, in the right places, which proves the y-flip;
     - 2 windows, 36 fixtures in total;
     - 5 labelled zones.
   - **test_case:** check the room zone's size (the inner room in SVG/PDF/PNG, 12.21 × 12.72 m in plan, from 155.32 m²). Do not check the plan bounds. The DXF is checked against its own values.
   - **Bad files and API:** 415/413/422 with no traceback, mapping again with double the scale gives 48 × 32, the output matches the schema, and an unversioned route returns 404.
3. **vitest:** the API client (mocked `fetch`), the conversion of an import result to a plan (24/16 exact, confirm blocked until the scale is confirmed), polygon zone helpers, old projects loading, and a geometry snapshot of the sample plan.
4. **Visual check:** no Playwright, to avoid a 150 MB browser download. Using the Chrome tools in this session, import each fixture and save 2D/3D screenshots to `docs/qa-shots/`, which is git-ignored because of the NDA. Read sizes and counts from `window.__retail` and compare against `positive_2d.jpg` and `positive_3d.jpg`.

## 5. File ownership map (one owner per file)
| Owner | Files |
|---|---|
| Organiser (Phase 3 only) | all moves, `frontend/vite.config.ts`, `.gitignore`, backend skeleton, `shared/.gitkeep`, then hands `README.md` to the Lead |
| Lead | `backend/app/models.py`, `backend/app/main.py`, `backend/app/api/v1/__init__.py`, `backend/pyproject.toml`, `backend/uv.lock`, `shared/geometry.schema.json`, `README.md`, `docs/*.md` |
| Parsing | `backend/app/importers/*`, `backend/app/api/v1/import_parse.py` |
| Mapping | `backend/app/mapping/*`, `backend/app/api/v1/import_map.py`, `backend/tests/mapping/*` |
| Frontend | `frontend/src/api/*`, `frontend/src/components/FloorPlanPreview.tsx`, `frontend/src/domain/{types,importers,geometry}.ts`, `frontend/src/pages/ImportPage.tsx`, `frontend/src/store/projectStore.ts`, `frontend/src/editor/{Canvas2D,Scene3D,actions}` (no CSS, no new components; `Inspector.tsx` and `index.css` are not touched) |
| QA | `fixtures/**`, `backend/tests/**` (except `mapping/`), `frontend/src/test/*` (new files), `backend/tests/test_health.py` once the Organiser is done |

## 6. Sequence
1. **Phase 3:** the Organiser works alone, verifies and commits. Nobody else edits files.
2. **Phase 4, in parallel:**
   - The Lead commits `models.py` and the schema first.
   - Then Parsing, Mapping, Frontend and QA work at the same time. Each files a short plan with the Lead before coding.
   - Each codes against the contract with stubs: Mapping uses hand-made RawPrimitives until Parsing's sample JSON lands, Frontend mocks `/api`, and QA builds fixtures on day 1.
   - Each runs ponytail-review on their diff before hand-off. Commits are per teammate.
3. **Phase 5:** QA runs the checklist and the Lead runs a final ponytail-review.
4. **Phase 6:** the change report and `docs/IMPORT.md`.

## 7. New dependencies (backend only; all permissive; no AGPL)
| Package | Licence | Size (approx) | Why |
|---|---|---|---|
| fastapi (+starlette, pydantic) | MIT / BSD-3 / MIT | ~6 MB | API framework |
| uvicorn | BSD-3 | 0.3 MB | dev server |
| python-multipart | Apache-2.0 | small | file uploads |
| ezdxf (+numpy, pyparsing, fonttools) | MIT | ~5 MB | DXF |
| svgelements | MIT | 0.2 MB | SVG paths, transforms, units |
| pdfplumber (+pdfminer.six, pypdfium2, Pillow) | MIT / Apache-BSD / HPND | ~12 MB | PDF vectors, text, scanned-page render |
| opencv-python-headless | Apache-2.0 | ~40 MB | PNG tracing |
| shapely | BSD-3 | 2.5 MB | rectangles, containment, polygons |
| dev: pytest, httpx, reportlab | MIT / BSD-3 / BSD | ~8 MB | tests and fixture generation |

There are no new frontend dependencies.

## 8. Risks and open questions
1. **Heuristics on real client drawings.** Expect many low-confidence items, which is by design (decision 5). Shelf vs gondola vs table cannot be told apart from a plain box unless the layer or label says so.
2. **The DXF sample is a different plan from the SVG, PDF and PNG.** *You answered:* all four must simply import successfully; nobody needs a matching export. Each sample is tested against what is actually in that file.
3. **PNG accuracy.** There is no OCR, so the scale always comes from the user. Tracing gets ±2% at best. Fixtures, openings and zones in a PNG are drawn by hand.
4. **No new UI means review is light.** The review panel shows the detected plan and a count, but changing an item's type means deleting it and redrawing it with the existing tools, because the Inspector cannot change an object's kind today. Low-confidence items are marked only by " (check)" in their name, not by a new colour.
5. **Polygon zones can be moved and deleted but not resized** in the 2D editor in this phase.
6. **OpenCV adds about 40 MB** to the backend install. That is fine for a local tool.
7. **Running locally needs two processes** (backend and frontend). If the backend is not running, the frontend says so.
8. *You answered:* `test_case/` is team-made and not under the NDA, so it can be committed; QA commits copies in `fixtures/test_case/`. You will delete `import file/`, `docs/` and `test_case/` yourself before pushing. So **no code, test or script may depend on those three folders**: tests read only `fixtures/`, and run instructions go in `README.md`.

**Approved by the user on 2026-11-16** ("add these changes in and run the plan").

## 9. Done criteria (Phase 5 checklist, per format: PNG, SVG, PDF, DXF)
- [ ] The import is accepted, or fails with a clear message for a corrupt or unsupported file.
- [ ] The 2D plan shows walls, zones (with labels), fixtures, columns and doors, like `positive_2d.jpg`. PNG: walls and columns only, by design.
- [ ] The 3D view shows extruded walls, fixtures, tinted zones and door openings, like `positive_3d.jpg`. It is not a flat plane.
- [ ] Dimensions match the source: the 24×16 fixture reads **24.0 × 16.0 m**, not 17.0.
- [ ] Existing (non-imported) plans render exactly as before (geometry snapshot plus a visual check).
- [ ] **The UI is unchanged:** `git diff` shows no changes to `index.css`, `Inspector.tsx`, `ToolPanel.tsx`, `AppShell.tsx` or `components/ui`, and no new components. The landing page, review panel and editor look the same as before, apart from the import content shown inside them.
- [ ] `uv run pytest`, `npm test` and `tsc` all pass, and the final ponytail-review has no blocking findings.
