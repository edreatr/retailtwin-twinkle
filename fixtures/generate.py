"""Dev-only: write the 24 x 16 m sample store as DXF, SVG, PDF and PNG from store.json, plus bad/ files.

Run from the repo root:  uv run --project backend python fixtures/generate.py
store.json comes from frontend/src/test/fixtureSource.test.ts (sample.ts), so all four files match the app's sample.
Plan frame: metres, origin top-left wall centreline, +y south, rotation clockwise degrees (frontend/src/domain/types.ts).
"""
import json
import math
from pathlib import Path

import ezdxf
from PIL import Image, ImageDraw, ImageFont
from reportlab.lib.pagesizes import A3, landscape
from reportlab.pdfgen import canvas

HERE = Path(__file__).parent
OUT = HERE / "store_24x16"
STORE = json.loads((OUT / "store.json").read_text())
W, D = STORE["widthM"], STORE["depthM"]

LAYER = {"wall": "WALL", "entrance": "DOOR", "exit": "DOOR", "door": "DOOR", "window": "WINDOW",
         "pillar": "COLUMN", "shelf": "SHELF", "gondola": "GONDOLA", "fixture": "FIXTURE", "checkout": "FIXTURE"}
FILL = {"WALL": "#374151", "DOOR": "#16a34a", "WINDOW": "#93c5fd", "COLUMN": "#4b5563",
        "SHELF": "#9ca3af", "GONDOLA": "#9ca3af", "FIXTURE": "#d1d5db"}
ZONE_FILL = "#e0f2f1"
INK = "#1f2937"
DRAW_ORDER = ["SHELF", "GONDOLA", "FIXTURE", "WALL", "WINDOW", "DOOR", "COLUMN"]


def corners(o):
    """Oriented box -> 4 corners in plan metres (y down, rotation clockwise on screen)."""
    a = math.radians(o["rotation"])
    c, s = math.cos(a), math.sin(a)
    hw, hd = o["width"] / 2, o["depth"] / 2
    return [(round(o["x"] + lx * c - ly * s, 6), round(o["y"] + lx * s + ly * c, 6)) for lx, ly in ((-hw, -hd), (hw, -hd), (hw, hd), (-hw, hd))]


def zone_rect(z):
    x0, y0 = z["x"] - z["width"] / 2, z["y"] - z["depth"] / 2
    return [(x0, y0), (x0 + z["width"], y0), (x0 + z["width"], y0 + z["depth"]), (x0, y0 + z["depth"])]


def zone_label_at(z):
    return z["x"] - z["width"] / 2 + 0.3, z["y"] - z["depth"] / 2 + 0.6


OBJS = sorted(STORE["objects"], key=lambda o: DRAW_ORDER.index(LAYER[o["kind"]]))
# Shared annotations, plan metres. Dimension lines sit just outside the walls; the title and scale bar are noise.
DIMS = [((0, -0.8), (W, -0.8), "24.0 m", 0), ((-0.8, 0), (-0.8, D), "16.0 m", 90)]
OPENING_TEXT = [(o["x"], D + 0.7, o["kind"].upper()) for o in STORE["objects"] if o["kind"] in ("entrance", "exit")]
TITLE = (0, -2.2, "SAMPLE STORE  ·  1:100  ·  QA fixture")
SCALE_BAR = (0, D + 1.6, 2.0)  # x, y, length in metres


def write_dxf():
    doc = ezdxf.new("R2000", setup=True)
    doc.header["$INSUNITS"] = 6  # metres
    for name in set(LAYER.values()) | {"ZONE", "DIM", "TITLE"}:
        doc.layers.add(name)
    msp = doc.modelspace()
    up = lambda p: (p[0], -p[1])  # DXF is y-up
    for z in STORE["zones"]:
        msp.add_lwpolyline([up(p) for p in zone_rect(z)], close=True, dxfattribs={"layer": "ZONE"})
        msp.add_text(z["name"], height=0.35, dxfattribs={"layer": "ZONE", "insert": up(zone_label_at(z))})
    for o in OBJS:
        msp.add_lwpolyline([up(p) for p in corners(o)], close=True, dxfattribs={"layer": LAYER[o["kind"]]})
    for x, y, t in OPENING_TEXT:
        msp.add_text(t, height=0.35, dxfattribs={"layer": "DOOR", "insert": up((x - 0.8, y))})
    msp.add_linear_dim(base=(0, 0.8), p1=(0, 0), p2=(W, 0), dxfattribs={"layer": "DIM"}).render()
    msp.add_linear_dim(base=(-0.8, 0), p1=(0, 0), p2=(0, -D), angle=90, dxfattribs={"layer": "DIM"}).render()
    msp.add_text(TITLE[2], height=0.5, dxfattribs={"layer": "TITLE", "insert": up(TITLE[:2])})
    x, y, n = SCALE_BAR
    msp.add_lwpolyline([up(p) for p in [(x, y), (x + n, y), (x + n, y + 0.15), (x, y + 0.15)]], close=True, dxfattribs={"layer": "TITLE"})
    doc.saveas(OUT / "store_24x16.dxf")


