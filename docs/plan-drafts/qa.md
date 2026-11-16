# QA / Verifier draft: fixtures, tests, visual check

## 1. Tasks
1. **One source of truth for the store.** Add `frontend/src/test/fixtureSource.test.ts`. It writes `fixtures/store_24x16/store.json` (walls, openings, pillars, fixtures, zones from `buildSampleProject().floorPlan`, ids stripped) when `WRITE_FIXTURES=1`, and otherwise fails if the JSON no longer matches `sample.ts`. This catches drift.
2. **One generator script** `fixtures/generate.py` (dev only, run with `uv run --with ezdxf --with reportlab --with pillow fixtures/generate.py`). It reads `store.json` and writes all four files from the same box corners, so they match:
   - `store_24x16.dxf`: R2000, `$INSUNITS=6`, y flipped to DXF y-up. Closed LWPOLYLINE per box on layers `WALL`, `DOOR` (entrance + exit), `WINDOW`, `COLUMN`, `FIXTURE`, `ZONE`; TEXT zone labels on `ZONE`; "ENTRANCE"/"EXIT" TEXT on `DOOR`; two DIMENSIONs (24.0 m, 16.0 m). Noise on layer `TITLE` (title text, 2 m scale bar).
   - `store_24x16.svg`: `width="24000mm" height="16000mm" viewBox="0 0 24000 16000"` (1 unit = 1 mm, so file units give the scale). Filled `<path>` per box, zone `<text>` labels, dimension lines with `<text>24.0 m</text>`, plus a title block group (noise).
   - `store_24x16.pdf`: reportlab (`invariant=1` so the bytes are stable), A3 landscape, 1:100. One vector page; no real-world units, so the mapper must **suggest** the scale from the "24.0 m" dimension text and ask to confirm.
   - `store_24x16.png`: Pillow draws the same boxes at 50 px/m with a 40 px margin (1280×880), a 2 m scale bar and the dimension texts. `expected.json` records `pxPerMetre=50` and `margin=40` for the tests.
   - `bad/`: `truncated.dxf`, `garbage.pdf` (text bytes), `not_png.png`, `no_geometry.svg`, `empty.dxf` (0 bytes), `model.glb` (unsupported).
3. **Copy `test_case/`** into `fixtures/test_case/` unchanged, plus `expected.json` (room 12.21 × 12.52 m, area 155.32 m², the PNG pixel span of the 12.21 m dimension line, which I measure by hand once).
4. **Backend pytest**, one file per format: `test_dxf.py`, `test_svg.py`, `test_pdf.py`, `test_png.py`. Each one:
   - parse: `source.type`, units (`dxf` m/1.0, `svg` mm/0.001, `pdf` pt/null, `png` px/null), bounds not empty, primitive counts by layer or colour, noise layers present in raw but not in the mapped output.
   - map (24×16): `widthM`=24.0 and `depthM`=16.0 ±1% (PNG ±2%), **never 17**; 8 walls (PNG: walls traced, total wall length within 5% of 2×24+2×16+5+5); 4 columns; 2 doors (one on y≈16 between x 7.5–10.5 = entrance, so the y-flip is right) and 2 windows; 36 fixtures (not checked for PNG); 5 zones whose labels are Skincare/Makeup/Fragrance/Haircare/Wellness; everything has `provenance:'imported'`.
   - scale: DXF/SVG give `source:'file-units'`, `needsConfirmation:false`; PDF gives `'dimension-text'`, `needsConfirmation:true`; PNG gives `null` until `metresPerUnit` is passed.
   - test_case: room 12.21 × 12.52 m ±2% in all four formats. DXF: 3 `SP_WALLS` + 1 `SP_ROOMS` polylines, units m. SVG/PDF: page is not to scale, so the scale comes from "12.21 m"/"12.52 m" texts and needs confirmation. PNG: user scale from `expected.json`. Title block, logo, north arrow and scale bar give no objects.
