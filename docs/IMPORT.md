# File import

## Supported formats
| Format | How it is read | Scale | What you get |
|---|---|---|---|
| DXF (ASCII or binary, R12+) | ezdxf: lines, polylines, arcs, circles, text, DIMENSIONs, hatches, blocks | `$INSUNITS` (exact) | walls, openings, pillars, fixtures, polygon zones |
| SVG | svgelements: paths, shapes, transforms, clip paths, text | file units if the result is a plausible store size (2–500 m); otherwise suggested from dimension labels such as "12.21 m", which you confirm | same as DXF |
| PDF (vector) | pdfplumber: paths and text | suggested from dimension labels, which you confirm | same as DXF |
| PDF (scanned) | rendered with pypdfium2, then traced like a PNG | you calibrate | walls and pillars |
| PNG / JPG | OpenCV: threshold, clean-up, contours | you calibrate (two points on a known dimension) | walls and pillars |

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
- **Mapping rules** (`backend/app/mapping/`), in short:
  - **Noise:** the title block, logo, north arrow, scale bar, label boxes and dimension lines are dropped.
  - **Named layers decide.** A layer called `WALL`, `DOOR`, `WINDOW`, `COLUMN`, `SHELF`, `GONDOLA`, `FIXTURE`, `ROOM` or `ZONE` sets what its shapes are.
  - **Without layers:** filled bands become walls, gaps between collinear walls become openings (the largest becomes the entrance, the next the exit), squares or circles become pillars, small rectangles become fixtures, and translucent or large filled shapes become zones.
  - **Zone names** come from the text inside them. A zone named after a category (for example "Skincare zone") gets that category's colour, and so do the fixtures inside it.
  - **Plan size** is measured along the wall centrelines and is never rounded.
- **Confidence:** each item has a `confidence` from 0 to 1. Below 0.6, the item's name gets " (check)" and it is left unlocked, so you can fix it in the editor.
- **Errors:** 415 for an unsupported type, 413 for a file over 25 MB, 422 for a corrupt or unreadable file. Each has a plain message, which the app shows in its existing error box.

## Known limits
- **Heights are inferred, not measured:** walls are 3.2 m and fixtures use the catalogue defaults.
- **PNG and scanned PDF give walls and pillars only.** There is no OCR, so the scale always comes from calibration. Tracing is accurate to about ±2%.
- **Furniture types:** shelf, gondola and table cannot be told apart from a plain rectangle unless the layer or label says so.
- **Unlabelled zones** become "Zone N" with no category. Polygon zones can be moved and deleted, but not resized.
- **Shapes not tested on real files:** door arcs and walls at an angle are covered only by synthetic tests.
- **Changing the scale in review** maps the file again. Edits are made after confirming, in the editor.

## Adding a format
1. Add `backend/app/importers/<fmt>.py`, returning primitives, units and warnings. Add content sniffing in `common.sniff` and a branch in `importers/parse.py`.
2. If the new format needs a new source type, add it to `Source.type` in `models.py`. Then regenerate `shared/geometry.schema.json` the same way `backend/tests/test_api.py::test_shared_schema_is_up_to_date` builds it. That test fails until you do.
3. Add a fixture under `fixtures/` and a test in `backend/tests/`.
4. Add the extension to `FORMATS` in `frontend/src/domain/importers.ts` and the file input's `accept`. The mapping layer and UI need no change.
