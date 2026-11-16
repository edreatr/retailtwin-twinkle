# Change report: 2D Plan resolution, scale bar, dimension inputs (branch `feat/2d-plan-quality`)

## 1. Overview
**Problems:**
1. The 2D Plan could look soft.
2. There was no scale reference.
3. The dimension inputs misbehaved while typing.

**Root causes** (see `docs/AUDIT-2D.md`):
- **Frozen pixel ratio.** Konva fixed the canvas pixel ratio when the page loaded, so browser zoom or moving between a 1× monitor and a Retina screen left the plan at the wrong resolution.
- **Downscaled PNG imports.** Imported PNGs were cut to 2000 px.
- **No shared zoom state.** The zoom lived only inside the canvas component.
- **Per-keystroke inputs.** `NumberInput` applied and clamped every keystroke.

**What was fixed:**
- The canvas now re-rasterises when the pixel ratio changes.
- PNG underlays keep up to 4096 px, with high-quality smoothing.
- One shared view transform drives a new legend-style scale bar.
- Inputs keep a text draft and commit once on blur or Enter; Escape reverts.
- Plan width and depth are undoable. Under **option B**, only the outline changes.

Nothing else looks different. Every baseline screenshot is pixel-identical outside the new scale-bar corner.

## 2. Plan vs actual
| PLAN-2D item | Status | Notes |
|---|---|---|
| Shared contract: `viewTransform.ts`, `editorStore.view2d` | Done (`bf42c35`) | |
| Canvas reads and writes `view2d`; `PPM` from the contract | Done (`dd8e353`) | `PPM` is still re-exported from Canvas2D for older imports. |
| Follow DPR changes | Done (`dd8e353`, `e362764`) | **Changed:** the Lead added a re-check on `resize`, because some engines (including the headless test browser) change the DPR without firing the media-query event. The hit canvas stays at ratio 1, since it is never shown and doesn't need the extra memory. |
| 4096 px underlays and high-quality smoothing | Done (`dd8e353`) | |
| Pixel snapping of 1 px strokes (optional) | **Dropped** | It risked changing the look. The DPR-1 output is unchanged instead. |
| Scale bar: nice lengths, m/cm, legend style, bottom-left, 2D only | Done (`69ef648`) | |
| NumberInput draft: commit on blur/Enter, Escape reverts, `,` decimals | Done (`88a6158`) | **Changed:** `type="text"` with `inputMode="decimal"`, because `type="number"` reports `""` for drafts such as `-` and `1,`. The markup and classes are otherwise the same, and the spinners were already hidden by CSS. |
| Undoable plan size, option B | Done (`88a6158`) | Wall height stays as it was (not undoable), as agreed. |
| Tests and UI-freeze guard | Done (`ef6f188`, `20f80cf`) | The import work's decision-8 freeze is now scoped to its own commits, because this plan allows behaviour-only edits to the Inspector and `NumberInput`. |

## 3. Changes by teammate
- **Lead** (`bf42c35`, `e362764`, docs):
  - `frontend/src/editor/viewTransform.ts` (new): the shared transform.
  - `frontend/src/store/editorStore.ts`: the `view2d` slice.
  - `Canvas2D.tsx`: the resize fallback for DPR, and the hit canvas back to ratio 1.
  - `docs/AUDIT-2D.md`, `PLAN-2D.md`, this report.
- **2D Rendering** (`dd8e353`):
  - `frontend/src/editor/Canvas2D.tsx`: the view moved to the store, a DPR listener, high-quality underlay smoothing.
  - `frontend/src/pages/ImportPage.tsx`: `UNDERLAY_MAX_PX` 4096, and high-quality smoothing on the downscale canvas.
- **Scale & Measurement** (`69ef648`):
  - `frontend/src/editor/ScaleBar.tsx` (new): `niceScaleLength`, `formatScaleLength`, `<ScaleBar/>`.
  - `frontend/src/pages/EditorPage.tsx`: mounts it, 2D only.
- **Inputs** (`88a6158`):
  - `frontend/src/components/ui/index.tsx`: `parseNumberDraft` and the draft-based `NumberInput`.
  - `frontend/src/store/projectStore.ts`: `widthM` and `depthM` added to the undo snapshot, and `resizePlan`.
  - `frontend/src/editor/Inspector.tsx`: the plan Width and Depth fields call `resizePlan`.
- **QA** (`ef6f188`, `20f80cf`):
  - `frontend/src/test/{viewTransform,scaleBar,numberInput,planResize}.test.ts` (new).
  - `backend/tests/test_ui_unchanged.py`: the new freeze since `bf42c35`, and the old one scoped.

