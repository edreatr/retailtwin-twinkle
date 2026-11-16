# Draft: Import / Parsing Engineer

Scope: `parse(bytes, fileName) -> RawPrimitives` for DXF, SVG, PDF and PNG. The parser keeps what the file draws and removes only things that are invisible or duplicated. It does not decide what is a wall; that is the Mapper's job.

## What the real samples show (I checked `test_case/*` without changing them)
- **SVG/PDF/PNG are one drawing at one hidden scale**: 93.43 px/m in SVG (the 12.21 m line is 1140.74 px, 12.52 m is 1169.74 px, and the 2 m scale bar is 186.85 px). PDF = SVG × 0.4197 pt. PNG = SVG × 2.5 px.
- **The DXF is NOT the same room.** Its walls are about 12.1 × 8.6 m, its DIMENSIONs measure 11.35, 11.35, 8.28 and 8.38, and its only room polygon is 0.45 × 8.38 m ("3.77 m²"). The dimension blocks hold only DEFPOINTS, with empty text, so the value comes from group code 42. QA must not expect 12.21 × 12.52 from the DXF.
- SVG: the title block, logo and page frame are outside the clipped `<g>`. Each dimension text is drawn twice (a white halo with `fill="none"`, then black). Text uses `matrix(...)` transforms, including 90° rotation. The top wall is two stacked bands (0.4 m), and the bottom corners are mitred trapezoids.
- PDF (jsPDF-style, v1.3): the same halo-twice pattern (`1 Tr`), `Tz` horizontal scaling, rotated `Tm`, a white page background rect and a clip `W n`. Alpha is set through ExtGState (`/ca 0.05` for the room fill).
- PNG: 5015×3545 RGBA. Wall fill is #cbd5e1 (light grey), and the room tint is almost white. The text is not readable without OCR.

## Library choice
| Format | Library | Licence | Size (wheel, approx) | Why |
|---|---|---|---|---|
| DXF | ezdxf | MIT | ~5 MB + numpy, pyparsing, fonttools | Reads R12–R2018 and binary DXF, `recover` mode for broken files, `get_measurement()` for DIMENSION, `ezdxf.path` flattens bulges, arcs and splines. |
| SVG | svgelements | MIT | ~0.2 MB, no deps | Resolves `transform` (incl. text `matrix`), `viewBox`, `use`, units and arcs in one pass. **svgpathtools rejected**: it pulls scipy (~30 MB+) and does not handle text or viewBox. |
| PDF vector | pdfplumber (pdfminer.six) | MIT | ~0.1 MB + pdfminer.six ~6 MB, Pillow ~3 MB, cryptography | Gives paths with commands, fill/stroke colours, line width and chars with matrix, already y-down. |
| PDF raster | pypdfium2 | Apache-2.0 / BSD-3 | ~3 MB | **Already a dependency of pdfplumber 0.11**, so it adds nothing. Renders scanned pages. No PyMuPDF (AGPL). |
| PNG | opencv-python-headless | Apache-2.0 | ~35–40 MB + numpy | Threshold, morphology, contours, approxPolyDP. Headless means no GUI libs. |
No OCR (tesseract is heavy and not needed). No defusedxml: I reject SVGs that contain `<!DOCTYPE`/`<!ENTITY` instead.

## Units (never a guessed scale)
- **DXF**: `$INSUNITS` 1 in, 2 ft, 4 mm, 5 cm, 6 m → `metresPerUnit`; 0 or missing → `null` plus a warning. Y is flipped (`y' = -y`; arc angles are negated and start/end swapped).
- **SVG/PDF**: `width="297mm"` and PDF points measure **paper**, not the store ("Not to scale"). So `units = {name:'px'|'pt', metresPerUnit:null}`, plus a warning that gives the paper size. SVG coordinates stay in viewBox user units, so they match the file.
- **PNG / scanned PDF**: `{name:'px', metresPerUnit:null}`. The user must enter a known dimension.
- **Dimension texts** (SVG/PDF): a text that matches `^\d+(\.\d+)? ?(mm|cm|m|ft|in|'|")$` (so not "155.32 m²") is paired with the nearest stroke segment that is parallel to the text direction (from its matrix, ±5°), whose projection contains the text anchor, and that lies within 3× the font height. It becomes `type:'dimension'`, with `points` set to the segment ends, `text` set to the label and `measurement:null`. The Mapper turns the label into metres and divides by the segment length. DXF dimensions get `measurement` from code 42 (file units) and `points` from defpoints 13/14.

