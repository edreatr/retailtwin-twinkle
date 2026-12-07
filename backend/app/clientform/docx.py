"""The blank Word copy of the client form, built from the contract with the standard library: one content control per
field, its tag the PDF field name, a dropdown for each choice field. The reader accepts a filled copy only while its
controls are exactly the contract's fields."""
import io
import zipfile
from functools import cache
from xml.sax.saxutils import escape, quoteattr

from .reader import FORM_ID, contract

SECTIONS = {"store": "1. The store", "entrance": "2. Entrances", "zone": "3. Zones", "footfall": "4. Footfall",
            "mix": "5. Why people come (visit mix)", "groups": "6. Groups", "scenario": "7. Scenarios",
            "sources": "8. Where the numbers come from"}

CONTENT_TYPES = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>"""
RELS = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>"""


def _para(text: str, bold=False, size=None) -> str:
    props = ("<w:b/>" if bold else "") + (f'<w:sz w:val="{size}"/>' if size else "")
    return f'<w:p><w:r>{f"<w:rPr>{props}</w:rPr>" if props else ""}<w:t xml:space="preserve">{escape(text)}</w:t></w:r></w:p>'


def _control(f: dict) -> str:
    name, label = f["name"], f["label"]
    pr = f"<w:alias w:val={quoteattr(label)}/><w:tag w:val={quoteattr(name)}/>"
    if name == "form_id":
        pr += '<w:lock w:val="sdtContentLocked"/>'
        text = FORM_ID
    else:
        pr += "<w:showingPlcHdr/>"
        text = "Choose" if f["kind"] == "choice" else "Type here"
        if f["kind"] == "choice":
            items = "".join(f"<w:listItem w:displayText={quoteattr(o)} w:value={quoteattr(o)}/>" for o in f["options"])
            pr += f"<w:dropDownList>{items}</w:dropDownList>"
    return (f'<w:p><w:r><w:t xml:space="preserve">{escape(label)}: </w:t></w:r>'
            f'<w:sdt><w:sdtPr>{pr}</w:sdtPr><w:sdtContent><w:r><w:t xml:space="preserve">{escape(text)}</w:t></w:r></w:sdtContent></w:sdt></w:p>')


@cache
def blank_docx() -> bytes:
    body = [_para("Retail Twin · Client form", bold=True, size=32),
            _para("Fill in what you know and leave the rest blank. Keep the form's fields as they are: "
                  "a copy with fields removed, renamed or copied can't be read.")]
    section = None
    for f in contract().values():
        head = SECTIONS.get(f["name"].split(".")[0])
        if head and head != section:
            section = head
            body.append(_para(head, bold=True, size=26))
        body.append(_control(f))
    doc = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
           '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
           + "".join(body) + "</w:body></w:document>")
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", CONTENT_TYPES)
        z.writestr("_rels/.rels", RELS)
        z.writestr("word/document.xml", doc)
    return out.getvalue()
