"""Read store and scenario details from a plain document (a PDF or Word file that is not the fillable client form).

A designer or client often sends a short sheet such as::

    Location        Orchard Road
    Mall Name       313 Somerset
    Period          Festive
    Shoppers per day 20000
    Quick Trip Customers 20%

Each short line is read as "label value" (a colon between them is optional); sentences, as in a letter, are not read. Labels are matched by fixed patterns, in the
form's own terms (no AI, no OCR), and each value is mapped to the form field it stands for, so the app applies it
exactly as it applies the form, with the same chips. Lines it does not understand are listed, never guessed at.

`read_text_lines` returns None when fewer than `MIN_FIELDS` details are found: such a file is not treated as a store
sheet (a zoning plan's labels, a letter), so the caller keeps its "not the form" answer."""
import io
import re
import zipfile
from xml.etree import ElementTree as ET

import pdfplumber

TEXT_ID = "plain-document"
MIN_FIELDS = 2
# A line longer than this is a sentence, not a "label value" line, and is not read.
MAX_WORDS = 12

_N = r"(\d[\d,]*(?:\.\d+)?)"

# Label patterns, tried in order at the start of a line. Each maps to a handler key.
_LABELS: list[tuple[str, re.Pattern]] = [(k, re.compile(p, re.I)) for k, p in [
    ("name", r"^(store|shop|outlet|brand|project)(\s*or\s*(store|project))?\s*name\b"),
    ("mall", r"^(mall|shopping\s*(mall|cent(re|er))|building)(\s*name)?\b"),
    ("address", r"^(store\s*)?address\b"),
    ("mrt", r"^((nearest|closest)\s*)?(mrt|train)(\s*station)?\b|^(nearest|closest)\s*station\b|^location\b|^area\b|^district\b|^station\b"),
    ("setting", r"^(store\s*)?(setting|site(\s*type)?|venue(\s*type)?|where\s*the\s*store\s*is|located\s*in|type\s*of\s*(mall|location|site))\b"),
    ("storetype", r"^((store|shop|retail|business)\s*(type|category)|type\s*of\s*(store|shop|retail)|what\s*the\s*store\s*sells)\b"),
    ("hours", r"^(opening\s*hours|operating\s*hours|business\s*hours|store\s*hours|hours|open(ing)?\s*times?)\b"),
    ("capacity", r"^((store\s*)?capacity|max(imum)?\s*(shoppers|people|visitors|customers)(\s*(inside|in\s*store|at\s*once))?)\b"),
    ("occasion", r"^(period|occasion|event|scenario|season|promotion\s*period|campaign)\b"),
    ("day", r"^(day(\s*type)?|day\s*of\s*(the\s*)?week|weekday\s*or\s*weekend)\b"),
    ("window", r"^(time(\s*window)?|time\s*of\s*day|hours\s*simulated|from)\b"),
    ("notes", r"^(notes?|comments?|remarks?)\b"),
    ("sources", r"^(sources?|data\s*sources?)\b"),
]]

_MISSIONS = [
    ("quick", re.compile(r"\b(quick(\s*trip)?|errand|top[-\s]?up|in\s*and\s*out)\b", re.I)),
    ("considered", re.compile(r"\b(considered(\s*purchase)?|planned(\s*purchase)?|compar(e|ing|ison))\b", re.I)),
    ("exploratory", re.compile(r"\b(exploratory|explor(e|ing|er)s?|brows(e|ing|ers?))\b", re.I)),
    ("social", re.compile(r"\b(social(\s*leisure)?|leisure|with\s*friends)\b", re.I)),
]
_PEOPLE = re.compile(r"\b(visitors?|shoppers?|people|customers?|footfall|traffic|guests?|entries|entering|walk[-\s]?ins?)\b", re.I)
_PER_DAY = re.compile(r"(per|a|each|every|/)\s*day\b|\bdaily\b", re.I)
_PER_HOUR = re.compile(r"(per|an|each|every|/)\s*(hour|hr)\b|\bhourly\b", re.I)
_GROUPS = re.compile(r"\b(in\s*(a\s*)?groups?|group\s*(share|%|percentage)|come\s*with\s*(someone|others|friends))\b", re.I)
_GROUP_SIZE = re.compile(r"\b(average\s*)?group\s*size\b|\bpeople\s*per\s*group\b", re.I)

