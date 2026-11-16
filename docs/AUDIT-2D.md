# Phase 1 Audit: 2D Plan resolution, scale bar, dimension inputs

Branch `feat/2d-plan-quality`, based on `fix/file-import` (`21d1858`). This audit was read-only and no code was changed. I followed the ponytail-audit method.

Evidence was gathered in a headless Chromium with the real app and backend:
- **Baseline screenshots:** 40 shots in `docs/qa-shots-2d/baseline/`, untracked. That is 5 plans (the sample, plus imports of the 24×16 store as SVG, PDF, DXF and PNG) × 4 zooms (fit, 1×, 2×, 4×) × DPR 1 and 2. DPR means device pixel ratio: 2 on Retina screens.
- **Scripted reproduction:** the input bugs below were reproduced with a script, step by step.

Assumed load: one designer in one browser.

## What the 2D Plan is built from
- **Renderer:** Konva via react-konva on a `<canvas>` (`frontend/src/editor/Canvas2D.tsx`). World units are px at `PPM = 50` px per metre (`Canvas2D.tsx:14`). There is one `Stage` with one `Layer`, and the zoom is applied as the stage scale (`:334-344`).
- **Zoom and pan:** stored as **local React state**, `const [view, setView] = useState({ scale, x, y })` (`Canvas2D.tsx:56`).
  - It changes on fit (`:81-88`, triggered by `ed.fitNonce` and **also by `fp.widthM`/`fp.depthM`**), on wheel zoom (`:118-127`, clamped 0.15–8) and on stage drag-pan (`:345-347`).
  - Nothing outside Canvas2D can read it, so a scale bar would have no source of truth. **This is what the shared contract has to fix.**
- **Grid:** two Konva `Shape`s, a 1 m minor grid (`#dfe3e9`, hidden when the scale is below 0.45) and a 5 m major grid (`#c9ced7`). Both are 1 px strokes with `strokeScaleEnabled={false}` (`Canvas2D.tsx:367-411`).
- **Outer dimension lines:** in Canvas2D, `layers.dimensions`. They are 1 px `#6b7381` lines with ticks, and a 600-weight label in `#3b4250` at 11 px × 1.1 constant screen size (`Canvas2D.tsx:578-590`).
- **Legend card:** a DOM overlay in `EditorPage.tsx:172-176`. It uses `soft-panel-low pointer-events-none absolute bottom-3 right-3 z-10 rounded-[14px] px-3 py-2 text-[11px]`, with entries in `text-mute`. It is hidden in 3D.
- **Bottom-left corner:** free in 2D. In 3D it holds the "Generated…" note (`EditorPage.tsx:164-171`).
- **Right-hand panel:** `frontend/src/editor/Inspector.tsx`. All numeric fields use `NumberInput` (`frontend/src/components/ui/index.tsx:110-129`):
  - floor plan width, depth and wall height (`Inspector.tsx:49-52`);
  - zone centre, width and depth (`:102-105`);
  - corridor width (`:131`);
  - object X, Y, rotation, width/length, depth/thickness and height (`:184-190`).

## Resolution: where sharpness is lost
Konva **does** draw at the device pixel ratio when the page loads. At DPR 2 the canvas buffer is 1712 px for 856 CSS px, and close-ups of the vector plan are sharp. Blur comes from three specific causes.

1. **The pixel ratio is frozen at page load** (Konva reads `window.devicePixelRatio` once into `Konva.pixelRatio`, and nothing updates it).
   - **Reproduced:** load at DPR 1, switch to DPR 2 and zoom. The canvas buffer stays 856 px wide for 856 CSS px, and text and lines are visibly soft (`baseline/dprchange_after.png`).
   - **When this happens in practice:** you open the app on an external monitor and drag the window onto the MacBook's Retina screen, or you use browser zoom (⌘+ / ⌘−, which changes the DPR, for example to 2.2 or 1.8).
   - **Root cause:** nothing listens for DPR changes or updates the layer canvases.
2. **Imported raster plans are downscaled to a 2000 px WebP before they are stored** (`ImportPage.tsx` `downscale`, `UNDERLAY_MAX_PX = 2000`, added in the import work to fit localStorage).
   - The team's `test_case/my_first_plan.png` is 5015 px wide, so it loses 60% of its pixels and looks soft as soon as you zoom in (`baseline/png_z4_dpr2.png`).
   - A raster can never be sharper than its source, but this cap throws away detail the source had.
3. **Raster underlays are drawn with plain `drawImage` scaling.** That is fine at fit, but blocky or soft past the source resolution. This is expected for a raster, and the fix is to keep the source detail (point 2).
4. **Not causes** (checked):
   - SVG underlays are drawn by the browser from the vector at the target size, and are crisp at 4× / DPR 2.
   - DXF and PDF imports have no underlay; they are pure vectors.
   - The app has no CSS `transform: scale` on the canvas.
   - Konva text is drawn as vectors at the current zoom.
