# Change report: file import (branch `fix/file-import`)

## Overview
Before this change, importing a PNG or SVG kept the file only as a background image, so 3D showed a bare grey floor. The depth also read 17.0 m instead of 16.0 m: the width was assumed to be 24 m and the depth was rounded up with `Math.ceil`. DXF and PDF were always rejected.

Now a local FastAPI backend reads DXF, SVG, PDF (vector and scanned), PNG and JPG. It maps them into the app's **existing** model: walls, entrances, exits and doors, windows, pillars, fixtures, and polygon zones, in metres and never rounded. The review step lives in the existing landing panel, and the existing 2D, 3D and nav-grid code render the result with no special cases.

The repo is now split into `frontend/` and `backend/`, with `shared/` for the contract. Other than the import content, the UI is unchanged (decision 8).

## Plan vs actual
| PLAN.md item | Status | Notes |
|---|---|---|
| Phase 3: reorganise | Done (`f74a045`) | 39 files moved unchanged (100% renames), tests 14/14, same JS bundle size. The CSS is 42 bytes smaller only because Tailwind no longer scans README/docs (unused `.shrink` and `.resize`). |
| Contract: models.py, schema, route stubs | Done (`3283b96`) | Added `holes`, `fontSize`, `angle`, `measurementM`, `origin` and `scale.evidence`, as the teammates asked. |
| Parsing, all formats | Done (`d8e4ecf`) | **Changed:** images over 80 megapixels get a 422 (memory guard). DXF labels are not paired, because DXF has real DIMENSION entities. |
| Mapping | Done (`7ff9242`) | **Changed:** named layers decide what shapes are. A non-layer zone needs a translucent fill or more than 10 m². Pillars are 0.2–1.0 m, not 1.2 m, so a 1.2 m table is not taken for a pillar. Raster wall thickness uses a grid split instead of the median run length. **Dropped:** windows from thin parallel lines, which were not in the plan. |
| Frontend: import flow in the existing UI, polygon zones, quota fix | Done (`926f538`) | **Changed:** DXF/PDF previews are drawn from the parsed shapes, so Calibrate works for every format. The Inspector still shows bounding-box area for polygon zones, because decision 8 keeps the Inspector as it is. |
| QA: fixtures, tests, visual check | Done (`e4973ea`, `79375cc`, `40e6e20`) | **Changed:** Playwright is not a project dependency. The visual check used a temporary headless Chromium in the Lead's scratchpad, with your approval, and it has been removed. |
| Lead fixes from Phase 5 | Done (`fcb3b97`, `1dc1411`) | Imported fixtures take their zone's category, so shelves are coloured as in `positive_3d.jpg`. Files without a scale open in Calibrate (see the review below). |
| README, IMPORT.md, this report | Done | |

## Repo restructure
| Before | After |
|---|---|
| `index.html`, `package.json`, `package-lock.json`, `tsconfig.json`, `vite.config.ts`, `src/` | `frontend/…` (Vite proxies `/api` to `:8000`) |
| (none) | `backend/` (FastAPI, uv, Python 3.12), `shared/geometry.schema.json`, `fixtures/` |

Run commands (two terminals):
```
cd backend  && uv sync && uv run uvicorn app.main:app --reload --port 8000
cd frontend && npm ci && npm run dev          # http://localhost:5173
cd backend && uv run pytest   ·   cd frontend && npm test
```
Node 22 is needed. On this Mac it is at `~/.local/node-v22.23.5-darwin-arm64/bin`, which is not on the PATH yet.

## Changes by teammate
**Repo Organiser:** `f74a045`
- Moved the app into `frontend/` (pure renames).
- `frontend/vite.config.ts`: the `/api` proxy.
- `.gitignore`: Python entries.
- `backend/pyproject.toml`, `uv.lock`, `.python-version`: the backend project.
- `backend/app/main.py`, `app/api/v1/__init__.py`, `tests/test_health.py`: app, health route and its test.
- `README.md`: run commands.

