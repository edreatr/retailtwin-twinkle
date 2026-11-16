# PLAN-2D: sharp 2D Plan, scale bar, fixed dimension inputs

Status: **awaiting your approval**. No code changes before an explicit "approved".
Branch: `feat/2d-plan-quality`. The evidence is in `docs/AUDIT-2D.md` and the baseline screenshots in `docs/qa-shots-2d/baseline/`.

## 1. Summary
**Root causes:**
1. **Pixel ratio frozen at load.** Konva fixes the canvas pixel ratio when the page loads. After browser zoom, or moving the window between a 1× monitor and a Retina screen, the 2D Plan stays at the old resolution and looks soft.
2. **Imported PNGs are cut to 2000 px** at import, so zooming in shows lost detail.
3. **No shared zoom state.** The zoom and pan values live inside the canvas component, so a scale bar has nothing to read.
4. **Inputs apply every keystroke.** `NumberInput` applies and clamps each keystroke, which gives "12" → 42 m, "0.3" → 0.053, fields that cannot be emptied, a lost minus sign, view jumps and extra undo steps.

**Your decisions (2026-11-16):**
1. No other input cases for now.
2. A typed value applies **when you leave the field**. Enter does the same, and Escape reverts.
3. Inputs stay in **metres**.
4. The scale bar uses the **legend-card** style.
5. The plan's width and depth stay editable after import and are **undoable**, with the change visible in 2D and 3D (see the choice below).
6. Both screen types matter: a 1× external monitor and a Retina MacBook, including browser zoom.

**Approach:**
- Fix each cause at its source:
  - follow DPR changes live;
  - keep more source detail for raster underlays;
  - move the view into the editor store as one shared transform;
  - give `NumberInput` a text draft that commits on blur or Enter.
- The scale bar is a DOM overlay that reads the shared transform. It uses only existing classes, colours and fonts.
- No new dependencies.

**Your choice, decision 5: what happens to the walls when you change the plan's width or depth?**
- **(A) Recommended: the outer walls follow.**
  - Walls on the right edge and the bottom edge move to the new edge, together with any doors and windows on them.
  - Walls along the top and bottom (or left and right) stretch or shrink at the end that touches the moved corner.
  - Fixtures and zones stay where they are. Anything left outside the new size is shown with the existing red "invalid" outline.

  This fits "new dimensions from the client". The sample, and every import, puts the outer walls exactly on the plan edge, which is what makes this safe.
- **(B) Only the floor outline changes.** This is today's behaviour: the floor and the dimension lines resize, and you move the walls yourself.

Both options are undoable in one step, and both update 3D immediately.

## 2. Shared contract (Lead lands it first, in one small commit)
`frontend/src/editor/viewTransform.ts` (new, pure TypeScript, no React):
```ts
export const PPM = 50;                                   // world px per metre at zoom 1 (moved from Canvas2D)
export interface View2D { scale: number; x: number; y: number }   // Konva stage scale and offset, CSS px
export const pxPerMetre = (v: View2D) => PPM * v.scale;            // CSS px per metre on screen
export const worldToScreen = (v: View2D, p: { x: number; y: number }) => ({ x: v.x + p.x * PPM * v.scale, y: v.y + p.y * PPM * v.scale });
export const screenToWorld = (v: View2D, p: { x: number; y: number }) => ({ x: (p.x - v.x) / (PPM * v.scale), y: (p.y - v.y) / (PPM * v.scale) });
```
`frontend/src/store/editorStore.ts` gains `view2d: View2D` and `setView2d(v)`. This is not persisted, the same as the rest of the editor state.

Canvas2D reads and writes the view only through this store. The scale bar and tests read the same values, so there is one source of truth.

## 3. Tasks, files and hand-offs
### Lead
- Owns `frontend/src/editor/viewTransform.ts` (new) and the `view2d` slice in `frontend/src/store/editorStore.ts`.
- Lands them first, then merges, runs the reviews, and writes `docs/CHANGE_REPORT-2D.md`.

