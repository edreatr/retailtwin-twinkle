# Retail Twin

A web app for trying out retail store layouts before they are built. Designers import or draw a floor plan, see it in 2D and 3D, set the shopper context and scenarios, and (later) simulate how shoppers move through the space.

## What it does today
- **Import a floor plan:** DXF, SVG, PDF, PNG or JPG. Imported files become editable walls, doors, windows, pillars, shelving, tables, counters and zones, at real-world scale. Zones keep their drawn names and arrive uncategorised, with a suggested category you can accept. The scale is read from the drawing itself (file units, dimension labels, scale bar, scale note, units text; offline OCR for images and scans), so no typing is needed; disagreements and estimates are shown as a note, and Calibrate stays as an optional override.
- **Edit in 2D:** draw and move walls, fixtures and zones on a plan with a grid, dimensions and a scale bar. Fixtures take the colour of the zone they stand in. Walkpaths (preferred, restricted or blocked corridors) are drawn on 0.5 m floor tiles: tiles under solid objects show red and can't be picked (except for blocked paths), door tiles can, and points snap to tile centres while Snap is on. The hovered tile and the path itself show the path type's colour (green, orange or red), and a selected path is drawn thicker. A path that doesn't start and end at a door, entrance or exit shows a warning.
- **View and edit in 3D:** the 3D model is generated from the same plan. Shelving, fixtures and zones can be moved, placed and (for zones) resized, drawn and edited in 3D, sharing undo with 2D. Walkpaths can be drawn and edited in 3D the same way as in 2D, on the same tiles.
- **Object catalogue:** the left panel lists every kind of object in the plan with a count. Hovering a kind or an item outlines it in 2D and 3D, and clicking selects it; selected objects also get a soft green glow. With several items of one kind selected, the right panel lists each one's position, size, rotation and zone, lets you edit X/Y, and resizes them all at once (locked items are skipped).
- **Store context:** location, retail type, product categories and their weights.
- **Scenarios:** shopper mission mixes, crowd levels, time of day.

The shopper simulation and the results pages are not built yet. Default numbers in the app are illustrative assumptions.

## How it is built
- `frontend/`: React + TypeScript (Vite). 2D with Konva, 3D with three.js.
- `backend/`: Python FastAPI service that reads uploaded floor-plan files (`/api/v1/...`). Runs locally.
- `shared/`: the data format shared by both sides.
- `fixtures/`: sample files used by the tests.
- `docs/IMPORT.md`: how file import works and how to add a format.

## Run it
You need Node 22 and [uv](https://docs.astral.sh/uv/). Run each in its own terminal:

```bash
cd backend  && uv sync && uv run uvicorn app.main:app --reload --port 8000
cd frontend && npm ci && npm run dev    # open http://localhost:5173
```

Tests: `cd backend && uv run pytest` and `cd frontend && npm test`.
