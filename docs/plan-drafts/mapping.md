# Draft: Geometry Mapping Engineer

Scope: `map(raw: RawPrimitives, metresPerUnit?: float) -> ImportResult` in Python. It is a pure function: no file I/O, no pixels. It writes the existing model: walls are oriented boxes (width along the wall, depth = thickness), openings are boxes on or in a wall gap with the same rotation (so `wallParts` in `Scene3D.tsx` cuts them out), zones are bbox + optional `polygon`. Rule: **a primitive becomes something only if a rule claims it**. Everything else is ignored and counted in one warning.

## What the samples need (checked read-only)
- SVG at 93.43 units/m: 5 wall bands `#cbd5e1` (the north wall is two stacked 0.2 m bands; the south corners are mitred trapezoids). Room fill polygon = 12.21 × 12.72 m = 155.32 m², which matches its "155.32 m²" label. The dimension lines measure the **inner** faces (12.21 × 12.52).
- Noise **inside** the wall bbox: the scale bar (a dark filled 2 m × 0.11 m rect, which looks like a wall band), the north arrow (overlaps the north wall) and the white area-label box (looks like a fixture). So "outside the wall bbox" alone is not enough.
- DXF: walls are an L-shaped polygon plus two rects, and one rect sits inside the L (a duplicate). So I need rectilinear decomposition and de-duplication. It is a different plan from the SVG (parsing.md agrees).

## Tasks
1. **Scale** (`scale.py`), in this order:
   a. `metresPerUnit` given in the request → `source:'user'`, `needsConfirmation:false`.
   b. `raw.units.metresPerUnit` set **and** the wall extent in metres is plausible (2–500 m) → `'file-units'`, `false`. The A4 SVG (0.16 m of "walls") fails this check, so paper units are never used as world units.
   c. Dimension texts: parse `^\d+(\.\d+)?\s?(mm|cm|m|ft|in|'|")$` (never `m²`). DXF dims use `measurement`. For SVG/PDF, take the `dimension` primitives that Parsing pairs. Each one votes `metresPerUnit = valueM / segmentLength`. Use the median. If ≥2 votes agree within 2% → `'dimension-text'`, `needsConfirmation:true` (always: decision 4). If they disagree → still suggest the median, add a warning, and lower every object's confidence by 0.2.
   d. Nothing found → `metresPerUnit:null`, `source:null`, `needsConfirmation:true`, empty `objects`/`zones`, warning "Enter a known dimension". The review step calibrates on the raw primitives or the underlay, then calls `/map` again.
   e. If file units and dimension texts disagree by >2% → keep file units, but set `needsConfirmation:true` and add a warning.
2. **Noise** (`noise.py`), run before classification:
   - Main region = bbox of the wall candidates. Drop anything fully outside it + 5% (title block, logo, page frame, page border). Drop closed rects that **enclose** the wall bbox (frames, viewports).
   - Layers matching `DIM|TITLE|NORTH|LOGO|BORDER|FRAME|DEFPOINTS` → drop (but dimensions are used for scale first).
   - Scale bar: a long thin rect (aspect >8) with a text "0" near one end and a length text near the other → drop.
   - North arrow: a small non-rect closed polygon (≤6 points) with a text "N" within 2× its size → drop.
   - Label box: a closed rect that contains only a text and is white or unfilled → drop (the text is kept for zone naming).
   - Dimension geometry: the paired dimension segment, plus short lines (<0.4 m) touching its ends (ticks, extension lines) → drop.
   - Wall outline strokes: lines within 0.02 m of, and parallel to, a wall band edge are consumed by that wall.
3. **Walls** (`walls.py`). Candidates, each with a base confidence:
   - Closed polygon on a wall layer (`WALL`, `SP_WALLS`, `A-WALL`, `RASTER` from PNG) → 0.9 (raster 0.7).
   - Filled closed polygon whose min-area rect has thickness 0.05–0.6 m and aspect ≥3, with a non-white fill → 0.75, +0.05 if it has the most common band fill.
   - Double parallel lines (±2°, spacing 0.07–0.5 m, overlap ≥50%, nothing between them) → a wall over the overlap → 0.65.
   - A single line with strokeWidth 0.07–0.5 m → 0.6.
   - Shape: if the polygon is ≥85% of its min-area rect (covers mitred trapezoids) → one box from that rect (shapely `minimum_rotated_rectangle`). If it is rectilinear (L, U or ring with holes) → grid decomposition (unique xs/ys → cells inside → greedy merge along the long axis) → one box per piece. Anything else → min-area rect, confidence −0.3, plus a warning.
   - De-duplicate: drop a box that lies ≥90% inside another wall. Keep stacked parallel bands as separate walls (faithful; they render fine).
   - −0.1 if the wall touches no other wall (within 0.1 m). Height = `CATALOGUE.wall.height` (3.2). `permanent`/`locked` = true, `provenance:'imported'`.