def write_svg():
    mm = lambda v: f"{v * 1000:.1f}"
    pts = lambda ps: " ".join(f"{mm(x)},{mm(y)}" for x, y in ps)
    out = ['<svg xmlns="http://www.w3.org/2000/svg" width="28000mm" height="21000mm" viewBox="-2000 -3000 28000 21000">',
           '<g id="ZONE">']
    for z in STORE["zones"]:
        lx, ly = zone_label_at(z)
        out.append(f'<polygon points="{pts(zone_rect(z))}" fill="{ZONE_FILL}" fill-opacity="0.6" stroke="none"/>')
        out.append(f'<text x="{mm(lx)}" y="{mm(ly)}" font-size="350" fill="{INK}">{z["name"]}</text>')
    out.append("</g>")
    for layer in DRAW_ORDER:
        out.append(f'<g id="{layer}">')
        out += [f'<polygon points="{pts(corners(o))}" fill="{FILL[layer]}" stroke="{INK}" stroke-width="10"/>' for o in OBJS if LAYER[o["kind"]] == layer]
        if layer == "DOOR":
            out += [f'<text x="{mm(x - 0.8)}" y="{mm(y)}" font-size="350" fill="{INK}">{t}</text>' for x, y, t in OPENING_TEXT]
        out.append("</g>")
    out.append('<g id="DIM">')
    for (x0, y0), (x1, y1), t, rot in DIMS:
        out.append(f'<line x1="{mm(x0)}" y1="{mm(y0)}" x2="{mm(x1)}" y2="{mm(y1)}" stroke="{INK}" stroke-width="15"/>')
        mx, my = (x0 + x1) / 2, (y0 + y1) / 2
        tf = f' transform="rotate(-90 {mm(mx - 0.15)} {mm(my)})"' if rot else ""
        out.append(f'<text x="{mm(mx - 0.15 if rot else mx)}" y="{mm(my if rot else my - 0.15)}" font-size="350" text-anchor="middle" fill="{INK}"{tf}>{t}</text>')
    out.append('</g><g id="TITLE">')
    x, y, n = SCALE_BAR
    out.append(f'<text x="{mm(TITLE[0])}" y="{mm(TITLE[1])}" font-size="500" fill="{INK}">{TITLE[2]}</text>')
    out.append(f'<rect x="{mm(x)}" y="{mm(y)}" width="{mm(n)}" height="150" fill="{INK}"/>')
    out.append(f'<text x="{mm(x)}" y="{mm(y + 0.6)}" font-size="300" fill="{INK}">0</text>')
    out.append(f'<text x="{mm(x + n)}" y="{mm(y + 0.6)}" font-size="300" fill="{INK}">{n:.0f} m</text>')
    out.append("</g></svg>\n")
    (OUT / "store_24x16.svg").write_text("\n".join(out))


PDF_K = 72 / 25.4 * 10  # 1:100 -> 1 m = 10 mm on paper = 28.35 pt
PDF_ORIGIN = (150.0, 700.0)  # page pt (y up) of plan (0, 0)


def write_pdf():
    c = canvas.Canvas(str(OUT / "store_24x16.pdf"), pagesize=landscape(A3), invariant=1)
    ox, oy = PDF_ORIGIN
    P = lambda p: (ox + p[0] * PDF_K, oy - p[1] * PDF_K)

    def poly(ps, fill, alpha=1.0, stroke=True):
        path = c.beginPath()
        path.moveTo(*P(ps[0]))
        for p in ps[1:]:
            path.lineTo(*P(p))
        path.close()
        c.setFillColor(fill, alpha=alpha)
        c.drawPath(path, fill=1, stroke=1 if stroke else 0)

    c.setStrokeColor(INK)
    c.setLineWidth(0.3)
    c.setFont("Helvetica", 9)
    for z in STORE["zones"]:
        poly(zone_rect(z), ZONE_FILL, 0.6, stroke=False)
    for o in OBJS:
        poly(corners(o), FILL[LAYER[o["kind"]]])
    c.setFillColor(INK)
    for z in STORE["zones"]:
        c.drawString(*P(zone_label_at(z)), z["name"])
    for x, y, t in OPENING_TEXT:
        c.drawString(*P((x - 0.8, y)), t)
    for (x0, y0), (x1, y1), t, rot in DIMS:
        c.line(*P((x0, y0)), *P((x1, y1)))
        mx, my = P(((x0 + x1) / 2, (y0 + y1) / 2))
        c.saveState()
        c.translate(mx, my)
        c.rotate(rot)
        c.drawCentredString(0, 4, t)
        c.restoreState()
    c.setFont("Helvetica", 14)
    c.drawString(*P(TITLE[:2]), TITLE[2])
    x, y, n = SCALE_BAR
    poly([(x, y), (x + n, y), (x + n, y + 0.15), (x, y + 0.15)], INK)
    c.setFillColor(INK)
    c.drawString(*P((x, y + 0.6)), "0")
    c.drawString(*P((x + n, y + 0.6)), f"{n:.0f} m")
    c.showPage()
    c.save()