No files were deleted.

## 4. Resolution
Screenshots are in `docs/qa-shots-2d/baseline/` and `docs/qa-shots-2d/after/` (git-ignored). Each folder has 5 plans (the sample, and SVG, PDF, DXF and PNG imports) × fit, 1×, 2× and 4× zoom × DPR 1 and 2.

- **DPR change at runtime:**
  - Before: the canvas buffer stayed at 856 px for 856 CSS px at DPR 2, so the plan was soft.
  - After: 1672 px for 836 CSS px, sharp. This was measured by switching the headless browser from DPR 1 to 2.
- **Normal load:** already sharp at DPR 1 and 2, and unchanged (pixel-identical).
- **PNG imports:** keep up to 4096 px (was 2000). A 5015 px source now keeps 82% of its width instead of 40%. A raster can't be sharper than its source.
- **Performance:** the view is still written once per wheel event and once per drag-end. There are no extra layers or caches.

## 5. Scale bar
- **Length:** reads `pxPerMetre(view2d)`, then picks the largest length from {1, 2, 5} × 10ⁿ m (1 cm to 500 m) that fits in 120 px.
- **Label:** in metres, or in cm below 1 m.
- **Range:** over the app's zoom range (7.5–400 px/m), it shows from 10 m down to 20 cm.
- **Look:** the legend card's classes at the bottom-left, with a 1 px `#6b7381` bar and ticks like the dimension lines. It is hidden in 3D.
- **Accuracy:**
  - Tests check that 24.0 m and 16.0 m on the dimension lines equal 24 and 16 × `pxPerMetre`.
  - The screenshots agree: at fit, the 2 m bar spans exactly two 1 m grid cells, and at 4× the 1 m bar spans exactly one cell (`after/sample_fit_dpr1.png`, `after/sample_z4_dpr2.png`).

## 6. Dimension inputs
Reproduced before and after in the real app with `inputs.mjs`, then covered by `numberInput.test.ts` and `planResize.test.ts`.

| Bug | Before | After | Cause, then fix |
|---|---|---|---|
| I1 plan Width "12" | 42 m | **12 m** | Clamped per keystroke → clamped only on commit |
| I2 object Width "0.3" | 0.053 | **0.3** | Same |
| I3 clear the field | Old value came straight back | The field can be empty; on leaving it, the old value returns | NaN was ignored per keystroke → text draft |
| I4 Rotation "-45" | 45° | **315°** | `-` was rejected → the draft allows it |
| I5 view jumped while typing plan size | Re-fit on each key | Re-fits once on commit | Commit on blur |
| I6 undo steps for "5.25" | 3 | **1** | One commit per edit |
| I7 Height "1.234" | stored 1.234, shown 1.23 | stored **1.23** | Rounded on commit |
| I8 Escape | Kept the typed value | **Reverts** | Escape handler |
| I9 plan size undo | Not undoable | Undo and redo work (12 ↔ 30 m checked) | `widthM`/`depthM` in the undo snapshot, `resizePlan` |

Units stay in metres. Commas work as the decimal mark. The panel and canvas stay in sync: a canvas drag updates any field that isn't focused.

## 7. Look preservation
- **Pixel diff, baseline vs after, all 40 shots, outside the scale-bar corner:** **0.000%** different, except the imported PNG at fit (0.28%), which is the new high-quality smoothing of the underlay image.
- **Frozen files:** `index.css`, `ToolPanel.tsx`, `AppShell.tsx` and `Scene3D.tsx` are unchanged, and a test (`test_2d_branch_frozen_files_unchanged`) enforces it.
- **`NumberInput`:** same classes, suffix and size.

## 8. Tests
- **Frontend:** `npm test` passes **84/84** in 10 files, and `tsc` is clean.
  - New: transform round trips; the nice-length table and sweep; agreement with the dimension lines and grid; `parseNumberDraft` cases; `resizePlan` undo and redo.
- **Backend:** `uv run pytest` passes **71/71**, including both UI-freeze guards.
- **Final ponytail-review:** no blocking findings.

## 9. Known limits and follow-ups
- **Safari and Firefox:** the DPR fix and the inputs were tested in Chromium only.
- **Escape revert and markup:** not covered by unit tests, because the tests run without a DOM. They are covered by the scripted browser check.
- **Large rasters:** a raster underlay can still be dropped from autosave by the existing quota fallback if it is very large.
- **Wall height:** still not undoable.
- **Resizing the plan** moves only the outline (option B). Walls are moved by hand.
- **Optional pixel snapping** of 1 px lines at DPR 1 was not done.

