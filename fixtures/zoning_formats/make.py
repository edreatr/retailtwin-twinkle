"""One supermarket zone plan (mid-tone fills, "Zone N · name" badges) written as SVG, vector PDF, PNG, JPG,
scanned PDF and DXF, to check the zone reader on every format the app accepts."""
import io
import sys
from pathlib import Path

OUT = Path(sys.argv[1])
OUT.mkdir(parents=True, exist_ok=True)
PPM = 40  # px per metre in the raster/SVG drawings
M = 2.0   # margin, metres
W, H = 40.0, 25.0

# name, rect (x0, y0, x1, y1) in metres (y down), fill, border
ZONES = [
    ("Zone 1 · Entrance & checkout", (0, 19, 30, 25), (181, 203, 226), (48, 112, 176)),
    ("Zone 2 · Fresh produce", (0, 5, 10, 19), (182, 212, 196), (46, 128, 80)),
    ("Zone 3 · Grocery aisles", (10, 5, 30, 19), (232, 208, 176), (184, 120, 32)),
    ("Zone 4 · Chilled, frozen & deli", (30, 5, 40, 25), (212, 198, 240), (128, 80, 208)),
    ("Zone 5 · Bakery", (0, 3, 10, 5), (232, 196, 178), (192, 88, 32)),
    ("Zone 6 · Back of house", (10, 0, 32, 5), (192, 194, 200), (64, 70, 80)),
]
FIXTURES = [(12 + 3 * i, 7, 12.8 + 3 * i, 16) for i in range(6)] + [(2, 8, 4.5, 10.5), (6, 8, 8.5, 10.5),
            (2, 13, 4.5, 15.5), (6, 13, 8.5, 15.5), (32, 10, 37, 12), (32, 16, 37, 18)] + \
           [(15 + 3 * i, 21, 16 + 3 * i, 24) for i in range(4)]
OUTLINE = [(0, 3), (10, 3), (10, 0), (32, 0), (32, 5), (40, 5), (40, 25), (0, 25)]
DARK = (40, 44, 52)


def px(x, y):
    return (M + x) * PPM, (M + y) * PPM


def darker(c, f=0.88):
    return tuple(round(v * f) for v in c)


def hexc(c):
    return "#%02x%02x%02x" % c


def zone_of(f):
    cx, cy = (f[0] + f[2]) / 2, (f[1] + f[3]) / 2
    return next(z for z in ZONES if z[1][0] <= cx <= z[1][2] and z[1][1] <= cy <= z[1][3])


# ---------- SVG ----------
def svg() -> str:
    w, h = (W + 2 * M) * PPM, (H + 2 * M + 1.5) * PPM
    s = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">',
         f'<rect width="{w}" height="{h}" fill="#ffffff"/>']
    for name, (x0, y0, x1, y1), fill, border in ZONES:
        X0, Y0 = px(x0, y0); X1, Y1 = px(x1, y1)
        s.append(f'<rect x="{X0}" y="{Y0}" width="{X1 - X0}" height="{Y1 - Y0}" fill="{hexc(fill)}" stroke="{hexc(border)}" stroke-width="4"/>')
    for f in FIXTURES:
        X0, Y0 = px(f[0], f[1]); X1, Y1 = px(f[2], f[3])
        s.append(f'<rect x="{X0}" y="{Y0}" width="{X1 - X0}" height="{Y1 - Y0}" fill="{hexc(darker(zone_of(f)[2]))}" stroke="#333333" stroke-width="2"/>')
    pts = " ".join(f"{px(x, y)[0]},{px(x, y)[1]}" for x, y in OUTLINE)
    s.append(f'<polygon points="{pts}" fill="none" stroke="{hexc(DARK)}" stroke-width="8"/>')
    for name, (x0, y0, x1, y1), fill, border in ZONES:
        cx, cy = px((x0 + x1) / 2, (y0 + y1) / 2)
        bw = len(name) * 9.5
        s.append(f'<rect x="{cx - bw / 2}" y="{cy - 13}" width="{bw}" height="24" rx="4" fill="{hexc(border)}"/>')
        s.append(f'<text x="{cx}" y="{cy + 5}" font-family="Arial" font-size="16" font-weight="bold" fill="#ffffff" text-anchor="middle">{name.replace("&", "&amp;")}</text>')
    s.append(f'<text x="{M * PPM}" y="{M * PPM / 2}" font-family="Arial" font-size="18" font-weight="bold">Sample plan · 40 m × 25 m</text>')
    sx0, sy = px(W - 5, -1.2)
    s.append(f'<line x1="{sx0}" y1="{sy}" x2="{sx0 + 5 * PPM}" y2="{sy}" stroke="#222" stroke-width="3"/>')
    s.append(f'<text x="{sx0 + 2.5 * PPM}" y="{sy + 22}" font-family="Arial" font-size="14" text-anchor="middle">5 m</text>')
    s.append("</svg>")
    return "\n".join(s)


