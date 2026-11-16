# Agent Team Prompt: RetailTwin "Twinkle" 2D Plan Resolution, Scale Bar and Dimension Inputs

Paste everything below the line into Claude Code (agent teams enabled) from the repo root of `retailtwin-twinkle`.

---

Create an agent team to improve the **2D Plan view** of this repo (RetailTwin "Twinkle", a 2D plan + 3D view retail store planner). It's the same team that fixed file importing last time.

Work in this order: **context → audit → clarify → plan (user approval) → build (all teammates in parallel, automatically) → verify → change report**.

**Hard gate:** no code is written, moved or deleted until the user has seen `docs/PLAN-2D.md` and replied with explicit approval. Reading, profiling, taking screenshots and asking questions are all fine before then. **After approval**, the team works in parallel and runs on its own through to the change report, without stopping for check-ins. The one exception is a blocker that changes architecture or the agreed scope.

## Context

- The previous task (importing PNG, SVG, PDF and DXF into the shared geometry) is done, and the user has tested it. Imports look correct in **3D View**.
- Read these before starting: `docs/AUDIT.md`, `docs/PLAN.md`, `docs/CHANGE_REPORT.md` and `docs/IMPORT.md`. The code is now split into `frontend/` and `backend/`.
- The reference screenshots are in `./import file/`. `positive_2d.jpg` is the 2D Plan as it looks today: grid, outer dimension lines (24.0 m / 16.0 m), zones, fixtures, a legend card at bottom-right, and toolbars at the top.

## Problems to solve

1. **The 2D Plan is low resolution.** Lines, text and imported content look soft, blurry or pixelated, especially on Retina/HiDPI screens and when zoomed in.
2. **There is no scale reference.** Add a **scale bar in the bottom-left corner of the working area**, so designers can judge real-world distances at a glance.
3. **The dimension inputs in the right-hand panel misbehave when a value is typed in.** The audit must reproduce the exact symptoms; see "Clarify".

## Non-negotiables

- **Don't change the look of the UI.** Keep the same layout, colours, fonts, spacing, toolbar, legend card, panel and icons. The 2D Plan should look identical, only sharper and more precise.
- The scale bar must look native to the app. Reuse the existing design tokens and the style of the legend card or dimension lines (font, colour, rounded panel). Don't introduce a new visual language.
- Keep 3D View, importing and the existing plans working exactly as they do now.

## Coding rules (all teammates)

- Use the **`ponytail` skill for every coding task**: the smallest change that fully solves the task, no speculative abstractions, and a short reply.
- The Lead runs **`ponytail-audit`** on the 2D-related code in Phase 1.
- Before any change is merged, it gets a **`ponytail-review`** pass.
- Fix root causes, not symptoms. For example, render at the device pixel ratio instead of upscaling a blurry bitmap.
- Work on a new git branch. Commit after each phase.

## Team (the same team as last time, with roles adapted to this task)

1. **Lead / Architect**
   - Runs the audit and owns `PLAN-2D.md`.
   - Defines the shared contract: one source of truth for the view transform (world metres ↔ screen pixels, zoom and pan), which the renderer, the scale bar and the inputs all read from.
   - Sequences the work, resolves file conflicts, and is the only one who talks to the user.
2. **2D Rendering Engineer** (previously the Frontend Engineer)
   - Fixes resolution.
   - If the plan uses a canvas: size the backing store by `devicePixelRatio`, and redraw on zoom and resize instead of scaling a cached bitmap.
   - Draw geometry, the grid and labels as vectors at the current zoom. Align strokes to the pixel grid so thin lines stay crisp, and render text sharply.
   - If the plan uses SVG: check `viewBox`, `preserveAspectRatio`, any CSS transform scaling of rasters, and `vector-effect` on strokes.
   - Imported underlays: keep SVG, PDF and DXF as vectors where possible. Otherwise re-rasterise PDFs and PNGs at a resolution matched to the zoom, within a memory cap.
   - Keep panning and zooming smooth: redraw only when needed and keep frame time reasonable.
3. **Scale & Measurement Engineer** (previously the Geometry Mapping Engineer)
   - Builds the bottom-left scale bar.
   - It reads from the shared view transform and updates live with zoom.
   - It picks a "nice" length (1, 2 or 5 × 10ⁿ: 0.5 m, 1 m, 2 m, 5 m, 10 m…) so the bar stays within a sensible pixel width. It shows the length in metres and switches to cm for very short lengths.
   - It stays fixed to the bottom-left of the working area and does not overlap the legend or other overlays.
   - Checks that the grid spacing, the dimension lines and the scale bar all agree. For example, 24.0 m on the outer dimension equals 24 × the scale-bar metre length on screen.
4. **Inputs Engineer** (previously the Import/Parsing Engineer)
   - Reproduces and fixes the dimension-input bugs in the right-hand panel. Likely suspects to check:
     - controlled inputs that reset or lose the cursor while typing
     - empty or partial values (`""`, `-`, `1.`) becoming `NaN` or `0`
     - decimal and locale handling
     - unit confusion (mm vs m)
     - rounding drift
     - values that apply on every keystroke instead of on Enter or blur
     - no clamping or validation for min/max values
     - the panel and the canvas falling out of sync both ways
   - Keeps the inputs' appearance unchanged. Only fix behaviour.