SITE_WORDS = [("mall", r"mall|shopping\s*cent(re|er)|plaza"), ("mrt", r"\bmrt\b|linkway|train\s*station"),
              ("street", r"street|shophouse|high\s*street"), ("neighbourhood", r"\bhdb\b|neighbo(u)?rhood|heartland"),
              ("office", r"office|podium|cbd"), ("attraction", r"tourist|attraction|airport|resort")]
STORE_WORDS = [("beauty", r"beauty|cosmetic|skincare|make\s*-?up|fragrance"), ("fashion", r"fashion|apparel|clothing"),
               ("electronics", r"electronic|gadget|tech"), ("grocery", r"grocery|supermarket|food\s*store"),
               ("lifestyle", r"lifestyle|home|gift")]
OCCASION_WORDS = [("festive", r"festive|christmas|x'?mas|chinese\s*new\s*year|\bcny\b|hari\s*raya|deepavali|diwali|holiday|lunar|season"),
                  ("promo", r"sale|promo(tion)?|discount|clearance|\d+\.\d+|black\s*friday|cyber|deal"),
                  ("collab", r"launch|pop[-\s]?up|collab(oration)?|\bkol\b|influencer|opening\s*event"),
                  ("normal", r"normal|typical|regular|usual|ordinary|everyday|average\s*day")]


def _first(words: list[tuple[str, str]], text: str) -> str | None:
    return next((k for k, p in words if re.search(p, text, re.I)), None)


def _number(text: str) -> float | None:
    m = re.search(_N, text)
    return float(m.group(1).replace(",", "")) if m else None


def _hour(text: str) -> int | None:
    """'10', '10:00', '10am', '10 pm', '22:00' → hour of day."""
    m = re.fullmatch(r"\s*(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?\s*", text, re.I)
    if not m:
        return None
    h = int(m.group(1))
    ap = (m.group(3) or "").lower().replace(".", "")
    if ap == "pm" and h < 12:
        h += 12
    if ap == "am" and h == 12:
        h = 0
    return h if 0 <= h <= 24 else None


def _range(text: str) -> tuple[int, int] | None:
    parts = re.split(r"\s*(?:-|–|—|to|until|till)\s*", text.strip(), maxsplit=1, flags=re.I)
    if len(parts) != 2:
        return None
    # The closing time may be followed by words ("22:00 daily").
    m = re.match(r"\s*(\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.)?)", parts[1], re.I)
    a, b = _hour(parts[0]), (_hour(m.group(1)) if m else None)
    return (a, b) if a is not None and b is not None else None


def _lines_pdf(data: bytes) -> list[tuple[int, str]]:
    out = []
    with pdfplumber.open(io.BytesIO(data)) as pdf:
        for i, page in enumerate(pdf.pages, 1):
            out += [(i, ln) for ln in (page.extract_text() or "").splitlines()]
    return out


def _lines_docx(data: bytes) -> list[tuple[int, str]]:
    w = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
    root = ET.fromstring(zipfile.ZipFile(io.BytesIO(data)).read("word/document.xml"))
    out = []
    # Table rows read as one line ("Location | Orchard Road"); other paragraphs as they are.
    for row in root.iter(f"{w}tr"):
        cells = ["".join(t.text or "" for t in c.iter(f"{w}t")).strip() for c in row.iter(f"{w}tc")]
        out.append((1, " ".join(c for c in cells if c)))
    in_table = {id(p) for tbl in root.iter(f"{w}tbl") for p in tbl.iter(f"{w}p")}
    for p in root.iter(f"{w}p"):
        if id(p) not in in_table:
            out.append((1, "".join(t.text or "" for t in p.iter(f"{w}t"))))
    return out