**Lead:** `3283b96`, `fcb3b97`, `1dc1411`, plus docs
- `backend/app/models.py`: the wire contract.
- `shared/geometry.schema.json`: generated from it.
- `backend/app/api/v1/{__init__,import_parse,import_map}.py`: route stubs and registration.
- `backend/pyproject.toml`: all the dependencies.
- `frontend/src/domain/importers.ts`: fixture category from the zone it stands in.
- `frontend/src/pages/ImportPage.tsx`: open files without a scale in Calibrate.
- `README.md`, `docs/AUDIT.md`, `PLAN.md`, `IMPORT.md`, `CHANGE_REPORT.md`.

**Parsing:** `d8e4ecf`
- `backend/app/importers/common.py`: type sniffing, size limit, colours, removing duplicate halo text, pairing dimension labels with lines.
- `dxf.py`, `svg.py`, `pdf.py`, `png.py`: one parser per format.
- `parse.py`: dispatch and error mapping.
- `backend/app/api/v1/import_parse.py`: the route.

**Mapping:** `7ff9242`
- `backend/app/mapping/scale.py`: the order file units → labels → user.
- `noise.py`: drops the title block, scale bar, north arrow and label boxes.
- `walls.py`: bands, grid decomposition and duplicate removal.
- `openings.py`: gaps, arcs and layers.
- `objects.py`: pillars and fixtures.
- `zones.py`: polygons and labels.
- `geom.py`: shapely helpers.
- `__init__.py`: `map_primitives` and plan bounds.
- `import_map.py`: the route.
- `backend/tests/mapping/test_rules.py` and `data/`: one test per rule.

**Frontend:** `926f538`
- `frontend/src/api/importApi.ts`: typed client and user-facing errors.
- `domain/types.ts`: optional `confidence` and `Zone.polygon`.
- `domain/importers.ts`: `planFromImport`, `importUnderlay`, `importSummary`, the raw preview.
- `domain/geometry.ts`: `pointInZone`, `translateZone`, `zoneArea`.
- `pages/ImportPage.tsx`: parse → map → the existing review panel → confirm.
- `store/projectStore.ts`: saves without the underlay if localStorage is full.
- `components/FloorPlanPreview.tsx`, `editor/{Canvas2D,Scene3D,actions}`: polygon zones in the existing styles.

**QA:** `e4973ea`, `79375cc`, `40e6e20`
- `fixtures/generate.py`: one generator for all four formats.
- `fixtures/store_24x16/*`: the sample store as DXF, SVG, PDF, PNG and scanned PDF.
- `fixtures/test_case/*`: the team's samples plus `expected.json`.
- `fixtures/bad/*`: 6 broken or unsupported files.
- `backend/tests/{conftest,test_store_formats,test_test_case,test_bad_files,test_api,test_ui_unchanged}.py`.
- `frontend/src/test/{fixtureSource,importApi,importReview,zonePolygon,sampleRegression}.test.ts`.

Nothing was deleted except the old root `node_modules` and `dist`, which are build output.

## New dependencies (backend only; no new frontend dependencies)
| Package | Licence | Why |
|---|---|---|
| fastapi, uvicorn, python-multipart | MIT, BSD-3, Apache-2.0 | API server and uploads |
| ezdxf | MIT | DXF |
| svgelements | MIT | SVG paths, transforms, units |
| pdfplumber (with pdfminer.six and pypdfium2) | MIT, Apache/BSD | PDF vectors and text, scanned-page rendering |
| opencv-python-headless (about 40 MB) | Apache-2.0 | PNG/JPG tracing |
| shapely | BSD-3 | Rectangles, containment, polygons |
| dev: pytest, httpx, reportlab, pillow | MIT, BSD-3, BSD, HPND | Tests and fixture generation |

No AGPL packages are used, so PyMuPDF was avoided.

## Results per file type
Screenshots are in `docs/qa-shots/` (`<case>_review.png`, `_2d.png`, `_3d.png`). Compare them with `import file/positive_2d.jpg`, `positive_3d.jpg` and the "before" `negative_import_svg_3d.jpg`.

