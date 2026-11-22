# Retail Twin

A web app for trying out retail store layouts before they are built. Designers import or draw a floor plan, see it in 2D and 3D, set the shopper context and scenarios, and (later) simulate how shoppers move through the space.

## What it does today
- **Import a floor plan:** DXF, SVG, PDF, PNG or JPG. Imported files become editable walls, doors, windows, pillars, shelving, tables, counters and zones, at real-world scale. Zones keep their drawn names and arrive uncategorised, with a suggested category you can accept. The scale is read from the drawing itself (file units, dimension labels, scale bar, scale note, units text; offline OCR for images and scans), so no typing is needed; disagreements and estimates are shown as a note, and Calibrate stays as an optional override.
- **Edit in 2D:** draw and move walls, fixtures and zones on a plan with a grid, dimensions and a scale bar. Fixtures take the colour of the zone they stand in. Walkpaths (preferred, restricted or blocked corridors) are drawn on 0.5 m floor tiles: tiles under solid objects show red and can't be picked (except for blocked paths), door tiles can, and points snap to tile centres while Snap is on. The hovered tile and the path itself show the path type's colour (green, orange or red), and a selected path is drawn thicker. A path that doesn't start and end at a door, entrance or exit shows a warning. While drawing a walkpath, Ctrl/Cmd+Z or Backspace removes the last point. Walls are drawn click, move, click, chained from one wall to the next; Esc or Enter ends the chain and clicking the first point closes the room (press-drag still draws a single wall). Wall ends snap to an existing wall's end, onto a wall's line (T-joints) or to a pillar face, with a small marker showing which; Snap off turns this off. Chained walls meet with clean corners. Pan (H) drags the view without moving objects. With two gondolas or two wall shelves selected, the right panel can align them side by side or back to back. With two or more selected, Align lines them up with the first-selected one in a row or a column, chosen from how they sit (the button says which).
- **Gondolas:** an oval greyscale gondola in sizes S (1.2 × 0.6 × 1.2 m), M (1.8 × 0.8 × 1.4 m) and L (2.4 × 0.9 × 1.5 m) and finishes Light grey, Mid grey and Graphite, picked in the left panel while placing and in the right panel for a selected gondola. Typed dimensions show as Custom. Inside a zone, a gondola's body takes a lighter shade of the zone's category colour (lightest for Light grey, deepest for Graphite) and its products the full colour; outside a zone, or with Category colours off, it stays grey. The top of the right panel shows a 3D preview of the fixture being placed or selected. Switches across the app (2D/3D, camera, sizes, finishes, page toggles) use a sliding frosted-glass thumb; it switches instantly with reduced motion on.
- **View and edit in 3D:** the 3D model is generated from the same plan. Shelving, fixtures and zones can be moved, placed and (for zones) resized, drawn and edited in 3D, sharing undo with 2D. Walkpaths can be drawn and edited in 3D the same way as in 2D, on the same tiles. Walkpaths show their coloured corridor band in 3D too. The Iso preset is a true, centred isometric view, Pan drags the view, and in the orthographic camera the walls fade while a fixture is selected. Walls can be drawn in 3D exactly as in 2D (same snapping), and pillars, windows, doors, entrances and exits can be placed by click; a see-through copy follows the cursor for every place tool, and clicks with a draw or place tool never select. Dimension labels sit outside the room on the two sides facing the camera and hide when a wall covers their line. The Window tool's see-through copy stays visible over a wall, cut into it exactly where the window will go. Walkpath points, zone handles, the wall-snap marker and the hovered tile are hidden by walls and objects in front of them and can't be grabbed through them; behind faded walls they show faintly. Pointing the Walkpath tool at a wall picks the tile at its foot.
- **Rotate:** `R` turns the selected shelves, gondolas, fixtures, tables and counters 45° anticlockwise (seen from above) and `Shift+R` 45° clockwise, in 2D and 3D; the ↺ / ↻ buttons in the right panel do the same. Several items turn together around their shared centre as one undo step; locked items stay put. With the Shelf, Gondola or Fixture tool active, `R` / `Shift+R` turn the item before you place it (the 3D preview turns with it; the tool's tooltip shows the angle), and the angle goes back to 0° when you change tool. When there is nothing to rotate, `R` still selects Measure.
- **Walk (3D, Eye level):** `W` `A` `S` `D` walk forward / left / back / right at 1.4 m/s (hold `Shift` for 3 m/s), and dragging turns your head. Walls stop you except through doors, entrances and exits, and pillars and fixtures stop you too. While Eye level is on, `W` and `S` walk instead of picking the Wall and Shelf tools. Everywhere else they still pick those tools, and `Cmd/Ctrl+S` and `Cmd/Ctrl+D` are unchanged.
- **Align:** any 2+ selected shelves, gondolas, displays, tables or counters (kinds can mix) can be aligned side by side, back to back, or in a row or column.
- **Object catalogue:** the left panel lists every kind of object in the plan with a count. Hovering a kind or an item outlines it in 2D and 3D, and clicking selects it; selected objects also get a soft green glow. With several items of one kind selected, the right panel lists each one's position, size, rotation and zone, lets you edit X/Y, and resizes them all at once (locked items are skipped).
- **Store context:** location, retail type, product categories and their weights.
- **Scenarios:** shopper mission mixes, crowd levels, time of day.

- **Simulation:** an agent-based shopper model (see [docs/MODEL.md](docs/MODEL.md)). Play watches shoppers move at 1×–600× in 2D or in 3D (iso, overhead, eye-level, or following one shopper; walls can be made see-through), and Run full simulation computes the whole scenario in a background worker with progress and Cancel. Either way, the finished result is saved with the project, and it is marked out of date when the layout, category weights or scenario change.

The Results page's analysis views (heatmaps, charts, recommendations) are not built yet. Default numbers in the app are illustrative assumptions.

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
