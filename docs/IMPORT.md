# File import

## Supported formats
| Format | How it is read | Scale | What you get |
|---|---|---|---|
| DXF (ASCII or binary, R12+) | ezdxf: lines, polylines, arcs, circles, text, DIMENSIONs, hatches, blocks | `$INSUNITS` (exact) | walls, openings, pillars, fixtures, polygon zones |
| SVG | svgelements: paths, shapes, transforms, clip paths, text, and Matplotlib glyph text decoded back to strings | automatic (see [Scale](#scale)) | same as DXF |
| PDF (vector) | pdfplumber: paths and text | automatic | same as DXF |
| PDF (scanned) | rendered with pypdfium2, traced like a PNG, text read by OCR | automatic | as PNG |
| PNG / JPG | OpenCV: threshold, clean-up, contours; text read by OCR (RapidOCR) | automatic | walls, openings, pillars, fixtures and zones, all marked "(check)" where guessed |

| GLB / glTF (embedded buffers) / USDZ | three.js in the browser (`frontend/src/domain/model3d.ts`), then the same mapper as DXF | metres (glTF spec; USDZ `metersPerUnit`); a model that only makes sense in cm or mm is rescaled, with a note | walls, doors, windows, columns, fixtures; no zones (draw them in Design) |

OBJ is not supported (export GLB or USDZ). Every file gets a scale with no input; you can still override it with the width field or Calibrate.

## 3D models (GLB, USDZ)
A 3D model is turned into a plan in the browser and sent to `POST /import/map` as ordinary primitives, so walls, openings and fixtures follow exactly the rules below. Nothing is uploaded to `/import/parse`.

1. **Parts.** Each mesh, and each instance of an instanced mesh, is one part: its footprint from above (the smallest rotated rectangle around its vertices) and its bottom and top height above the lowest point of the model (the floor).
2. **By name first.** The mesh, its parents and its material are searched for: `FLOOR`, `CEILING`/`LIGHT`/`SIGN` (ignored), `DOOR`/`ENTRANCE`, `WINDOW`/`GLASS`, `COLUMN`/`PILLAR`, `WALL`, `GONDOLA`, `SHELF`/`RACK` (and `WALL_SHELF`), `TABLE`, `COUNTER`/`CHECKOUT`/`CASH`/`POS`/`TILL`, `FIXTURE`/`DISPLAY`/`CABINET`/`STAND`. A named part keeps its type (confidence 0.9).
3. **Else by shape.** Flat (< 8 cm) on the floor and ≥ 4 m² = floor; starts more than 2 m up = ceiling, lights, hanging signs (ignored); top ≥ 1.9 m, ≤ 0.5 m thick and ≥ 0.8 m long = wall; top ≥ 1.9 m and ≤ 1 m square = column; stands within 0.6 m of the floor, ≥ 25 cm tall, 0.1–40 m² = fixture, whose type the mapper guesses from its size (marked "(check)"). Anything else is ignored and counted. Unnamed doors are tall and thin, so they read as walls: name them.
4. **Merged room meshes.** A part that is tall and covers more than 40% of the footprint (a scan, or a model exported as one mesh) is cut horizontally 1 m above the floor; the cut outline (with holes for the room) becomes wall bands. A note asks you to check them.
5. **Plan size.** The largest floor becomes the tenancy outline; without one, the walls decide.

The review panel shows the counts and notes, and a toggle between **Plan read from model** and **Original model** (orbitable) to compare them. The same notes are kept in the plan's import notes. A sample to try: `frontend/public/samples/sample-store.glb` (16 × 10 m, every part named; it maps one to one). Draco-compressed GLBs and .gltf files with separate buffers are refused with a message saying how to re-export.

## Scale
`backend/app/mapping/scale.py`. **Your value always wins** (Calibrate, or the drawing width). Otherwise every piece of evidence on the sheet becomes a weighted candidate:

| Source | Weight | Read from |
|---|---|---|
| File units (`$INSUNITS`, SVG `width="…mm"`) | 0.95 | only when the building comes out 2–500 m long at that scale. The building is the walls, else the main drawing; never the sheet |
| Dimension labels | 0.9, +0.05 per further agreeing label (max 1) | a length label ("20.00 m", "20 m", "20000 mm", "20.00m") paired with its line by the parser, in any orientation. A label on a scale bar is not a dimension |
| Graphic scale bar | 0.85 | a "0–N m" / "GRAPHIC SCALE 0-4 m" label beside a bar or line parallel to it; or a "0" at one end of a bar and "N m" at the other |
| Scale notation × paper size | 0.6 | "1:N", optionally "@ A0–A4", times the metres on paper per file unit (PDF point, SVG mm, scan render ratio, PNG pHYs). For a PNG without DPI, "@ A3" is used only if the image has the sheet's √2 aspect (±1%), so a crop is never sized by it. Ignored when the file is already drawn at real size |
| Units text ("UNITS METRES", "Units m", "UNITS MM") | 0.5 | sets the file units only when the file declares none and is not a paper format (PDF, SVG at paper size, raster) |

Text is matched with spaces removed and in upper case, because OCR drops spaces ("SCALE1:100@A3IUNITSMETRES").

- **Clustering:** candidates within 2% of each other form one cluster. The cluster with the highest summed weight wins; its value is the weighted median. `confidence` is the cluster's top weight and `evidence` lists its members, e.g. "dimension labels 20.00 m, 15.00 m + scale bar 0–4 m".
- **Disagreement never blocks.** Any candidate outside the winning cluster is written to `note`, shown in the review hint line, e.g. "Sheet says 1:100 @ A3; the dimension labels and scale bar give 1:105 (−4.7%). Using the dimension labels and scale bar." (the test pack is really plotted at about 1:105).
- **No evidence → assumed (confidence 0.2):** the traced outer walls are taken as 200 mm thick (median thickness of at least 4 outer wall bands, found at the 30 m scale first, since walls need a scale to be found). With fewer outer walls, the building's longest side is taken as 30 m. The note says which, and asks you to check it or use Calibrate.
- **`needsConfirmation`** is true only when the confidence is below 0.6 (assumed, or units text alone). The scale is still applied and Confirm stays enabled.
- **Text sources:** PDF text; SVG `<text>`, and Matplotlib glyph `<use>` runs decoded from their glyph ids (`DejaVuSans-32` → "2"); OCR for PNG and scanned PDF (layer `OCR`, 4-corner boxes, downscaled to ≤ 3000 px, model loaded once per process).

## How it works
```
browser                             backend (FastAPI, local)
upload ──► POST /api/v1/import/parse ──► importers/: file → RawPrimitives (file units, y down)
review ◄── POST /api/v1/import/map   ◄── mapping/: RawPrimitives + scale → ImportResult (metres)
confirm ─► replaceFloorPlan(...)  →  the same FloorPlan model the 2D editor, 3D view and nav grid already use
```
- **Contract:** `backend/app/models.py`. `shared/geometry.schema.json` is generated from it, and a test fails if the two drift apart.
- **The review step** is the existing review panel:
  - "From drawing" is prefilled from the automatic scale; the hint line shows its evidence and any note.
  - "Calibrate" uses two points and a known distance.
  - Changing the scale maps the file again without uploading it again.
- **Mapping rules** (`backend/app/mapping/`). The same geometry is read from every format; names and types come only from readable text (DXF layers and text, PDF and SVG text, decoded SVG glyphs, OCR). Single stray letters (grid bubbles, OCR noise) never name a zone.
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
  - **Plan size** is the `BOUNDARY` outline when the drawing has one, otherwise the outer extent of the walls (a wall drawn as a single line counts at its line). With fewer than 3 walls it is the **main drawing**: line work grouped by proximity, with the sheet frame and anything attached to it (title block) dropped. The north arrow, scale bar and label boxes are already noise, so the sheet, title block and annotation never set the size. The plan origin (0, 0) is the top-left corner of that rectangle. Sizes are never rounded.
  - **PNG / scanned PDF:** walls are dark traced bands; tinted areas of 4 m² or more are zones ("Zone N"); traced rectangles are fixtures with a guessed type; gaps in the walls are doors. All of these are marked "(check)".
- **Confidence:** each item has a `confidence` from 0 to 1. Below 0.6, the item's name gets " (check)" and it is left unlocked, so you can fix it in the editor.
- **Errors:** 415 for an unsupported type, 413 for a file over 25 MB, 422 for a corrupt or unreadable file. Each has a plain message, which the app shows in its existing error box.

## Known limits
- **Heights are inferred, not measured:** walls are 3.2 m and fixtures use the catalogue defaults.
- **OCR misreads** ("15.00 m" read as "15.00@" where a line crosses the text): such a label is skipped and the others, or the scale bar, carry the scale. Tracing is accurate to about ±2%.
- **A wrong sheet notation is outvoted** by labels or a scale bar, and noted. A drawing whose **only** evidence is a wrong notation is off by that error, flagged by its 0.6 confidence. A mispaired dimension label is outvoted the same way and listed in the note.
- **The assumed scale is a guess.** On a 3D-model export with no scale it was 25% small from wall thickness and about 65% small from the 30 m rule: it is only a starting point, so check it or use Calibrate.
- **Main drawing without walls** is a proximity rule: a legend or schedule drawn as line work beside the plan, not on a frame, still counts towards the size.
- **Guessed fixture types** (no layer or label) are a size and shape rule, so a counter drawn without an inset top reads as a gondola. They are marked "(check)".
- **Unlabelled zones** become "Zone N" with no suggestion. Polygon zones can be moved and deleted, but not resized.
- **Walls at an angle** are covered only by synthetic tests.
- **Changing the scale in review** maps the file again. Edits are made after confirming, in the editor.

## Adding a format
1. Add `backend/app/importers/<fmt>.py`, returning primitives, units and warnings. Add content sniffing in `common.sniff` and a branch in `importers/parse.py`.
2. If the new format needs a new source type, add it to `Source.type` in `models.py`. Then regenerate `shared/geometry.schema.json` the same way `backend/tests/test_api.py::test_shared_schema_is_up_to_date` builds it. That test fails until you do.
3. Add a fixture under `fixtures/` and a test in `backend/tests/`.
4. Add the extension to `FORMATS` in `frontend/src/domain/importers.ts` and the file input's `accept`. The mapping layer and UI need no change.
