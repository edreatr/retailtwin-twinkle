# File import

## Supported formats
| Format | How it is read | Scale | What you get |
|---|---|---|---|
| DXF (ASCII or binary, R12+) | ezdxf: lines, polylines, arcs, circles, text, DIMENSIONs, hatches, blocks | `$INSUNITS` (exact) | walls, openings, pillars, fixtures, polygon zones |
| SVG | svgelements: paths, shapes, transforms, clip paths, text, and Matplotlib glyph text decoded back to strings | automatic (see [Scale](#scale)) | same as DXF |
| PDF (vector) | pdfplumber: paths and text | automatic | same as DXF |
| PDF (scanned) | rendered with pypdfium2, traced like a PNG, text read by OCR | automatic | as PNG |
| PNG / JPG | OpenCV: threshold, clean-up, contours; text read by OCR (RapidOCR) | automatic | walls, openings, pillars, fixtures and zones, all marked "(check)" where guessed |

Every 2D file gets a scale with no input; you can still override it with the width field or Calibrate. 3D models are covered in [3D models](#3d-models-sketchup-dae-glb-obj).

## 3D models (SketchUp, DAE, GLB, OBJ)
`backend/app/model3d/`, route `POST /api/v1/import/model`. The response is a GLB of the real geometry; its scene extras hold the usual `ImportResult` under `retailTwin`.

| Format | Read with | Units and up axis |
|---|---|---|
| SketchUp `.skp` | Trimble's SketchUp C SDK, through ctypes (`load_skp.py`). **Not bundled**: download it (free, Trimble account, accept its licence) — or, on a Mac with SketchUp installed, use the copy inside the app: `/Applications/SketchUp 20xx/SketchUp.app/Contents/Frameworks/SketchUpAPI.framework` — then set `SKETCHUP_SDK_PATH` to `SketchUpAPI.framework` (macOS) or `SketchUpAPI.dll` (Windows), or unpack it under `backend/vendor/sketchup-sdk/`. macOS and Windows only; the SDK must be as new as the files. Without it the upload fails with a message saying so. `GET /api/v1/import/model/capabilities` reports whether it is available. | inches, Z up |
| COLLADA `.dae` | pycollada, walked node by node, so names, nested groups and component instances survive (SketchUp: File → Export → 3D Model) | from the file (`<unit>`, `<up_axis>`) |
| `.glb`, single-file `.gltf` | trimesh | metres, Y up (glTF rule) |
| `.obj` | SketchUp exports (every `g` line a full path ending in `Model`, e.g. `Mesh99 Group30 Component_247_4 Group2 Model`): read directly and rebuilt into the group/component tree, so they import like the `.skp`. Other OBJ files: trimesh, one part per `o`/`g` | guessed: up = the shorter of Y and Z; units = the first of m, mm, cm, in that makes the store 3–400 m long |

**How a model becomes a plan**
1. **Floor level:** the height with the most up-facing area in the lower part of the model.
2. **Names say what things are.** Each group or component is matched by its name, then its tag, after splitting names like `WallShelf_02` into words: gondola, shelf / rack / bay, counter / cashier / checkout, table, display / fixture / plinth, door, entrance, exit, window / shopfront, column / pillar. A match whose size fits becomes an editable object **with its own mesh**. Folders (`Fixtures`, `Doors`, `Furniture`…) and matches of the wrong size are looked inside instead.
3. **Unnamed groups** (`Group#12`, `Component_247_4`, no name) the size of shop furniture — 0.25–6 m long, at most 4 m deep and 16 m², 0.3–3.1 m tall, standing on the floor — become furniture, **named for their use** where the model says so: first from the names of the parts inside (a coffee grinder or donuts → "Café counter"; a basin, shower or towel → "Wash station"; an iPad or till → "POS counter"; chairs or stools → "Seating"), else from the shape (≥ 1.8 m tall and ≤ 0.6 m deep → "Wall shelving"; 1.15–1.8 m tall and ≤ 0.8 m deep → "Gondola"; a tall near-square unit → "Display kiosk"; 0.6–1.1 m tall and ≥ 1 m long → "Display table"; a low near-square block → "Display plinth"). Pieces named this way arrive without "(check)"; a piece with no clue stays "Display / counter N (check)" for you to name. Unnamed things standing on a piece of furniture join it and move with it: a coffee machine on a counter in the same group, and products or props modelled in a separate group that sit within a shelf's or table's footprint. A name the designer gave the piece in SketchUp ("Mirror station") is kept and needs no "(check)": naming pieces in SketchUp is the way to name what the shapes can't tell. Side-by-side units join into one run only when they are the same thing (same name or use). Hanging pieces with almost nothing within 1 m of the floor (chandeliers) stay in the shell. An unnamed group **too big to be one piece of furniture** (a whole layout or section, which SketchUp models often nest everything in) is looked inside, piece by piece, instead of going whole into the shell. Stairs and escalators are always shell; escalators also give entrances (step 6).
   **Names:** a meaningful name is kept ("Cashier Counter"); a generic one becomes its use label and a number, unique per label ("Gondola 1", "Gondola 2"…). Side-by-side units are merged into one run ("Gondola 3 ×4") that moves as one. Rename any object in the Inspector's Name field; the name is kept on save, reload and re-import of the project.
4. **Left out:** people and vehicles (including SketchUp's scale figures and 3D Warehouse people named like "… Standing 007"), ceilings and roofs, big horizontal faces above 2.4 m, and anything wholly above 6 m (upper levels). Plants, lights and signage stay in the 3D shell but don't make walls.
5. **Everything else is the shell**, drawn exactly as modelled. It is cut 1 m above the floor; collinear cut pieces are joined, and the lines go through the 2D wall finder, which turns them into wall objects at the measured wall height. Gaps the finder calls doors are dropped where the model has a named door, entrance or exit. Every door in the outer wall becomes an Entrance & exit (a model alone can't tell which one leads to a back-of-house room; a zoning plan can, see below).
6. **Escalators become entrances.** An escalator is found by its name or tag ("escalator"), by a **material** whose name contains "escalat" (e.g. `Escalator_Stripes`; every loader now keeps material names), or by its **shape**: 4–25 m long, 0.6–2 m wide, rising 2.5–9 m along a straight 25–36° incline that crosses the imported floor, with a body at least 0.8 m deep across the incline (so a stair of loose steps is not taken). Each escalator with an end on the floor gives an **Entrance & exit** ("Escalator N", `source: 'escalator'`) 0.4 m out from where its incline meets the floor, as wide as its steps (1 m at most), and a locked wall over the rest of its run ("Escalator N (no walking)") so shoppers never walk into the core. Direction doesn't matter (up and down landings are both Entrance & exit). The body stays in the shell. Stairs and lifts are not converted. Rename, retype or delete any of them in Design.

**In the app**
- The GLB is stored in IndexedDB (too big for the localStorage autosave); the plan keeps `model3d.asset`. One model is kept per browser. If storage is unavailable, the shapes show until reload, then objects fall back to catalogue shapes.
- Objects with `mesh` draw their real geometry in 3D and in the fixture preview, scaled when resized. The shell is drawn but not clickable; the traced walls under it are invisible hit boxes, so they can still be selected and edited (editing them changes the simulation, not the shell's look).
- Imported furniture is an ordinary editable object: move (drag, arrow keys, Inspector X/Y), rotate (`R` / `Shift+R`, ↺/↻, Rotation field), rename, duplicate (the copy keeps the mesh), align, delete and undo, in 2D and 3D. Walls, doors, pillars, windows, entrances and exits arrive locked; the Lock button unlocks them.
- The 2D plan, the walking grid and the simulation use each object's footprint box, as for every other import.

**Limits:** a model with generic names gives mostly "(check)" fixtures; check them in Design. Only one level is imported (the detected floor); other levels of a multi-level model stay in the shell. Furniture taller than 3.1 m (wall-height bays) stays shell; use names are guesses from parts and shape, so check them in Design. Opening a large `.skp` takes the SDK about a minute (a 370 MB model: ~60 s to open, ~30 s to build). Walls modelled as one mesh are traced, not taken as-is; curved walls become short straight pieces. Textures are not kept (each material keeps its colour). Limits: 1 GB upload, 10 million triangles; change them with the `RETAILTWIN_MODEL_MAX_MB` and `RETAILTWIN_MODEL_MAX_TRIANGLES` environment variables on the server.

## Zoning plan with a model
`backend/app/zoning/`, route `POST /api/v1/import/zoning` (multipart `file` = the zoning plan, `plan` = the model's plan objects as JSON, optional `points` = two plan/model point pairs). On the start-up page, drop a 3D model and, optionally, its zoning plan (PDF, PNG, SVG or DXF) and the client form ([CLIENT-FORM.md](CLIENT-FORM.md)) together. With a model alone, a card offers "Have a zoning plan? Add it, or skip". A plan dropped alone imports as before. In Design, the Zones step's **Add zoning plan** runs the same review on the current model (one undo step).

1. **The plan is read and scaled from its own evidence**: the sheet's scale note ("1:250", "SCALE: 1:100 @ A3") and each zone's "GROSS: N SQFT" label (the median of the labels' area ratios is a scale candidate; a zone more than 5% off its label is shown with "(check)" beside its name). The red lease line is the plan's outline, so title blocks, area tables and legends outside it are never zones.
2. **Only named zones count.** A zone's name is its label text, with stacked lines joined ("MAKE UP PRESTIGE / BRAND SPA" → "Make Up Prestige Brand Spa"), area lines skipped, apostrophes kept ("Men's") and short acronyms upper case ("BOH"). A plan with no named zone says "No zones were found in this plan" and the model import carries on unchanged. Unlabelled slivers of a zone's fill join the neighbour they share the longest edge with.
3. **Alignment** is automatic: the plan's scale, then 4 rotations, matching the lease line / outline, the escalator core (the red outline containing "ESCALATOR") against the model's escalators, and the walls; a 0°/180° tie is broken by matching doors. `fitError` is the distance in metres. A poor fit (`needsPoints`) applies nothing: click two points on the plan and the same two on the model, and Re-align. A pair that doesn't belong together (plan and model extents overlap less than 60%) is never applied silently.
4. **What it applies** (with a "From zoning plan" chip on each): zone names become the zones' **categories** (still editable; a plan alone keeps the "suggested only" rule); BOH-like zones are **staff only**; the plan's labelled entrances (EXISTING MAIN ENTRANCE, NEW OPENING, NEW ENTRANCE, EXISTING SIDE ENTRANCE) name the nearest model opening within 3 m, or are added at the plan's red triangle; a door into a staff-only zone becomes a **Staff door**; TO / FROM labels name the escalator landings ("Escalator TO L4").
5. **Scans** (PNG, scanned PDF) can't be zoned yet: "This scan can't be zoned; please send the PDF", nothing applied. Walkway dashes are not imported.

**Where shoppers walk:** the whole walkable floor, zoned or not. Zones decide where shoppers stop, not where they walk. Staff-only zones (BOH) and escalator runs are blocked for simulated shoppers; Walk mode is unchanged. A zone no entrance can reach gets a note on the plan.

## Scale
`backend/app/mapping/scale.py`. **Your value always wins** (Calibrate, or the drawing width). Otherwise every piece of evidence on the sheet becomes a weighted candidate:

| Source | Weight | Read from |
|---|---|---|
| File units (`$INSUNITS`, SVG `width="…mm"`) | 0.95 | only when the building comes out 2–500 m long at that scale. The building is the walls, else the main drawing; never the sheet |
| Dimension labels | 0.9, +0.05 per further agreeing label (max 1) | a length label ("20.00 m", "20 m", "20000 mm", "20.00m") paired with its line by the parser, in any orientation. A label on a scale bar is not a dimension |
| Graphic scale bar | 0.85 | a "0–N m" / "GRAPHIC SCALE 0-4 m" label beside a bar or line parallel to it; or a "0" at one end of a bar and "N m" at the other |
| Zone area labels ("GROSS: N SQFT") | 0.6 (reported as dimension text) | the median of drawn area ÷ labelled area over the zones, square-rooted |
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
- **Zoning plans:** scans can't be zoned; the outline relies on the plan's red lease line; only one level is matched; walkway dashes are ignored. Automatic alignment needs the plan and the model to overlap mostly; otherwise it asks for two points.
- **Escalators by shape:** an unnamed straight stair with a solid 0.8 m-deep body at 25–36° would be taken for an escalator; delete its entrance in Design.
- **Heights are inferred, not measured:** walls are 3.2 m and fixtures use the catalogue defaults.
- **OCR misreads** ("15.00 m" read as "15.00@" where a line crosses the text): such a label is skipped and the others, or the scale bar, carry the scale. Tracing is accurate to about ±2%.
- **A wrong sheet notation is outvoted** by labels or a scale bar, and noted. A drawing whose **only** evidence is a wrong notation is off by that error, flagged by its 0.6 confidence. A mispaired dimension label is outvoted the same way and listed in the note.
- **The assumed scale is a guess.** On a 3D-model export with no scale it was 25% small from wall thickness and about 65% small from the 30 m rule: it is only a starting point, so check it or use Calibrate.
- **Main drawing without walls** is a proximity rule: a legend or schedule drawn as line work beside the plan, not on a frame, still counts towards the size.
- **Guessed fixture types** (no layer or label) are a size and shape rule, so a counter drawn without an inset top reads as a gondola. They are marked "(check)".
- **Unlabelled zones** become "Zone N" with no suggestion (in a zoning plan used with a model, they are left out). Polygon zones can be moved and deleted, but not resized.
- **Walls at an angle** are covered only by synthetic tests.
- **Changing the scale in review** maps the file again. Edits are made after confirming, in the editor.

## Adding a format
1. Add `backend/app/importers/<fmt>.py`, returning primitives, units and warnings. Add content sniffing in `common.sniff` and a branch in `importers/parse.py`.
2. If the new format needs a new source type, add it to `Source.type` in `models.py`. Then regenerate `shared/geometry.schema.json` the same way `backend/tests/test_api.py::test_shared_schema_is_up_to_date` builds it. That test fails until you do.
3. Add a fixture under `fixtures/` and a test in `backend/tests/`.
4. Add the extension to `FORMATS` in `frontend/src/domain/importers.ts` and the file input's `accept`. The mapping layer and UI need no change.