5. **Minor:** 1 px strokes at fractional screen positions (grid and dimension lines at DPR 1) cover two device pixels at half strength. This is only noticeable at DPR 1. It is a nice-to-have (snapping the grid to half pixels), not a root cause.

## Dimension inputs: reproduced bugs
Steps are scripted (`inputs.mjs`). The values are what the store and the field held after each keystroke.

| # | Steps | Result | Cause |
|---|---|---|---|
| I1 | Floor plan **Width**: select all, type `1`,`2` | Field shows `4` then `42`; width becomes **42 m** | `NumberInput` clamps to `min` (4) **on every keystroke** (`ui/index.tsx:122`), so "1" becomes 4 and the next key appends to it |
| I2 | Object **Width** (min 0.05): type `0.3` | `0`→`0.05`, then `0.05`… → **0.053** | Same per-keystroke clamp |
| I3 | Any field: select all, Backspace | The old value comes straight back; the field **cannot be emptied** | `""` → `parseFloat` → NaN → ignored, so the controlled value re-renders the old number |
| I4 | **Rotation**: type `-45` | `-` is rejected; the result is **45°**, not 315° (and it passes through 184°) | `-` alone is NaN → reset; the sign is lost |
| I5 | Floor plan **Width**/**Depth** while typing | The plan **re-fits and jumps** on every keystroke (canvas scale 0.597 → 0.341) | The fit effect depends on `fp.widthM`/`fp.depthM` (`Canvas2D.tsx:88`) |
| I6 | Object **X**: type `5.25` | **3 undo steps** for one edit | Every keystroke calls `patchObjects` with history on (`actions.ts:15-18`) |
| I7 | Object **Height**: type `1.234` | Stored 1.234, field shows 1.23 | Display rounds to 2 decimals, but the value is stored unrounded |
| I8 | Type `9`, press **Escape** | The value stays 9; Escape does not undo the typing | No Escape handling |
| I9 | Floor plan Width/Depth/Wall height | Changes **cannot be undone** | `patchFloorPlan` has no history (`projectStore.ts:122`) |

**Units:** every field is in metres (the suffix says "m"), and rotation is in degrees. There is no mm/m confusion in the code. **Locale:** `type="number"` follows the browser. A comma decimal ("2,5") is accepted only in browsers set to a comma locale; I did not test this.

## Audit findings (ponytail-audit format)

### Must fix
1. **The canvas does not follow DPR changes** (`Canvas2D.tsx`; Konva global `pixelRatio`).
   - **What this is:** Konva sizes each layer's canvas by `devicePixelRatio`, but only when the page loads.
   - **Problem:** after browser zoom or a move to another monitor, the canvas keeps its old ratio, so the plan is soft on Retina.
   - **Fix:** watch `matchMedia('(resolution: Xdppx)')`, and on change set `Konva.pixelRatio` and the layer canvases' pixel ratio, then redraw. This is about 10 lines.
   - **If we skip it:** "low resolution" on exactly the setup a designer with a MacBook and an external monitor uses.
2. **Typed values are clamped on every keystroke** (`ui/index.tsx:120-123`).
   - **What this is:** `NumberInput` applies and clamps each keystroke.
   - **Problem:** this causes bugs I1–I4 above, for example "12" becomes 42 m.
   - **Fix:** keep a text draft while the field is focused. Apply it (parsed, clamped, rounded) on Enter or blur, and revert on Escape. The look stays the same.
   - **If we skip it:** values are hard to type and silently wrong.
3. **The plan re-fits while you type its size** (`Canvas2D.tsx:88`).
   - **Problem:** the view jumps on each keystroke (I5).
   - **Fix:** fit only on the fit button, on mount and on import, not on every size change. Applying on commit (fix 2) also removes the per-keystroke jumps.

### Should fix
4. **Undo history fills up while typing** (I6).
   - **Fix:** fix 2 commits once per edit, so there is one undo step.
5. **Imported raster underlays lose detail at import** (`ImportPage.tsx` `UNDERLAY_MAX_PX = 2000`).
   - **Fix:** raise the cap, for example to 4096 px, while staying under the localStorage autosave limit. The existing fallback still drops the underlay if the quota is exceeded.
6. **The view transform is private to Canvas2D.**
   - **Problem:** a scale bar or any overlay cannot know metres per screen pixel.
   - **Fix:** put the view (`scale`, `x`, `y`) in `editorStore`, plus one small pure module with `pxPerMetre` and world↔screen helpers. This is the shared contract.
7. **Floor-plan size edits are not undoable** (I9).
   - **Fix:** route width and depth through history, or leave it as is. **This is a question for you.**

### Nice to have
8. **1 px grid and dimension lines straddle device pixels at DPR 1.** Snap their coordinates to whole screen pixels, plus 0.5, when drawing.

Verdict: fix 1–3 first. Then 5 and 6 enable the scale bar and sharper imports.
Not checked: Safari and Firefox (headless Chromium only); comma-locale browsers; real GPU frame times (the headless run uses software rendering).
