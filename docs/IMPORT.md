# File import

## Supported formats
| Format | How it is read | Scale | What you get |
|---|---|---|---|
| DXF (ASCII or binary, R12+) | ezdxf: lines, polylines, arcs, circles, text, DIMENSIONs, hatches, blocks | `$INSUNITS` (exact) | walls, openings, pillars, fixtures, polygon zones |
| SVG | svgelements: paths, shapes, transforms, clip paths, text | file units if the result is a plausible store size (2–500 m); otherwise suggested from dimension labels such as "12.21 m", which you confirm | same as DXF |
| PDF (vector) | pdfplumber: paths and text | suggested from dimension labels, which you confirm | same as DXF |
| PDF (scanned) | rendered with pypdfium2, then traced like a PNG | you calibrate | as PNG |
| PNG / JPG | OpenCV: threshold, clean-up, contours | you calibrate (two points on a known dimension) | walls, openings, pillars, fixtures and zones, all marked "(check)" where guessed |

GLB, GLTF and OBJ are not supported. The scale is **never assumed**.

## How it works
```
browser                             backend (FastAPI, local)
upload ──► POST /api/v1/import/parse ──► importers/: file → RawPrimitives (file units, y down)
review ◄── POST /api/v1/import/map   ◄── mapping/: RawPrimitives + scale → ImportResult (metres)
confirm ─► replaceFloorPlan(...)  →  the same FloorPlan model the 2D editor, 3D view and nav grid already use
```
- **Contract:** `backend/app/models.py`. `shared/geometry.schema.json` is generated from it, and a test fails if the two drift apart.
- **The review step** is the existing review panel:
  - "From drawing" uses file units or the suggested scale.
  - "Calibrate" uses two points and a known distance.
  - Changing the scale maps the file again without uploading it again.
- **Mapping rules** (`backend/app/mapping/`). The same geometry is read from every format; names and types come only from readable text (DXF layers and text, PDF text). SVG text drawn as glyph outlines and PNG pixels are not read (no OCR).
  - **Noise:** the title block, logo, north arrow, scale bar, label boxes, dimension layers (`DIM…`) and the line work on annotation layers (`ANNO…`, `NOTES`, `TEXT`) are dropped. Annotation *text* is kept: it can label a door or a fixture. The same outline drawn twice (fill + stroke) counts once, and so does an unfilled outline drawn inside a bigger one on the same layer (a counter top, a double outline).
  - **Named layers decide** (plural and prefixed forms match too, e.g. `WALLS`, `A-WALL`, `PILLARS`):

    | Layer name contains | Becomes |
    |---|---|
    | `WALL` (but not `WALL_SHELF`) | wall. Closed shapes are cut into straight pieces; a line with no width is a 0.2 m wall |
    | `BOUNDARY`, `TENANCY`, `LEASE` | the plan outline: plan size, and anything well outside it is dropped |
    | `DOOR`, `OPENING` / `WINDOW`, `GLAZ` | door / window, snapped onto the nearest wall |
    | `COLUMN`, `PILLAR`, `COL…`, `S-COL…` | pillar |
    | `TABLE` (e.g. `DISPLAY_TABLE`) | display table |
    | `COUNTER`, `CHECKOUT`, `POS`, `CASH`, `TILL` | counter |
    | `SHEL…` (e.g. `WALL_SHELF`, `SHELVES`) | wall shelf, turned to face the room |
    | `GONDOLA` / `FIXTURE` | gondola / fixture |
    | `ROOM`, `ZONE`, `AREA`, `SPACE`, `DEPARTMENT`, `CATEGORY_<NAME>` | zone |
  - **Without layers:** filled or stroked bands become walls, and so do thick strokes (0.07–0.6 m) and, in a plain line drawing, pairs of parallel lines. A differently coloured strip on or along a wall is a window. A lone band hugging a wall is a wall shelf, not a wall. Squares and circles become pillars. Small rectangles become fixtures. Translucent areas (4 m² or more) and large filled areas become zones.
  - **Fixture type** comes from the layer, else from a label inside the fixture or within 0.5 m of it (`G-01` gondola, `WS-01` wall shelf, `DT-01` table, `POS-01` or `CHECKOUT` counter). Otherwise it is guessed and marked "(check)": shallow against a wall = wall shelf, with an inset top = counter, 1 m deep or more = table, 1.8–4 m long = gondola, else fixture.
  - **Doors:** a door layer shape; a door swing (an arc, or a curved line in PDF/SVG, of 0.6–4 m radius; above 1.2 m it must be a quarter circle) with its hinge on a wall; a white box painted across a wall (a knock-out); or a 0.7–6 m gap between two collinear walls. Text such as "ENTRANCE", "MAIN ENTRY" or "EXIT" within 1.5 m names the door. If the drawing has text but no such label, the widest outside door becomes the entrance and the next (1.5 m or wider) the exit. **A drawing with no readable text** (SVG glyphs, PNG) keeps every door a plain "Door (check)".
  - **Zone names** come from the text inside the zone: text on the zone's own layer first. Drawing tags (`C01`, `G-01`, `WS-02`), numbers, lengths and areas never name a zone. All-caps names are title-cased ("CAFE / WELLNESS" → "Cafe / Wellness"). Unnamed zones are "Zone 1", "Zone 2", ….
  - **Category: suggested, never applied.** Imported zones arrive uncategorised. `suggestedCategory` holds the name read from the file: the zone label, or the `CATEGORY_<NAME>` layer suffix when the label does not mention it. The editor shows it as a hint to accept.
  - **Plan size** is the `BOUNDARY` outline when the drawing has one, otherwise the outer extent of the walls (a wall drawn as a single line counts at its line). The plan origin (0, 0) is the top-left corner of that rectangle. Sizes are never rounded.
  - **PNG / scanned PDF:** walls are dark traced bands; tinted areas of 4 m² or more are zones ("Zone N"); traced rectangles are fixtures with a guessed type; gaps in the walls are doors. All of these are marked "(check)".
- **Confidence:** each item has a `confidence` from 0 to 1. Below 0.6, the item's name gets " (check)" and it is left unlocked, so you can fix it in the editor.
- **Errors:** 415 for an unsupported type, 413 for a file over 25 MB, 422 for a corrupt or unreadable file. Each has a plain message, which the app shows in its existing error box.

## Known limits
- **Heights are inferred, not measured:** walls are 3.2 m and fixtures use the catalogue defaults.
- **No OCR.** PNG, scanned PDF and SVG text drawn as outlines give no names: zones are "Zone N", fixture types are guessed and doors stay "Door". The scale of a PNG always comes from calibration. Tracing is accurate to about ±2%.
- **Guessed fixture types** (no layer or label) are a size and shape rule, so a counter drawn without an inset top reads as a gondola. They are marked "(check)".
- **Unlabelled zones** become "Zone N" with no suggestion. Polygon zones can be moved and deleted, but not resized.
- **Walls at an angle** are covered only by synthetic tests.
- **Changing the scale in review** maps the file again. Edits are made after confirming, in the editor.

## Adding a format
1. Add `backend/app/importers/<fmt>.py`, returning primitives, units and warnings. Add content sniffing in `common.sniff` and a branch in `importers/parse.py`.
2. If the new format needs a new source type, add it to `Source.type` in `models.py`. Then regenerate `shared/geometry.schema.json` the same way `backend/tests/test_api.py::test_shared_schema_is_up_to_date` builds it. That test fails until you do.
3. Add a fixture under `fixtures/` and a test in `backend/tests/`.
4. Add the extension to `FORMATS` in `frontend/src/domain/importers.ts` and the file input's `accept`. The mapping layer and UI need no change.