5. **Bad-file tests** `test_bad_files.py`: each `bad/` file gives a clear error (no 500, no traceback in the body); a file with no walls still imports with a warning.
6. **API tests** `test_api.py` (FastAPI `TestClient`): `GET /api/v1/health` 200; `POST /api/v1/import/parse` for every fixture; unsupported 415; corrupt 422 with a message; over 25 MB 413 (bytes made in memory); `POST /api/v1/import/map` with `metresPerUnit` doubled gives 48×32 (re-map without upload); output validates against `shared/geometry.schema.json`; unversioned `/api/import/parse` is 404.
7. **Frontend vitest**:
   - `importApi.test.ts`: the client posts multipart to `/api/v1/import/parse` (mocked `fetch`), turns HTTP errors into user messages.
   - `importReview.test.ts`: `ImportResult` → `FloorPlan` keeps 24.0/16.0 exactly (no `Math.ceil`), keeps `provenance`, flags `confidence < 0.6`, blocks confirm while `needsConfirmation` is true.
   - `zonePolygon.test.ts`: polygon area, point-in-polygon, bbox matches `x,y,width,depth`; an L-shaped zone does not cover the notch in the nav grid; an old saved project without `polygon`/`confidence` still loads.
8. **Regression**: the 14 existing tests stay green; add a geometry snapshot of the sample `floorPlan` (ids stripped) and a before/after screenshot diff of the sample project (≤0.5% pixels changed).
9. **Visual check** `frontend/e2e/visual.mjs` (Playwright, dev only). It starts `vite` + `uvicorn`, opens `#/import`, `setInputFiles` each fixture, confirms the scale if asked, then reads `window.__retail.project.getState().floorPlan` (sizes and counts by kind), clicks "2D Plan" and "3D View" and saves screenshots to `docs/qa-shots/<fixture>_{2d,3d}.png` (git-ignored; NDA). A person compares them side by side with `positive_2d.jpg` / `positive_3d.jpg`. The automatic check is: 3D is not a flat plane (objects > 0 and the screenshot has more than the floor colour), and the 24×16 import matches the sample in counts by kind and positions within 0.1 m.

## Phase 5 checklist → tests
| Checklist item | Covered by |
|---|---|
| Accepted, or a clear error | tasks 4, 5, 6 |
| 2D like positive_2d (walls, zone labels, fixtures, columns, doors) | task 4 counts + task 9 2D shots |
| 3D extruded, not flat | task 9 (object count, pixel check, 3D shots) |
| 24.0 × 16.0, not 17.0 | tasks 4, 6, 7 (`importReview`) |
| Old plans render the same | task 8 |
| Tests pass, no blocking review | `uv run pytest` + `npm test` + `tsc` green |

## 2. Files I own
`fixtures/**` (generate.py, store_24x16/*, test_case/*, bad/*, expected.json files), `backend/tests/**` (conftest.py + files above), `frontend/src/test/{fixtureSource,importApi,importReview,zonePolygon,sampleRegression}.test.ts`, `frontend/e2e/visual.mjs`, `docs/plan-drafts/qa.md`. I do not edit app code.

## 3. New dependencies (all dev only)
- ezdxf (MIT, ~3 MB): write the DXF. The DXF parser probably uses it at runtime anyway.
- reportlab (BSD, ~4 MB): write a vector PDF. Not AGPL.
- Pillow (HPND/MIT-CMU, ~3 MB): draw the PNG. Likely already pulled in by OpenCV work.
- pytest (MIT), httpx (BSD, needed by `TestClient`).
- Playwright (Apache-2.0, ~10 MB package + ~150 MB Chromium): visual check only. No svg→png tool needed (cairosvg is LGPL, so I avoid it).

## 4. Hand-offs
- **I need**: from the Organiser, final paths and the pytest/vitest config; from Backend, the parser and mapper entry points and error codes (415/422/413); from Frontend, the API client and zone-helper module paths, and a `data-testid` on the file input, the scale-confirm button and the 2D/3D toggle.
- **I deliver**: fixtures **first** (day 1) to Backend and Frontend so they code against real files; then tests; then the screenshots and a pass/fail list for the Lead.

## 5. Risks and open questions
- Shelf vs gondola vs table cannot be told apart from a plain box. I only assert 36 fixtures total. Is that enough, or should the layer/colour carry the kind?
- Is ±2% right for PNG tracing and for the test_case (12.21 m may be inside or wall-centre size)?
- PDF text needs a text extractor (pypdf, BSD, or pdfminer.six, MIT). Backend should pick one.
- Imported zones have no `categoryId`, so they are not tinted like positive_3d. Should labels map to category names?
- The positive screenshots show the sample with walkpaths and a set camera; imports will not match pixel for pixel, so the 2D/3D comparison stays a human check.
- Playwright's browser download is big. Fallback: run the same steps by hand with the `__retail` handle in the dev console.
