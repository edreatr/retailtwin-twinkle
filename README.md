# Retail Twin — Layout & Shopper Simulation (Phase 1)

Web app for testing retail store layouts before physical implementation.
Stack: React 18 · TypeScript (strict) · Vite · Tailwind v4 · Zustand · React Konva (2D) · three.js / React Three Fiber / drei (3D) · Recharts · Vitest.

Two terminals (Node 22, uv with Python 3.12):

```bash
cd backend  && uv sync && uv run uvicorn app.main:app --reload --port 8000
cd frontend && npm ci && npm run dev        # http://localhost:5173 (proxies /api to :8000)
cd backend  && uv run pytest     # tests
cd frontend && npm test
cd frontend && npm run build    # typecheck + production build
```

## Architecture

```
backend/       FastAPI (local only). Versioned routes under /api/v1: /health, /import/parse, /import/map.
  app/importers/  parse(file) → RawPrimitives (DXF ezdxf, SVG svgelements, PDF pdfplumber, PNG/JPG OpenCV)
  app/mapping/    map(raw, scale) → walls, openings, pillars, fixtures, polygon zones in metres
  app/models.py   the wire contract
fixtures/      Sample files (24×16 store in 4 formats, team test_case, bad files) + generate.py
shared/        Wire-format schema generated from the backend models.
frontend/src/
  domain/      Pure TS, no React. Single source of truth for the model.
    types.ts       Project, Store, FloorPlan, FloorPlanObject, Fixture, Category, Walkpath, StoreContext,
                   ShopperMission, Scenario, ShopperAgent, SimulationConfiguration, SimulationResult, Recommendation
    geometry.ts    Oriented-box maths, SAT overlap, validity checks, wall snapping (metres, +y = south, rotation CW°)
    navgrid.ts     Walkable-grid rasterisation of the SAME geometry (+ flood fill). A* / agents build on this (Phase 4)
    missions.ts    4 missions, documented initial behavioural parameters, presets, mix normalisation
    categories.ts  Retail presets, weight normalisation        mrt.ts  Partial MRT name list (no demographics)
    importers.ts   Format list, SVG inspector, ImportResult → FloorPlan (planFromImport)
    progress.ts    Stage completion + readiness checks         sample.ts  Seeded 24×16 m beauty store
  store/       projectStore (persisted, undo/redo of layout), editorStore (tool/selection/view/layers)
  editor/      Canvas2D (Konva), Scene3D (R3F), ToolPanel, Inspector, actions
  components/  AppShell (sidebar/topbar), ui kit, FloorPlanPreview (read-only SVG)
  pages/       Import · Editor · Context · Scenario · Simulation · Results
```

2D, 3D, the nav grid and the readiness checks all read `project.floorPlan` — there is no second copy of the layout.

## Working today (Phase 1)

- Six-stage shell, persistent sidebar with completion state, editable project title, Save / Export / Open (versioned JSON), local autosave.
- **Editor**: 2D canvas (zoom, pan, grid, snapping, select / multi-select, move, resize, rotate, draw walls, place entrances/exits/doors/windows (snap to walls), pillars, shelves, gondolas, fixtures, draw category zones, draw/edit walkpaths (preferred / restricted / blocked), measure, lock/unlock, hide, duplicate, delete, undo/redo, invalid-object highlighting, layer toggles, inspector with numeric editing and category assignment). Keys: V M H R W E X P S G F Z K, Del, Ctrl+Z / Shift+Z / D / S, arrows.
- **3D**: generated from the same geometry — extruded walls with door/window openings cut out, pillars, shelf/gondola/fixture models with category-coloured stock, shadows, perspective/orthographic, iso / top-down / eye-level presets, orbit/pan/zoom, selection synced with 2D.
- **Import**: DXF, SVG, PDF (vector or scanned), PNG and JPG become real walls, entrances/exits/doors, windows, pillars, fixtures and polygon zones, so 2D and 3D work straight away. Scale comes from file units, else a suggestion from dimension labels that you confirm, else two-point calibration; it is never assumed. Low-confidence items are named "… (check)" and left unlocked. Needs the backend running.
- **Context**: searchable MRT selector, retail-type category suggestions, editable categories, weight sliders/inputs, total + normalise + restore, chart, CSV upload with mapping preview and confirm-before-apply.
- **Scenario**: scenario list (add/duplicate/delete), presets, mission-mix with 100 % validation, per-mission behavioural parameters, day/duration/crowd with derived arrivals, expected visitors and estimated concurrency, seed.
- **Simulation page**: readiness checks (incl. entrance → zone reachability on the nav grid) and navigation-grid preview.

## Not built yet (honest list)

- **Simulation engine, agents, A* routing, 3D shopper proxies, playback** (Phase 4). Playback controls are disabled placeholders.
- **Results, heatmaps, category reach, recommendations, scenario comparison, CSV/chart export** (Phase 5). Only "export scenario assumptions" works.
- **AI-assisted weights/mission mixes and research upload** (Phase 6); XLSX/PDF/DOCX parsing.
- **GLB/GLTF/OBJ import**. PNG/JPG import traces walls and pillars only; fixtures, doors and zones in images are drawn by hand.
- Walkpath editing has no "insert node on segment"; multi-object drag does not preview live; 3D walls in front of the camera are not auto-faded.
- MRT list is partial; no station-level demographics are included, deliberately.
- Persistence is browser localStorage + JSON export; the local backend handles file import only.

All preset values (weights, mission mixes, behaviour parameters, arrival rates) are **illustrative hypotheses**, labelled as such in the UI.