### 2D Rendering Engineer
**Files:** `frontend/src/editor/Canvas2D.tsx`, `frontend/src/pages/ImportPage.tsx` (the underlay size constant only).
1. Replace Canvas2D's local `useState` view with `useEditor` `view2d`/`setView2d`, and import `PPM` from `viewTransform`. Behaviour is unchanged.
2. **Follow DPR changes:**
   - watch `matchMedia(\`(resolution: ${devicePixelRatio}dppx)\`)`, and re-arm it after each change;
   - on change, set `Konva.pixelRatio`, call `setPixelRatio` on each layer canvas (scene and hit), and redraw.

   There is no cached bitmap and nothing is upscaled.
3. **Raster underlays:** raise `UNDERLAY_MAX_PX` from 2000 to **4096**. The existing autosave quota fallback still protects localStorage. Turn on high-quality image smoothing for the underlay image.
4. **Optional (nice to have):** snap the 1 px grid and dimension strokes to device pixels at DPR 1. This is only done if the before/after diff shows no colour or layout change.
5. Keep pan and zoom smooth: no extra re-renders, and the view is written to the store once per wheel or drag-end, as today.

### Scale & Measurement Engineer
**Files:** `frontend/src/editor/ScaleBar.tsx` (new), `frontend/src/pages/EditorPage.tsx` (one line to mount it, plus pointer-events kept off).
1. `niceScaleLength(pxPerMetre, maxPx = 120)` returns the largest length from {1, 2, 5} × 10ⁿ m (from 1 cm to 500 m) that fits within `maxPx`. The bar is that length × `pxPerMetre` wide.
2. The label is in metres ("1 m", "2 m", "5 m", "10 m"), and in cm below 1 m ("50 cm", "20 cm").
3. **Placement:** bottom-left of the 2D working area, `absolute bottom-3 left-3`, mirroring the legend. It is hidden in 3D, where the "Generated…" note uses that corner. It never overlaps the legend at the bottom-right.
4. **Style:** the legend card's exact classes (`soft-panel-low pointer-events-none … rounded-[14px] px-3 py-2 text-[11px]`). The bar is drawn as a 1 px `#6b7381` line with end ticks, like the outer dimension lines, and the label uses the legend's text colour. There is no new CSS.
5. **Agreement check:** a test proves that 24.0 m on the outer dimension line equals 24 × `pxPerMetre` on screen, and that the 1 m and 5 m grid spacings equal `pxPerMetre` and 5 × `pxPerMetre`.

### Inputs Engineer
**Files:** `frontend/src/components/ui/index.tsx` (`NumberInput` only), `frontend/src/editor/Inspector.tsx` (the floor-plan size fields only), `frontend/src/store/projectStore.ts` (undoable plan size).
1. **`NumberInput`:**
   - keeps a **text draft** while focused, so any partial text is allowed (`""`, `-`, `1.`, `0.0`);
   - **commits on blur or Enter:** parse (accepting `,` as the decimal mark), clamp to min/max, round to `decimals`, then call `onChange` **once**, and only if the value changed;
   - **Escape** restores the last value and blurs;
   - **an empty or invalid entry** restores the last value; it never becomes `NaN` or 0.

   Export a pure `parseNumberDraft(text, { min, max, decimals })` for tests. The look is identical: same element, classes and suffix.
2. Because each edit commits once, there is one undo step per edit, the view no longer jumps while typing, and rotation `-45` gives 315° through the existing normalisation.
3. **Undoable plan size:**
   - `projectStore` adds `widthM`/`depthM` to the undo snapshot;
   - a new `resizePlan(w, d)` action runs through history;
   - with **option A**, it also moves and stretches the boundary walls and their openings (a pure helper, `resizeBoundary(fp, w, d)`, in the same file);
   - the Inspector Width/Depth fields call `resizePlan`. The minimum stays 4 m.

### QA / Verifier
**Files:** `frontend/src/test/{viewTransform,scaleBar,numberInput,planResize}.test.ts` (new), plus the screenshot scripts in the Lead's scratchpad, which are not committed.
1. The baseline is already captured: 40 shots.
2. **Tests:**
   - transform round-trips;
   - nice-length table and agreement with the dimension lines and grid;
   - `parseNumberDraft` cases (`""`, `-`, `1.`, `,` decimals, min/max, rounding, Escape revert);
   - resize: undo restores everything, and walls follow with option A;
   - the existing UI-unchanged check, extended to `index.css`.