5. **QA / Verifier**
   - Before any change, captures **baseline screenshots** at fixed zooms (fit, 100%, 200%, 400%) at both 1× and 2× device pixel ratio. Includes one plan of each import type.
   - Writes tests for:
     - the scale-bar "nice number" logic and its agreement with the view transform
     - the dimension-input parsing and validation cases
     - a regression check that the layout and colours are unchanged
   - Compares before and after visually: same look, sharper result.

## Phases

### Phase 1: Context and audit (Lead, with read-only help from all)

- Read the previous `docs/` files and run `ponytail-audit` on the 2D Plan, view-transform and right-panel code.
- Produce `docs/AUDIT-2D.md` covering:
  - the 2D render tech (canvas, SVG, WebGL or a library)
  - where resolution is lost, with file and line references
  - how zoom and pan are stored
  - where the grid, dimension lines and legend are drawn, so the scale bar can match their style
  - the dimension-input component(s) and every bug reproduced, with steps
- QA captures the baseline screenshots in this phase.

### Phase 2: Clarify (Lead → user)

Send the user **one message** with the audit summary and only the questions the audit couldn't answer. Likely questions:

1. **Dimension inputs:** which fields go wrong (width, depth, height, position, rotation?), and what exactly happens: the value resets, it jumps, the cursor moves, it rounds wrongly, or the wrong unit is used? Confirm the reproduced list.
2. Should a dimension input apply as you type, or only on Enter or blur?
3. Which units do designers expect in the inputs: metres with 2 decimals, or mm?
4. Scale bar: is the rounded-panel style (like the legend card) fine, or would plain lines without a panel (like the dimension lines) be better? Should it hide in 3D View?
5. What screens and zoom levels matter most? This sets the resolution and performance budget, for example for large imported PDFs.

### Phase 2b: Plan, then wait for the user's approval

Each teammate drafts their part. The Lead merges the drafts into **`docs/PLAN-2D.md`** and sends it to the user. It must cover:

- **Summary:** the root causes and the chosen approach.
- **Shared contract:** the view-transform API (world ↔ screen, zoom, DPR) that every teammate uses.
- **Per-teammate tasks:** each teammate's tasks, the files they own, any new dependencies (aim for none), and their hand-offs.
- **File ownership map:** every file that will change has exactly one owner, so parallel work never collides.
- **Sequence:** the work runs in parallel, so this lists any small shared pieces that must land first, such as the view-transform contract.
- **Look-preservation strategy:** how "no visual change other than sharpness" will be proven.
- **Risks** (performance, memory for large rasters) **and open questions.**
- **Done criteria:** the Phase 4 checklist.

Then **stop and wait.** Revise the plan if the user asks for changes. Begin Phase 3 only after an explicit "approved" (or equivalent).

### Phase 3: Build (all teammates at the same time, running on their own)

Once the plan is approved, the Rendering, Scale & Measurement, Inputs and QA teammates all start **simultaneously**. Rules for parallel work:

- If the shared view-transform contract doesn't exist yet, the Lead lands it first as a small commit. Everyone else codes against it, using stubs until the real pieces land.
- Edit only files you own under the ownership map. If you need a change in someone else's file, message its owner or the Lead.
- QA writes tests and runs visual comparisons continuously, not just at the end.
- Post short progress updates to the Lead. The team keeps going without the user unless a decision changes the architecture or the agreed scope.

### Phase 4: Verify (QA)

- [ ] The 2D Plan is crisp at 1× and 2× DPR at every tested zoom: lines, text, grid and imported content (PNG, SVG, PDF, DXF).
- [ ] Before/after screenshots show the same layout, colours, fonts and spacing; only sharpness has changed.
- [ ] The scale bar sits bottom-left of the working area, updates live with zoom, always shows a round length, and is accurate. It matches the 24.0 m / 16.0 m dimension lines and the grid.
- [ ] The scale bar overlaps nothing and matches the existing style.
- [ ] The dimension inputs accept typing, decimals, empty or partial values, Enter, blur and Escape with no resets, `NaN` or drift.
- [ ] The dimension inputs show the correct units, and the panel and canvas stay in sync both ways.
- [ ] Pan and zoom stay smooth, and 3D View and imports are unaffected.
- [ ] The tests pass, and the final `ponytail-review` has no blocking findings.

### Phase 5: Change report (Lead compiles; every teammate contributes their section)

Write **`docs/CHANGE_REPORT-2D.md`** and send its summary to the user. It must cover:

1. **Overview:** the problems, the root causes found, and what was fixed.
2. **Plan vs actual:** each `PLAN-2D.md` item marked done, changed or dropped, with the reason for any change.
3. **Changes by teammate:** files added, changed and deleted, with a one-line reason each, and the commit hashes.
4. **Resolution:** before/after screenshots at each zoom and DPR, plus any performance numbers.
5. **Scale bar:** how it works, the nice-number steps, and a screenshot.
6. **Dimension inputs:** each bug, its cause and its fix, with the test that covers it.
7. **Look preservation:** evidence that the UI is unchanged apart from sharpness.
8. **Tests:** what was added and what passes.
9. **Known limits and follow-ups.**
10. **How to try it.**

## Deliverables

- `docs/AUDIT-2D.md`
- `docs/PLAN-2D.md`, approved by the user
- A sharp 2D Plan, the bottom-left scale bar and fixed dimension inputs, with no other visual change
- Tests and before/after screenshots
- `docs/CHANGE_REPORT-2D.md`
