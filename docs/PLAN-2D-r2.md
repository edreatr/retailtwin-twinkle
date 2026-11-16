# PLAN-2D round 2: Safari sharpness, layout-only imports, reference-style scale bar, adaptive grid

Status: **approved by the user on 2026-11-16.** Change on approval: the user's screenshots are crops, so browser zoom is not the cause. The visible blur is the source image under the plan, which §3.4 hides. §3.1 is reduced to `devicePixelContentBoxSize` (Chrome/Firefox) plus `visualViewport.scale` (pinch). The indirect Safari page-zoom measurement is dropped. The grid uses a minimum of 20 px between minor lines, so the default fit view keeps its 1 m grid. Branch: `feat/2d-plan-quality`, continued.
Input: your screenshots in `docs/2D_views_post_edit/`, your answers on 2026-11-16, and a probe in headless WebKit (Safari's engine).

## 1. Findings
1. **Sharpness in Safari.**
   - In headless WebKit at Retina DPR the canvas *is* 2× (1712 px for 856 CSS px), so the first-round fix works when the zoom is 100%.
   - In your screenshot the app's normal text is sharp but the canvas is about 2× soft.
   - That pattern fits **Safari's page zoom (⌘+/⌘−) or trackpad pinch-zoom**. Safari re-renders normal text at the new size but does not report the zoom to the page, so the canvas keeps its old buffer and gets stretched.
   - Safari also has no `devicePixelContentBoxSize`; I confirmed this in WebKit. So "native measurement" has to be built from what Safari does expose.
2. **SVG and PNG imports show the white sheet.** The whole source page is kept as a visible background image.
3. **PNG import of `testing.png` is empty.** The tracer returns the wall ring as one solid shape with no room holes, so the mapper finds only 2 walls (or none at your scale), and you get "Empty floor plan".
4. **DXF:** one zone took the label "1.20 × 1.20 m" from the item schedule.

## 2. Your decisions
1. Sharpness by native measurement (recommended option). You use Safari.
2. Keep the reference image, **hidden by default**, and switchable with the existing "Reference underlay" layer toggle.
3. Copy the reference scale bar: a **segmented bar** (left half filled, right half empty, outlined), "0" under the left end and the length under the right end, in the **monospaced number font**. Lengths follow **1 / 2 / 2.5 / 5 × 10ⁿ**.
4. The **grid changes density with zoom**.

## 3. Approach and tasks
### 3.1 Sharpness: render at the measured device-pixel size (Rendering Engineer, `Canvas2D.tsx`)
The canvas pixel ratio becomes **effective ratio = devicePixelRatio × page zoom × pinch zoom**, measured from the browser:
- **Chrome and Firefox:** read the exact device-pixel size of the canvas box with `ResizeObserver` and `devicePixelContentBoxSize`, then divide by its CSS width.
- **Safari:**
  - devicePixelRatio;
  - × `visualViewport.scale`, which covers pinch-zoom;
  - × the page-zoom factor, measured as the screen width of a fixed CSS box, which needs no special API.

  This re-measures on `visualViewport` resize, window resize and DPR changes.

When the ratio changes, set the layer canvases' pixel ratio and redraw. The canvas buffer then always equals the pixels on screen, so there is no stretching. Memory is capped: the ratio is limited so that the canvas stays under Safari's maximum canvas area.

### 3.2 Adaptive grid (Rendering Engineer, `Canvas2D.tsx`)
- **Minor spacing:** the smallest of 0.1 / 0.25 / 0.5 / 1 / 2.5 / 5 / 10 m that is at least 12 px apart on screen.
- **Major lines:** every 4 minor lines for the 0.25/2.5 steps, and every 5 for the others.
- **Look:** same colours and line weights as today. Only the spacing adapts.
- **Shared:** the current grid step is exposed in the shared view module, so the scale readout and the tests can use it.

### 3.3 Scale bar like the reference (Scale & Measurement Engineer, `ScaleBar.tsx`)
- **Lengths:** 1, 2, 2.5 or 5 × 10ⁿ m (cm below 1 m), at most about 160 px.
- **Bar:** two equal segments, the left one filled with the app's ink colour and the right one empty, inside a 1 px ink outline.
- **Labels:** "0" under the left end and the length ("2.5 m") under the right end, in `font-mono` (the app's existing `--font-mono`).
- **Placement:** bottom-left, as now. The legend-card panel is kept around it.
- **Coordinates:** the X/Y/grid panel in your reference was not requested, so it is not built. The status bar already shows the cursor's x/y.

### 3.4 Imports: show the layout only (Lead, `editorStore.ts`)
- `layers.underlay` starts **off**, so imported SVG and PNG show only the extracted layout, like PDF and DXF.
- The image is still stored and can be switched on from the existing "Reference underlay" toggle in the layers list.

### 3.5 PNG tracing fix (Parsing + Mapping, backend)
- **Parsing, `png.py`:** keep the room interiors as holes of the wall ring. The mean-colour threshold and the morphology currently close them on drawings like `testing.png`, which has light wall bands, dark outlines and thin lines inside the rooms. Fix the threshold so the wall *bands* are found, and keep the holes from `RETR_CCOMP`.
- **Mapping:** check that `testing.png` at its real scale gives the outer walls plus the internal partition, like `testing.svg` (8 walls).
- **Mapping, `zones.py`:** text that looks like a size ("1.20 × 1.20 m", "0.50 × 0.45 m") is never used as a zone name.
- **QA:** copy `testing.{png,svg,pdf,dxf}` into `fixtures/test_case2/` with expected values.

### 3.6 QA
- **Tests:**
  - effective-ratio maths (DPR × page zoom × pinch);
  - grid step table;
  - scale-bar lengths, including 2.5;
  - zone-name filter;
  - `testing.png` wall count.
- **Visual checks:**
  - WebKit at DPR 2 with page zoom 100%, 125% and 150%, and with pinch-zoom emulated, before and after;
  - the existing 40-shot pixel comparison for the unchanged parts (it changes only where the grid adapts, the scale bar and the hidden underlay).

## 4. File ownership
| Owner | Files |
|---|---|
| Lead | `frontend/src/store/editorStore.ts`, `frontend/src/editor/viewTransform.ts` (adds `gridStep`), docs |
| Rendering | `frontend/src/editor/Canvas2D.tsx` |
| Scale & Measurement | `frontend/src/editor/ScaleBar.tsx` |
| Parsing | `backend/app/importers/png.py` |
| Mapping | `backend/app/mapping/zones.py` (plus `walls.py` only if the `testing.png` holes need it) |
| QA | `fixtures/test_case2/**`, `frontend/src/test/*`, `backend/tests/*` |

## 5. Sequence
1. The Lead lands `gridStep` in `viewTransform.ts` and the underlay default.
2. Then everyone works in parallel and runs on their own to the change report. They only come back to you for a scope or architecture blocker.

## 6. Done criteria
- [ ] In Safari at 100%, ⌘+ zoom levels and pinch-zoom, the 2D Plan text and lines are as sharp as the app's normal text.
- [ ] SVG and PNG imports show only the extracted layout. The source image is off by default and can be switched on.
- [ ] `testing.png` imports with its walls (outer and partition) at a confirmed scale. The DXF has no size-text zone names.
- [ ] The scale bar matches the reference: segmented, mono "0 … 2.5 m", 1/2/2.5/5 steps, correct against the grid and dimensions.
- [ ] The grid density follows zoom, in the same colours.
- [ ] All tests pass, and the final ponytail-review has no blocking findings.

## 7. Risks and questions
1. **The Safari page-zoom factor is measured indirectly**, because Safari has no API for it. If it's off, the fallback is still today's behaviour.
2. **Very large zoom × Retina** hits Safari's canvas size limit. The ratio is capped there, so the plan stays usable but may be slightly soft at extreme zoom.
3. **Please confirm the zoom cause:** in Safari, press **⌘0** (Actual Size) on the 2D Plan. If it immediately turns sharp, page zoom was the cause and §3.1 fixes it for every zoom level.