3. **Visual proof** after the build:
   - pixel-diff every baseline shot against its new counterpart;
   - re-run the DPR-change probe;
   - repeat the scripted input reproduction.

## 4. File ownership map
| Owner | Files |
|---|---|
| Lead | `frontend/src/editor/viewTransform.ts` (new), `frontend/src/store/editorStore.ts`, `docs/*-2D.md` |
| Rendering | `frontend/src/editor/Canvas2D.tsx`, `frontend/src/pages/ImportPage.tsx` |
| Scale & Measurement | `frontend/src/editor/ScaleBar.tsx` (new), `frontend/src/pages/EditorPage.tsx` |
| Inputs | `frontend/src/components/ui/index.tsx`, `frontend/src/editor/Inspector.tsx`, `frontend/src/store/projectStore.ts` |
| QA | `frontend/src/test/*.test.ts` (new files), `backend/tests/test_ui_unchanged.py` |

Not touched: `index.css`, `ToolPanel.tsx`, `AppShell.tsx`, `Scene3D.tsx`, the backend app code, and the import flow apart from one constant.

## 5. Sequence
1. The Lead commits `viewTransform.ts` and the `view2d` store slice (one small commit).
2. Rendering, Scale, Inputs and QA then build **in parallel**. Each owns its own files, codes against the contract, runs ponytail-review, and commits only its own paths. Nobody waits on anyone else; the scale bar can use a stub `view2d` until Canvas2D writes it.
3. QA verifies (§7), the Lead runs the final ponytail-review, then the change report.

The team runs on its own after approval, and only comes back to you for an architecture or scope blocker.

## 6. Proving the look is unchanged
- **Pixel diff at DPR 1:** each baseline shot is compared with its new version, with the scale-bar box excluded. It must be identical (≤0.1% of pixels, allowing anti-aliasing). The DPR-1 rendering path does not change.
- **DPR 2 and the DPR-change case:** compared by eye side by side. They must look the same, only sharper. The DPR-change probe must show the canvas buffer equal to CSS size × DPR.
- **Files that must not change:** `index.css`, `ToolPanel.tsx`, `AppShell.tsx`, `Scene3D.tsx`. A test fails if they change. `NumberInput` keeps the same markup and classes, and a test checks that.

## 7. Done criteria (Phase 4 checklist)
- [ ] The 2D Plan is crisp at 1× and 2× DPR at fit, 1×, 2× and 4× zoom, **and after a DPR change**, for the sample and for SVG, PDF, DXF and PNG imports.
- [ ] Before/after shows the same layout, colours, fonts and spacing. Only sharpness changes, plus the new scale bar.
- [ ] The scale bar is bottom-left, updates live with zoom, always shows a 1/2/5 × 10ⁿ length (m, or cm below 1 m), and matches the 24.0 m / 16.0 m dimension lines and the grid.
- [ ] The scale bar overlaps nothing, uses the legend-card style, and is hidden in 3D.
- [ ] The inputs accept typing, decimals, empty and partial values, Enter, blur and Escape, with no resets, `NaN` or drift. One undo step per edit, and no view jump while typing.
- [ ] The inputs are in metres. The panel and canvas stay in sync both ways: typing updates the canvas on commit, and a drag updates the panel.
- [ ] Plan width and depth can be edited after import, are undoable, and show in 2D and 3D (with walls following under option A).
- [ ] Pan and zoom stay smooth. 3D View and imports are unaffected.
- [ ] `npm test`, `tsc` and `uv run pytest` pass, and the final ponytail-review has no blocking findings.

## 8. Risks and open questions
1. **Raster detail vs storage.** A 4096 px underlay can still hit the localStorage quota on very large scans. The existing fallback then drops the underlay from autosave (with a warning). A raster can never be sharper than its source.
2. **Changing the pixel ratio at runtime** uses Konva's per-canvas `setPixelRatio`. This needs testing in Safari, which the headless check does not cover.
3. **Option A wall-following** relies on the outer walls lying on the plan edge. Walls drawn by hand off the edge are left alone (they behave as in option B).
4. **Locale:** a comma decimal is accepted on commit even in browsers with a dot locale, because the draft is parsed by the app, not the browser.
5. **Your call:** option **A** or **B** for decision 5.