def read_text_lines(lines: list[tuple[int, str]]) -> dict | None:
    """The details on a plain sheet as `{formId, values, reading, warnings, error}` (the form reader's shape), or None
    when fewer than MIN_FIELDS details are found."""
    values: dict[str, dict] = {}
    warnings: list[str] = []
    skipped: list[str] = []

    def put(field: str, raw: str, value, page: int, label: str):
        if field in values:
            warnings.append(f"'{label}' is given twice: the first one ({values[field]['raw']}) is used")
            return
        values[field] = {"raw": raw, "value": value, "page": page, "label": label}

    # Several values on one line ("Quick trip 20 · Considered 40", "35% in groups, average group size 2.3") are read
    # one by one.
    parts = [(page, seg) for page, line in lines for seg in re.split(r"\s+[·•|;]\s+|,\s+(?=[A-Za-z])", line)]
    for page, line in parts:
        line = re.sub(r"\s+", " ", line).strip()
        if not line:
            continue
        # A numbered heading ("4. Footfall") is a heading, not a value.
        if re.match(r"^\d+[.)]\s", line):
            skipped.append(line)
            continue
        # Only short "label value" lines are read: a sentence in a letter is not guessed at.
        words = len(line.split())
        numbers = len(re.findall(r"\d[\d,]*(?:[.:]\d+)?", line))  # 10:00 is one number
        if words > MAX_WORDS or numbers > 2 or (numbers == 2 and not re.search(r"\d\s*(?:[:.]\d\d)?\s*(?:am|pm)?\s*(?:-|–|—|to|until|till)\s*\d", line, re.I)):
            skipped.append(line)
            continue
        hit = next(((k, m) for k, p in _LABELS if (m := p.match(line))), None)
        label = line[: hit[1].end()].strip() if hit else ""
        rest = line[hit[1].end():].strip(" \t:–-=|") if hit else ""
        key = hit[0] if hit else None

        # Shoppers a day / an hour and the four kinds of shopper can be worded many ways; they are read by keyword.
        mission = next((m for m, p in _MISSIONS if p.search(line)), None)
        # A keyword line's number is its value: at the end ("Shoppers per day 2000", "Quick trip 20%") or at the start
        # ("2000 shoppers a day"); a number in the middle belongs to the wording.
        pct = re.search(_N + r"\s*%", line)
        end = re.search(_N + r"\s*%?(?:\s*(?:visitors|shoppers|people|customers|guests))?(?:\s*(?:a|an|per|each|/)\s*(?:day|hour))?\s*\.?$", line, re.I)
        start = re.match(r"^~?\s*" + _N + r"\s*%?\s+\D", line)
        found = pct or end or start
        num = float(found.group(1).replace(",", "")) if found else None
        if key is None and mission and num is not None and ("%" in line or words <= 4 or re.search(r"\b(customers?|shoppers?|trips?|visitors?|people)\b", line, re.I)):
            lbl = re.split(r"\s*[:=]?\s*\d", line, maxsplit=1)[0].strip() or mission
            put(f"mix.{mission}_pct", f"{num:g}%", num, page, lbl)
            continue
        if key is None and _GROUP_SIZE.search(line) and num is not None:
            put("groups.avg_size", f"{num:g}", num, page, re.split(r"\s*[:=]?\s*\d", line, maxsplit=1)[0].strip())
            continue
        if key is None and _GROUPS.search(line) and num is not None:
            put("groups.pct", f"{num:g}%", num, page, re.split(r"\s*[:=]?\s*\d", line, maxsplit=1)[0].strip())
            continue
        if key in (None, "capacity") and _PEOPLE.search(line) and num is not None and key != "capacity":
            lbl = re.split(r"\s*[:=]?\s*\d", line, maxsplit=1)[0].strip() or line
            if _PER_HOUR.search(line):
                put("scenario.1.visitors_per_hour", f"{num:g}", num, page, lbl)
                continue
            if _PER_DAY.search(line) or re.search(r"\bfootfall\b", line, re.I):
                low = line.lower()
                if "weekend" in low or "saturday" in low or "sunday" in low:
                    put("footfall.weekend_per_day", f"{num:,.0f}", num, page, lbl)
                elif "weekday" in low or "monday" in low:
                    put("footfall.weekday_per_day", f"{num:,.0f}", num, page, lbl)
                else:  # a typical day, whichever day the scenario is
                    put("footfall.weekday_per_day", f"{num:,.0f}", num, page, lbl)
                    put("footfall.weekend_per_day", f"{num:,.0f}", num, page, lbl)
                continue

        # A blank or placeholder value ("—", "N/A", "(mall, level)") is no value.
        if key is None or not rest or re.fullmatch(r"[-–—_.?]*|n/?a|tbc|tbd|nil|none", rest, re.I) or (rest.startswith("(") and not re.search(r"\d", rest)):
            skipped.append(line)
            continue
        if key == "name":
            put("store.name", rest, rest, page, label)
        elif key == "mall":
            put("store.address", rest, rest, page, label)
            put("store.setting", "Inside a shopping mall", "mall", page, label)
        elif key == "address":
            put("store.address", rest, rest, page, label)
        elif key == "mrt":
            put("store.mrt", rest, rest, page, label)
            site = _first(SITE_WORDS, rest)
            if site and site != "mrt":
                put("store.setting", rest, site, page, label)
        elif key == "setting":
            site = _first(SITE_WORDS, rest)
            if site:
                put("store.setting", rest, site, page, label)
            else:
                skipped.append(line)
        elif key == "storetype":
            t = _first(STORE_WORDS, rest)
            put("store.type", rest, t or "custom", page, label)
            if not t:
                put("store.type_other", rest, rest, page, label)
        elif key == "hours":
            r = _range(rest)
            if r and r[1] > r[0]:
                put("store.opens", f"{r[0]}:00", r[0], page, label)
                put("store.closes", f"{r[1]}:00", r[1], page, label)
            else:
                warnings.append(f"{label}: '{rest}' is not an opening time like 10:00–22:00: not applied")
        elif key == "capacity":
            num = _number(rest)
            if num is not None:
                put("footfall.capacity", f"{num:g}", num, page, label)
            else:
                skipped.append(line)
        elif key == "occasion":
            occ = _first(OCCASION_WORDS, rest)
            if not occ:  # an occasion the app has no preset for is listed, not guessed
                skipped.append(line)
                continue
            put("scenario.1.occasion", rest, occ, page, label)
            low = rest.lower()
            if "weekend" in low or "weekday" in low:
                put("scenario.1.day", rest, "weekend" if "weekend" in low else "weekday", page, label)
        elif key == "day":
            low = rest.lower()
            d = "weekend" if re.search(r"weekend|saturday|sunday|sat|sun", low) else "weekday" if re.search(r"weekday|mon|tue|wed|thu|fri", low) else None
            if d:
                put("scenario.1.day", rest, d, page, label)
            else:
                skipped.append(line)
        elif key == "window":
            r = _range(rest)
            if r and r[1] > r[0]:
                put("scenario.1.from", f"{r[0]}:00", r[0], page, label)
                put("scenario.1.to", f"{r[1]}:00", r[1], page, label)
            else:
                skipped.append(line)
        elif key == "notes":
            put("scenario.1.notes", rest, rest, page, label)
        elif key == "sources":
            put("sources", rest, rest, page, label)

    if len(values) < MIN_FIELDS:
        return None
    # A short line with no number ("Store details") is a title, not a value someone expected to be read.
    skipped = [s for s in skipped if len(s.split()) > 2 or re.search(r"\d", s)]
    if skipped:
        shown = "; ".join(f"'{s[:60]}'" for s in skipped[:6])
        warnings.append(f"{len(skipped)} line(s) not understood, so not applied: {shown}{' …' if len(skipped) > 6 else ''}")
    return {"formId": TEXT_ID, "values": values, "reading": None, "warnings": warnings, "error": None}


def document_lines(data: bytes) -> list[tuple[int, str]]:
    """Every line of a plain PDF or Word file with its page; empty when the file can't be read."""
    try:
        return _lines_docx(data) if data[:2] == b"PK" else _lines_pdf(data) if data[:5] == b"%PDF-" else []
    except Exception:  # a damaged file
        return []


def read_text(data: bytes) -> dict | None:
    """A plain PDF or Word file → the details it gives, or None (not a store sheet, or unreadable)."""
    return read_text_lines(document_lines(data))
