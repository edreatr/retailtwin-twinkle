# Team brief for PLAN.md drafts (from the Lead)

Read `docs/AUDIT.md` first. This is read-only planning: **do not edit code or move files.** Write only your own draft file, `docs/plan-drafts/<role>.md`. Use at most about 80 lines, in very simple English.

## The user's decisions (2026-11-16)
1. A **Python backend** (FastAPI) does the parsing *and* the mapping. It must be future-proof: versioned API routes (`/api/v1/...`), so more APIs and layers can be added later (for example the simulation engine).
2. Real samples are in `test_case/`. They are a SpacePlanner.co export of one room, 12.21 m × 12.52 m (155.32 m²).
   - DXF R2000, `$INSUNITS=6` (metres). Entities: LWPOLYLINE×5, TEXT×4, DIMENSION×4. Layers: `SP_WALLS`(3), `SP_ROOMS`(1), `SP_ROOM_LABELS`(3), `SP_DIMENSIONS`(4), `SP_NORTH`(2).
   - SVG: `width=297mm height=210mm viewBox 0 0 2006 1418`. It has filled `<path>` wall bands (`#cbd5e1`), a room fill, dimension lines with `<text>` such as "12.52 m" and "12.21 m", a title block ("My First Plan", "Not to scale · Units m"), a logo text and a 2 m scale bar. The page itself is **not** to scale.
   - PDF: one A4-landscape page (841.89 × 595.28 pt). It is the same vector drawing.
   - PNG: 5015×3545 px. It is the same drawing rasterised.
   - The title block, logo, north arrow and scale bar are noise and must be ignored.
3. PNG: **auto-trace** walls and columns (OpenCV). Everything else is traced by hand in the editor.
4. **Never assume a scale.** Use file units when they are present. Otherwise suggest a scale from dimension texts (for example "12.21 m" next to a dimension line), and the user must confirm it. If neither is available, the user enters a known dimension.
5. Low-confidence items **still import**, flagged. The user fixes them in the editor.
6. Zones **support polygons**.
7. `main` is untouched by anyone else. The reorganisation and this feature must land before the team works on the code.

## Shared contract (Lead-owned; code against this)

### RawPrimitives (parser output, JSON)
```
RawPrimitives {
  source: { type: 'dxf'|'svg'|'pdf'|'png', fileName, page?: number }
  units: { name: 'm'|'cm'|'mm'|'in'|'ft'|'px'|'pt'|null, metresPerUnit: number|null }   // null = unknown
  bounds: { minX, minY, maxX, maxY }        // file units, y DOWN (DXF flipped by the parser)
  primitives: Primitive[]
  raster: { pxWidth, pxHeight } | null      // PNG / scanned PDF
  warnings: string[]
}
Primitive { id, type: 'line'|'polyline'|'polygon'|'arc'|'circle'|'text'|'dimension',
  layer: string|null, points?: [x,y][], closed?: bool, center?: [x,y], radius?, startAngle?, endAngle?,
  text?: string, fill?: string|null, stroke?: string|null, strokeWidth?: number|null,
  measurement?: number|null   // dimension value in file units, when known
}
```

### ImportResult (mapper output = SharedGeometry, JSON)
This is a subset of the existing `FloorPlan` (`frontend/src/domain/types.ts`). It is not a new model.
```
ImportResult {
  scale: { metresPerUnit: number|null, source: 'file-units'|'dimension-text'|'user'|null, needsConfirmation: bool }
  floorPlan: { widthM, depthM, objects: FloorPlanObject[], zones: Zone[] }   // metres, origin top-left, +y south
  warnings: string[]
}
```
Schema additions, all **optional** so old saved projects still load (no migration):
- `FloorPlanObject.confidence?: number` (0–1) and `Zone.confidence?: number`. Below 0.6 is "low"; the review step and editor flag it.
- `Zone.polygon?: {x,y}[]`: absolute metres. `x, y, width, depth` stay as the bounding box, so existing code keeps working. Renderers and the nav grid use `polygon` when it is present.
- `provenance: 'imported'` for everything mapped from a file.

### API (backend)
- `POST /api/v1/import/parse` (multipart `file`) → `RawPrimitives`
- `POST /api/v1/import/map` `{ raw: RawPrimitives, metresPerUnit?: number }` → `ImportResult`. A scale change re-maps without uploading the file again.
- `GET /api/v1/health`
- The Vite dev server proxies `/api` to `localhost:8000`. Everything runs locally (NDA).

### Proposed layout (the Organiser may refine it)
```
frontend/   current app (src/, index.html, vite.config.ts, tsconfig.json, package*.json)
backend/    pyproject.toml (uv), app/main.py, app/api/v1/, app/importers/{dxf,svg,pdf,png}.py, app/mapping/, app/models.py, tests/
shared/     geometry.schema.json, generated from the backend Pydantic models (the source of truth for the wire format)
fixtures/   QA samples (the 24×16 store in 4 formats + test_case copies)
docs/
```
Tooling: system Python is 3.9, and `uv` is installed, so use uv-managed Python 3.12. Node 22 is at `~/.local/node-v22.23.5-darwin-arm64/bin`.

## Rules
- Use the ponytail skill: make the smallest change that fully solves the task, and do not add speculative abstractions.
- Reuse the existing model, renderers and 3D extrusion. Do not build a parallel pipeline.
- Prefer maintained libraries. State the licence and size of every new dependency. Avoid AGPL (no PyMuPDF).
- Every file that will change has exactly one owner.

## Your draft must contain
1. Tasks (numbered, each small and checkable).
2. Files you will create or edit (exact paths after the reorganisation).
3. New dependencies: name, licence, approximate size, and why.
4. Hand-offs: what you need from whom, and what you deliver to whom.
5. Risks and open questions for the Lead.