## Noise rules in the parser (format facts only)
Drop: things with no fill and no stroke, alpha 0, or fully outside their clip box; halo text (`fill="none"` / `Tr 1`, or the same text at the same spot); a white filled rect covering ≥95% of the page; zero-length segments; `<defs>`/`<clipPath>` content; DXF paper space and DIMENSION block geometry. **I keep** the title block, logo, north arrow, scale bar and page frame. They look like real geometry, so the Mapper drops them (for example, anything outside the wall cluster).

## PNG split (proposal)
The parser (`png.py`) does the pixel work. It flattens alpha onto white, converts to grey, applies an Otsu threshold and opens with a kernel of about `max(5, minSide/500)` px, which removes text and thin dimension lines. Then it finds contours, simplifies them with approxPolyDP and outputs filled `polygon` primitives with `fill` set to the mean colour, plus `raster:{pxWidth,pxHeight}`. The Mapper classifies polygons as walls or columns with **the same code path it uses for SVG wall bands**, so there is one classifier and not two. A scanned PDF is rendered with pypdfium2 (long side ≈5000 px) and then goes through the same function.

## Tasks
1. Spike the 4 samples with the chosen libraries in a uv venv. Confirm that pdfplumber exposes `path` per subpath and that svgelements exposes `clip-path`; if not, a stdlib ElementTree pre-pass maps id → clip bbox.
2. `common.py`: sniff the type by magic bytes, not the extension; 25 MB limit; ids; bounds; colour → `#rrggbb`/rgba string; halo dedupe; dimension pairing.
3. `dxf.py`: LWPOLYLINE/POLYLINE/LINE/ARC/CIRCLE/TEXT/MTEXT/DIMENSION/HATCH boundary; explode INSERT with `virtual_entities()`; layers.
4. `svg.py`: svgelements → polygons/polylines/text; clip, halo and page-background rules.
5. `pdf.py`: pdfplumber vectors and chars (group chars into strings by matrix); a page with fewer than 5 vector items and a large image → raster fallback. `page` param, default 0; warn when there is more than one page.
6. `png.py`: the trace described above.
7. `parse.py` (dispatch) and route `POST /api/v1/import/parse`. It is a sync `def` (threadpool), reads the upload in memory and returns 415/413/422 with a plain message.
8. Hand QA the expected sample values listed above.

## Files I own (after the reorganisation)
`backend/app/importers/{__init__,common,dxf,svg,pdf,png,parse}.py`, `backend/app/api/v1/import_parse.py` (`import` is a Python keyword, so `import_map.py` belongs to the Mapper; both mount under `/import`).

## Hand-offs
- **Need from the Lead/Organiser**: the Pydantic `RawPrimitives` in `backend/app/models.py`, the v1 router file that I register into, and the pyproject deps added (or I add them if I own pyproject).
- **Give the Mapper**: the sample RawPrimitives JSON (4 files), the pairing rule and the noise list above.
- **Give QA**: expected values. SVG: 5 polygons filled #cbd5e1, dim 12.21↔1140.74 px and 12.52↔1169.74 px (±0.5), no duplicate halo text. PDF: 12.21↔478.75 pt. DXF: `metresPerUnit=1`, 4 dims {8.28, 8.38, 11.35, 11.35}, layers as in BRIEF. PNG: raster 5015×3545, ≥4 large polygons.

## Risks / open questions for the Lead
1. The DXF sample is a different plan from the other three. Should QA test it alone, or do we ask for a matching export?
2. Contract: should the parser also fill a numeric `measurementM` (label parsed into metres) on SVG/PDF dimensions, so the Mapper does not parse text? I suggest yes, as an optional field.
3. PDF clip paths: pdfminer ignores `W`. The title block in the PDF therefore survives into the output, and the Mapper must cull it.
4. OpenCV adds ~40 MB. It is acceptable for a local backend, but note it.
5. PNG has no OCR, so there is no suggested scale; the user always enters one (this fits decision 4).