4. **Plan bounds and origin** (the fix for the 17 m bug): take the outer extent of the wall boxes and shrink each side by half the thickness of the wall that defines that side. This puts the wall centrelines on the plan edge, which is the `sample.ts` convention (24 × 16 comes out exact). **No rounding.** Origin = that top-left; `metres = (p − origin) × mpu`. Return it as `origin:{x,y}` in file units so Frontend can align the underlay (this answers frontend.md Q-a: not `bounds.min`). No walls → bbox of the kept primitives, plus a warning.
5. **Openings** (`openings.py`). Each opening gets the wall's rotation and `depth = wall depth`, and is centred on the wall centreline:
   - Rect on a `DOOR|OPENING|WINDOW|GLAZ` layer → that kind (0.9). The text "ENTRANCE/ENTRY/IN" or "EXIT/OUT" within 1.5 m overrides the kind.
   - Gap between two collinear walls (±2°, offset ≤0.1 m, same thickness), 0.7–6 m wide → opening. The largest gap on an exterior wall = `entrance`, the second ≥1.5 m = `exit`, the rest = `door`. With a door arc → 0.8, gap only → 0.55 (flagged).
   - Arc of radius 0.6–1.2 m hinged within 0.3 m of a wall → `door`, `width = radius` (0.8).
   - A thin rect or 2–3 parallel lines lying inside a wall band, with a fill different from the walls → `window`, `width = length` (0.5; 0.7 on a layer).
6. **Columns and fixtures** (`objects.py`), only inside the main region and not on a wall:
   - Pillar: a square (aspect ≤1.3, side 0.2–1.2 m) or a circle (r 0.1–0.6 m) → `width = depth = side` (or 2r). Filled → 0.8, unfilled → 0.6.
   - Fixture: other closed rects with area 0.2–10 m² and short side ≥0.3 m. Depth ≤0.6 m and within 0.3 m of a wall face → `shelf` rotated to that wall. A long side of 1.8–4 m → `gondola`. Otherwise `fixture`. Confidence 0.6. Height from `CATALOGUE`.
7. **Zones** (`zones.py`): a closed polygon on a `ROOM|ZONE|AREA|SP_ROOMS` layer, or a filled non-wall polygon of ≥1 m² → a Zone with `polygon` (absolute metres) and bbox `x,y,width,depth`, `categoryId:null`. Name = a text inside the polygon (prefer `*LABEL*` layers, skip area/number texts), else "Zone N". Confidence: layer + label 0.9, label only 0.75, no label 0.6. +0.05 if an area text inside matches the polygon area within 2%.
8. Clamp confidence to 0–1 and round to 2 decimals; <0.6 is "low". Stable ids `imp-<kind>-<n>`, sorted by position, so a re-map with a new scale gives the same ids.
9. `/api/v1/import/map` route (`backend/app/api/v1/import_map.py`): a sync `def` that calls `map()`.
10. Unit tests on synthetic primitives (one per rule) + the 4 test_case JSONs from Parsing.

## PNG: auto-trace vs calibrated underlay
- Underlay only (today): always correct to the eye, but 3D is a flat plane until the user traces every wall. Auto-trace: walls and columns appear in 3D right away; mistakes are flagged (confidence ≤0.7) and fixed in the editor. **Confirmed: auto-trace walls and columns only** (decision 3). The underlay stays, aligned with `origin`, so the user can check the trace against the image.
- Split (agree with parsing.md): **Parsing owns `png.py`**. It does the pixel work: flatten alpha, convert to grey, threshold (grey <230 keeps the #cbd5e1 walls and drops the near-white room tint), morphological open to remove text and dimension lines, then `findContours(RETR_CCOMP)` + approxPolyDP, which gives polygons **with holes** on layer `RASTER`. **Mapping owns the meaning**: the same wall and column rules as vector (task 3 grid decomposition turns the wall ring into 4+ boxes). For thickness, use the median run length, so the scale bar touching the south wall does not inflate it. There is no OCR, so the PNG scale always comes from the user.

## Files I own
`backend/app/mapping/{__init__,scale,noise,walls,openings,objects,zones,geom}.py`, `backend/app/api/v1/import_map.py`, `backend/tests/mapping/test_rules.py` (QA owns the per-format end-to-end tests).

## New dependencies
- shapely 2.x: BSD-3, ~2.5 MB wheel (bundles GEOS), with numpy (BSD-3, ~15 MB, already needed by ezdxf and opencv). Used for min-area rect, containment, point-in-polygon, area and polygons with holes. Nothing else.

## Hand-offs
- **Need from the Lead (contract)**: optional `holes?: [x,y][][]` on polygons, `fontSize?` and `angle?` on text (for the label-box, north-arrow and pairing rules), `origin:{x,y}` on ImportResult, and `measurementM?` on dimensions (I agree with parsing.md Q2).
- **Need from Parsing**: sample RawPrimitives JSON for the 4 test_case files; SVG `<g id>`/class mapped to `layer`.
- **Give Frontend**: `origin`, stable ids, and the confidence meaning. **Give QA**: expected test_case SVG output: 5 walls (0.2 m), zone "Room" 12.21 × 12.72 m (155.32 m²), plan 12.41 × 12.92 m (wall centrelines; the north wall is 0.4 m), and suggested scale 0.010703 m/unit, which needs confirmation.

## Risks and open questions for the Lead
1. **QA's "test_case room 12.21 × 12.52 ±2%" will fail as a plan-bounds check.** 12.21 × 12.52 is the inner clear size. Assert it on the room zone width and the inner wall faces, not on `widthM`/`depthM`.
2. Bounds convention: wall centrelines (my proposal, matches `sample.ts` and QA's 24 × 16) or outer faces? Pick one; it changes every expected value.
3. Contract clash: QA expects the 24000 mm SVG to give `'file-units'`, but parsing.md sets SVG `metresPerUnit:null`. My plausibility rule (1b) handles both, if Parsing passes mm units through.
4. Fixture and opening rules are heuristics. On real client drawings expect many low-confidence items; that is by design (decision 5).
5. Should the scale bar be used as an extra scale vote? It would be cheap, but it is not asked for, so I skip it.