PNG_PX_PER_M = 50
PNG_ORIGIN = (100, 150)  # px of plan (0, 0)


def write_png():
    ox, oy = PNG_ORIGIN
    img = Image.new("RGB", (int((W + 4) * PNG_PX_PER_M), int((D + 5) * PNG_PX_PER_M)), "white")
    g = ImageDraw.Draw(img)
    P = lambda p: (ox + p[0] * PNG_PX_PER_M, oy + p[1] * PNG_PX_PER_M)
    font = ImageFont.load_default(size=16)
    for z in STORE["zones"]:
        g.polygon([P(p) for p in zone_rect(z)], fill=ZONE_FILL)
        g.text(P(zone_label_at(z)), z["name"], fill=INK, font=font)
    for o in OBJS:
        layer = LAYER[o["kind"]]
        if layer in ("WALL", "WINDOW", "COLUMN"):  # solid, so tracing finds walls and columns
            g.polygon([P(p) for p in corners(o)], fill=FILL[layer])
        else:  # 1 px outlines: fixtures and doors are traced by hand (decision 3), and doors stay gaps
            g.polygon([P(p) for p in corners(o)], outline="#9ca3af")
    for x, y, t in OPENING_TEXT:
        g.text(P((x - 0.8, y)), t, fill=INK, font=font)
    for (x0, y0), (x1, y1), t, rot in DIMS:
        g.line([P((x0, y0)), P((x1, y1))], fill=INK, width=1)
        mx, my = P(((x0 + x1) / 2, (y0 + y1) / 2))
        g.text((mx - 60, my - 20) if rot else (mx - 20, my - 22), t, fill=INK, font=font)
    g.text(P(TITLE[:2]), TITLE[2], fill=INK, font=ImageFont.load_default(size=24))
    x, y, n = SCALE_BAR
    g.rectangle([P((x, y)), P((x + n, y + 0.15))], fill=INK)
    g.text(P((x + n, y + 0.3)), f"{n:.0f} m", fill=INK, font=font)
    img.save(OUT / "store_24x16.png")
    img.save(OUT / "store_24x16_scan.pdf", resolution=150)  # a scanned PDF: one image, no vector paths


def write_bad():
    bad = HERE / "bad"
    bad.mkdir(exist_ok=True)
    good = (OUT / "store_24x16.dxf").read_bytes()
    (bad / "truncated.dxf").write_bytes(good[: len(good) // 3])
    (bad / "garbage.pdf").write_bytes(b"%PDF-1.4\nthis is not a real pdf body\n")
    (bad / "not_png.png").write_bytes(b"hello, I am a text file with a .png name\n")
    (bad / "empty.dxf").write_bytes(b"")
    (bad / "model.glb").write_bytes(b"glTF" + (2).to_bytes(4, "little") + (12).to_bytes(4, "little"))
    (bad / "no_geometry.svg").write_text('<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="100mm" viewBox="0 0 100 100"><text x="10" y="50">nothing here</text></svg>\n')


if __name__ == "__main__":
    write_dxf()
    write_svg()
    write_pdf()
    write_png()
    write_bad()
    (OUT / "expected.json").write_text(json.dumps({
        "widthM": W, "depthM": D, "walls": 8, "pillars": 4, "windows": 2, "fixturesTotal": 36,
        "entrance": {"x": 9, "y": D}, "exit": {"x": 15, "y": D},
        "zones": [z["name"] for z in STORE["zones"]],
        "dxf": {"units": "m", "metresPerUnit": 1.0},
        "svg": {"units": "mm", "metresPerUnit": 0.001},
        "pdf": {"metresPerUnit": 1 / PDF_K, "originPt": PDF_ORIGIN},
        "png": {"metresPerUnit": 1 / PNG_PX_PER_M, "originPx": PNG_ORIGIN},
    }, indent=1) + "\n")
    print("wrote", sorted(p.name for p in OUT.iterdir()))