## 10. How to try it
1. Start the servers (see `README.md`) and open http://localhost:5173. Load the sample or import a file.
2. **Sharpness:** in Design → 2D Plan, zoom with the mouse wheel and use browser zoom (⌘+ / ⌘−), or drag the window between screens. Text and lines stay crisp.
3. **Scale bar:** look at the bottom-left. The bar changes length and label as you zoom, and lines up with the grid.
4. **Inputs:**
   - with nothing selected, type 12 in Width and press Tab: the plan is 12 m, and ⌘Z undoes it;
   - select an object, type -45 in Rotation: it becomes 315;
   - type something, then press Escape: it reverts.

---
# Round 2 (PLAN-2D-r2, approved 2026-11-16)

## What you reported, and what was fixed
| Report | Root cause | Fix | Commit |
|---|---|---|---|
| SVG and PNG show the white source sheet in 2D | The source image was kept as a visible underlay | The underlay is **off by default** and still stored; switch it on with "Reference underlay" | `e53d8c4` |
| "Pixelated values" in 2D | The soft text and measurements came from that source image, not from the app's drawing (your screenshots are crops, not zoomed). The app now shows only what it draws and measures itself. | Underlay hidden. The canvas also renders at the measured device-pixel size: `devicePixelContentBoxSize` in Chrome/Firefox, × pinch-zoom, capped at Safari's maximum canvas area | `e53d8c4`, `4a7daee` |
| PNG import was empty ("Empty floor plan", 5 × 3 m) | The wall splitter gave up on the traced ring (pixel jogs, merged text/arrow), so the ring became one box; short door-gap edges were ignored | Finer tracing; jogs under 0.1 × wall thickness count as straight; door-gap edges kept; shapes that are not wall bands are dropped instead of boxed | `4d6902c` |
| DXF zone named "1.20 × 1.20 m" | Item-schedule size text was accepted as a zone label | Size-like text is never a zone name | `4d6902c` |
| Scale bar should look like `scale_reference.png` | — | Two-segment bar (filled and empty, ink outline); "0" and the length below in the monospaced font; 1 / 2 / 2.5 / 5 × 10ⁿ steps, up to 160 px; legend-card panel kept | `f42d062` |
| Grid should change with zoom | — | Grid steps of 0.1 / 0.25 / 0.5 / 1 / 2.5 / 5 / 10 m (at least 20 px apart); major lines every 4 or 5; same colours; the default view keeps 1 m / 5 m | `4a7daee` |

**Plan vs actual:** done as planned. The one change: the indirect Safari page-zoom measurement was **dropped**, once you confirmed the screenshots were crops rather than zoomed. Also, a unit test for the pixel-ratio maths is **not** written, because that calculation sits inside an effect in `Canvas2D.tsx`. It is covered by the browser checks below.

## Your test files: results (headless WebKit, Safari's engine, DPR 2)
Screenshots are in `docs/qa-shots-2d/round2/`.

| File | 2D result | Size |
|---|---|---|
| `testing.svg` | 8 walls, 2 pillars, zones Room and Zone 2; no white sheet | 12.41 × 12.92 m |
| `testing.pdf` | same as SVG | 12.41 × 12.92 m |
| `testing_floor_plan.dxf` | 10 walls, 4 pillars, entrance, door, fixture; zones Room and Zone 2 | 12.46 × 12.92 m |
| `testing.png` | 10 walls: outer walls plus both partitions, with door and entrance gaps; no white sheet | 12.32 × 12.85 m (calibrated by hand in the test); 12.40 × 12.94 at the label scale |

Sharpness: at fit and when zoomed (`png_zoom_2d.png`), lines and text are crisp at 2×. Zoomed in, the grid switches to a 0.25 m step with a "0 … 50 cm" bar, and each half of the bar spans exactly one grid cell.

## Tests
Frontend **101/101** (11 files) and `tsc` clean; backend **82/82**.
New tests cover: the `gridStep` table and its 20 px minimum, the 1/2/2.5/5 scale bar, the underlay being off by default, and `fixtures/test_case2/` (your four files) with pinned counts and no size-text zones.

## Known limits
- PNG and scanned PDF still give walls and pillars only (no zones or fixtures), as agreed for the import feature.
- A PNG with long *angled* wall runs is now dropped rather than boxed. This is marked with a `shortcut:` comment in `walls.py`.
- The scale-bar fill uses the app's ink grey rather than the navy in the reference.

## How to try it
Re-import your `testing.*` files (Import → drop the file → confirm the scale → Design). The 2D plan shows only the extracted layout. Turn on **Reference underlay** in the layers list to compare against the source image.