# ---------- raster (PIL) ----------
def raster():
    from PIL import Image, ImageDraw, ImageFont
    w, h = int((W + 2 * M) * PPM), int((H + 2 * M + 1.5) * PPM)
    im = Image.new("RGB", (w, h), "white")
    d = ImageDraw.Draw(im)
    bold = ImageFont.truetype("C:/Windows/Fonts/arialbd.ttf", 16)
    reg = ImageFont.truetype("C:/Windows/Fonts/arial.ttf", 14)
    for name, (x0, y0, x1, y1), fill, border in ZONES:
        d.rectangle([*px(x0, y0), *px(x1, y1)], fill=fill, outline=border, width=4)
    for f in FIXTURES:
        d.rectangle([*px(f[0], f[1]), *px(f[2], f[3])], fill=darker(zone_of(f)[2]), outline=(51, 51, 51), width=2)
    d.line([px(x, y) for x, y in OUTLINE + OUTLINE[:1]], fill=DARK, width=8)
    for name, (x0, y0, x1, y1), fill, border in ZONES:
        cx, cy = px((x0 + x1) / 2, (y0 + y1) / 2)
        tw = d.textlength(name, font=bold)
        d.rounded_rectangle([cx - tw / 2 - 6, cy - 13, cx + tw / 2 + 6, cy + 13], 4, fill=border)
        d.text((cx, cy), name, font=bold, fill="white", anchor="mm")
    d.text((M * PPM, M * PPM / 2), "Sample plan · 40 m × 25 m", font=bold, fill="black", anchor="lm")
    sx0, sy = px(W - 5, -1.2)
    d.line([(sx0, sy), (sx0 + 5 * PPM, sy)], fill=(34, 34, 34), width=3)
    d.text((sx0 + 2.5 * PPM, sy + 16), "5 m", font=reg, fill="black", anchor="mm")
    return im


