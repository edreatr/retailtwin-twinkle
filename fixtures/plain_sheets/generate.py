"""Dev-only: write the round 11c plain store sheets (not the fillable client form) used by the tests.

Run from the repo root:  uv run --project backend python fixtures/plain_sheets/generate.py
All values are synthetic (no client data). Each sheet is a two-column "label  value" page like a designer would type
in Word or Pages and export, plus a Word copy and a letter that must NOT be read (sentences are not guessed at).
"""
import io
import zipfile
from pathlib import Path

from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas

HERE = Path(__file__).parent

SHEETS = {
    # Like a designer's first sheet: where the store is, nothing else.
    "T1_location_only.pdf": [("Location", "Somerset Road"), ("Mall Name", "Example Mall")],
    "T2_festive.pdf": [("Location", "Somerset Road"), ("Mall Name", "Example Mall"), ("Period", "Festive"),
                       ("Average Number of people entering per day", "2000"), ("Quick Trip Customers", "20%")],
    "T3_sale.pdf": [("Location", "Somerset Road"), ("Mall Name", "Example Mall"), ("Period", "Sale Promotion"),
                    ("Shoppers per day", "20000"), ("Quick Trip Customers", "20%")],
    "T4_full_sheet.pdf": [("Store name:", "Example Beauty"), ("Nearest MRT station:", "Bugis"),
                          ("Store setting:", "Inside a shopping mall"), ("Store type:", "Beauty"),
                          ("Opening hours:", "10am - 10pm"), ("Occasion:", "Normal day"), ("Day:", "Weekend"),
                          ("Visitors on a typical weekday:", "1,500 a day"), ("Visitors on a typical weekend day:", "2,400 a day"),
                          ("Store capacity:", "150"), ("Quick trip:", "25%"), ("Considered purchase:", "35%"),
                          ("Exploratory:", "30%"), ("Social leisure:", "10%"), ("Shoppers in groups:", "40%"),
                          ("Average group size:", "2.5")],
}

LETTER = [
    "Hi team,",
    "Here is what we know about the new store. We are inside the mall near Somerset and open from 10am to 10pm.",
    "Footfall last quarter averaged about 2,100 a day on weekdays, and weekends are busier at maybe 3,200 people.",
    "Capacity is 300 according to our ops manual, although the fire certificate says 350.",
    "Thanks,",
    "Store planning",
]


def sheet_pdf(rows: list[tuple[str, str]]) -> bytes:
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=A4)
    c.setFont("Helvetica-Bold", 14)
    c.drawString(60, 790, "Store details")
    c.setFont("Helvetica", 11)
    y = 750
    for label, value in rows:
        c.drawString(60, y, label)
        c.drawString(330, y, value)
        y -= 24
    c.save()
    return buf.getvalue()


def letter_pdf(lines: list[str]) -> bytes:
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=A4)
    c.setFont("Helvetica", 10)
    y = 790
    for line in lines:
        c.drawString(50, y, line)
        y -= 18
    c.save()
    return buf.getvalue()


def sheet_docx(rows: list[tuple[str, str]]) -> bytes:
    """A minimal Word file: a two-column table, as a sheet typed in Word would be."""
    w = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
    cell = lambda t: f"<w:tc><w:p><w:r><w:t>{t}</w:t></w:r></w:p></w:tc>"  # noqa: E731
    table = "".join(f"<w:tr>{cell(a)}{cell(b)}</w:tr>" for a, b in rows)
    doc = f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document {w}><w:body><w:p><w:r><w:t>Store details</w:t></w:r></w:p><w:tbl>{table}</w:tbl></w:body></w:document>'
    types = ('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
             '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
             '<Default Extension="xml" ContentType="application/xml"/>'
             '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
    rels = ('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", types)
        z.writestr("_rels/.rels", rels)
        z.writestr("word/document.xml", doc)
    return buf.getvalue()


if __name__ == "__main__":
    for name, rows in SHEETS.items():
        (HERE / name).write_bytes(sheet_pdf(rows))
    (HERE / "T5_sale_sheet.docx").write_bytes(sheet_docx(SHEETS["T3_sale.pdf"]))
    (HERE / "T6_letter_not_read.pdf").write_bytes(letter_pdf(LETTER))
    # What the reader makes of each file, for the frontend tests (backend/tests/test_plain_sheet.py keeps them in step).
    import json
    import sys
    sys.path.insert(0, str(HERE.parents[1] / "backend"))
    from app.clientform.reader import read_form
    for f in sorted(HERE.glob("T*.*")):
        if f.suffix in (".pdf", ".docx"):
            (HERE / f"{f.stem}.read.json").write_text(json.dumps(read_form(f.read_bytes()), indent=1, ensure_ascii=False) + "\n")
    print("wrote", sorted(p.name for p in HERE.iterdir() if p.suffix in (".pdf", ".docx")))