| File | 2D | 3D | Size (expected) | Scale |
|---|---|---|---|---|
| store DXF | 8 walls, entrance/exit, 2 windows, 4 pillars, 36 fixtures, 5 zones, all coloured | Matches positive_3d | **24.00 × 16.00** (24 × 16) | file units |
| store SVG | same | Matches positive_3d (`store_svg_3d.png`) | **24.00 × 16.00** | file units |
| store PDF | same (2 fixtures read as gondolas) | Matches | **24.00 × 16.00** | suggested from "24.0 m, 16.0 m", confirmed |
| store PNG | 9 walls, 4 pillars (walls and pillars only, by design) | Extruded walls with gaps for the doors | **24.00 × 15.99** (−0.06%) | calibrated |
| test_case SVG | 5 walls, zone "Room" | Extruded room | 12.41 × 12.92 at the wall centrelines; inner 12.21 × 12.52 ✓ | suggested from 3 labels |
| test_case PDF | same as SVG | same | same | suggested from 3 labels |
| test_case PNG | 4 walls | Extruded room | 12.14 × 12.65 (about 2% under; calibrated by hand on the wall line) | calibrated |
| test_case DXF | 2 walls (an L), zone "Room" | L-shaped walls | 11.80 × 8.11 | file units (m) |
| sample project (regression) | unchanged: 52 objects, 5 zones | unchanged | 24 × 16 | |

**Before:** an SVG gave a flat grey plane of 24.0 × 17.0 m (`negative_import_svg_3d.jpg`). **After:** `store_svg_3d.png` shows extruded walls, door and window openings, pillars, coloured shelves and tinted zones.

## Tests
- **Backend `uv run pytest`: 70 passed.**
  - Per format: units, scale source, sizes, counts, the y-flip.
  - test_case samples.
  - Bad files: 413, 415 and 422, with no traceback.
  - API: versioned routes, mapping again without re-uploading, schema up to date.
  - Mapping rules: 11.
  - The decision 8 check: no UI file changed.
- **Frontend `npm test`: 39 passed**, and `tsc` is clean.
  - API client, conversion of an import result to a plan (24/16 exact, never 17), polygon zone helpers, and old saved projects loading.
  - A geometry snapshot of the sample, and a check that the fixtures have not drifted from `sample.ts`.
- **Final ponytail-review:** it found one blocking issue. A PNG's "Drawing width" was measured across the title block, which gave a scale 39% off. It is fixed in `1dc1411`. The map route was also probed with broken shapes and did not crash.

## Known limits and follow-ups
- **Heights are inferred** (walls 3.2 m, fixtures from the catalogue), not measured.
- **PNG and scanned PDF give walls and pillars only.** The scale always comes from calibration, accurate to about ±2%. Zones and fixtures are drawn by hand.
- **Furniture types:** shelf, gondola and table can only be told apart by layer or label. One of the store PDF's tables came out as a gondola.
- **Unlabelled zones** become "Zone N". Polygon zones can be moved and deleted, but not resized. The Inspector shows bounding-box area for them.
- **Shapes not tested on real files:** door arcs and walls at an angle are covered only by synthetic tests.
- **The test_case DXF** only contains an L-shaped wall plus a thin strip (the SpacePlanner export leaves out the other two sides), so it imports as an open L.
- **The project name** stays as it was after import (for example "Sample Beauty Store — Demo"). This is the old behaviour, left alone under decision 8.
- **Suggested next steps:**
  - test on a real client DXF with named layers;
  - a kind dropdown in the Inspector, if decision 8 is relaxed;
  - polygon zone resizing;
  - a scale-bar vote for raster files with OCR.

## How to try it
1. Start both servers (see Repo restructure). Open http://localhost:5173.
2. Drop a file from `fixtures/` onto the upload strip, or click the mascot.
   - **`store_24x16/store_24x16.dxf` or `.svg`:** the scale is read from the file. Click **Confirm & open Design**.
   - **`store_24x16/store_24x16.pdf`:** "From 24.0 m, 16.0 m" is prefilled. Check it, then Confirm.
   - **`store_24x16/store_24x16.png`:** this opens in **Calibrate**. Set *Known distance* to 10 m and click two points 10 m apart, for example along the top wall. Then Confirm.
   - **`test_case/*`:** the same steps. For the PNG, calibrate with 12.21 m on the inner wall faces.
3. In Design, switch between **2D Plan** and **3D View**. Fix any item named "… (check)" with the normal tools.