# ---------- vector PDF (reportlab) ----------
def pdf_vector(path):
    from reportlab.lib.colors import Color
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    from reportlab.pdfgen import canvas
    pdfmetrics.registerFont(TTFont("ArialB", "C:/Windows/Fonts/arialbd.ttf"))
    pdfmetrics.registerFont(TTFont("Arial", "C:/Windows/Fonts/arial.ttf"))
    k = 18  # pt per metre (1:~157 on paper; the scale bar says it)
    pw, ph = (W + 2 * M) * k, (H + 2 * M + 1.5) * k
    c = canvas.Canvas(str(path), pagesize=(pw, ph))
    P = lambda x, y: ((M + x) * k, ph - (M + y) * k)
    col = lambda t: Color(*(v / 255 for v in t))
    for name, (x0, y0, x1, y1), fill, border in ZONES:
        c.setFillColor(col(fill)); c.setStrokeColor(col(border)); c.setLineWidth(1.8)
        X0, Y1p = P(x0, y1)
        c.rect(X0, Y1p, (x1 - x0) * k, (y1 - y0) * k, fill=1, stroke=1)
    for f in FIXTURES:
        c.setFillColor(col(darker(zone_of(f)[2]))); c.setStrokeColor(col((51, 51, 51))); c.setLineWidth(0.8)
        X0, Y1p = P(f[0], f[3])
        c.rect(X0, Y1p, (f[2] - f[0]) * k, (f[3] - f[1]) * k, fill=1, stroke=1)
    c.setStrokeColor(col(DARK)); c.setLineWidth(3.5)
    p = c.beginPath(); p.moveTo(*P(*OUTLINE[0]))
    for pt in OUTLINE[1:]:
        p.lineTo(*P(*pt))
    p.close(); c.drawPath(p, fill=0, stroke=1)
    for name, (x0, y0, x1, y1), fill, border in ZONES:
        cx, cy = P((x0 + x1) / 2, (y0 + y1) / 2)
        tw = pdfmetrics.stringWidth(name, "ArialB", 7.5)
        c.setFillColor(col(border)); c.roundRect(cx - tw / 2 - 3, cy - 5, tw + 6, 11, 2, fill=1, stroke=0)
        c.setFillColor(col((255, 255, 255))); c.setFont("ArialB", 7.5); c.drawCentredString(cx, cy - 2.3, name)
    c.setFillColor(col((0, 0, 0))); c.setFont("ArialB", 9); c.drawString(M * k, ph - M * k / 2, "Sample plan · 40 m × 25 m")
    sx0, sy = P(W - 5, -1.2)
    c.setLineWidth(1.2); c.line(sx0, sy, sx0 + 5 * k, sy)
    c.setFont("Arial", 7); c.drawCentredString(sx0 + 2.5 * k, sy - 9, "5 m")
    c.save()


def pdf_scan(path, png_path):
    from reportlab.pdfgen import canvas
    from PIL import Image
    im = Image.open(png_path)
    w, h = im.size[0] * 72 / 150, im.size[1] * 72 / 150
    c = canvas.Canvas(str(path), pagesize=(w, h))
    c.drawImage(str(png_path), 0, 0, w, h)
    c.save()


# ---------- DXF (ezdxf) ----------
def dxf(path):
    import ezdxf
    doc = ezdxf.new("R2010", setup=True)
    doc.units = ezdxf.units.M
    msp = doc.modelspace()
    Y = lambda y: H - y  # DXF y up
    for i, (name, (x0, y0, x1, y1), fill, border) in enumerate(ZONES, 1):
        hatch = msp.add_hatch(dxfattribs={"layer": "A-AREA-FILL"})
        hatch.rgb = fill
        hatch.paths.add_polyline_path([(x0, Y(y0)), (x1, Y(y0)), (x1, Y(y1)), (x0, Y(y1))], is_closed=True)
        pl = msp.add_lwpolyline([(x0, Y(y0)), (x1, Y(y0)), (x1, Y(y1)), (x0, Y(y1))], close=True, dxfattribs={"layer": "A-AREA"})
        pl.rgb = border
        msp.add_text(name, height=0.45, dxfattribs={"layer": "A-AREA-IDEN"}).set_placement(((x0 + x1) / 2, Y((y0 + y1) / 2)), align=ezdxf.enums.TextEntityAlignment.MIDDLE_CENTER)
    for f in FIXTURES:
        msp.add_lwpolyline([(f[0], Y(f[1])), (f[2], Y(f[1])), (f[2], Y(f[3])), (f[0], Y(f[3]))], close=True, dxfattribs={"layer": "A-FURN"})
    msp.add_lwpolyline([(x, Y(y)) for x, y in OUTLINE], close=True, dxfattribs={"layer": "A-WALL", "const_width": 0.2})
    doc.saveas(path)


(OUT / "plan.svg").write_text(svg(), encoding="utf-8")
im = raster()
im.save(OUT / "plan.png")
im.save(OUT / "plan.jpg", quality=85)
pdf_vector(OUT / "plan_vector.pdf")
pdf_scan(OUT / "plan_scan.pdf", OUT / "plan.png")
dxf(OUT / "plan.dxf")
print("written", sorted(p.name for p in OUT.iterdir()))
