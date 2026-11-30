"""
textdocs.py — text extraction for non-image documents (CSV and Word .docx).

Pure standard library: no extra pip packages are needed.
"""

import csv
import io
import re
import zipfile
import xml.etree.ElementTree as ET

CSV_MAX_TEXT_ROWS = 2000      # rows turned into searchable text
CSV_MAX_CELL = 300            # chars per cell kept in the text


# ── CSV ───────────────────────────────────────────────────────────────────────

def _decode(raw: bytes) -> str:
    for enc in ("utf-8-sig", "utf-16", "cp1252", "latin-1"):
        try:
            text = raw.decode(enc)
            if enc == "utf-16" and "\x00" in text:
                continue
            return text
        except (UnicodeDecodeError, UnicodeError):
            continue
    return raw.decode("utf-8", errors="replace")


def _sniff_dialect(sample: str):
    try:
        return csv.Sniffer().sniff(sample, delimiters=",;\t|")
    except csv.Error:
        return csv.excel


def read_csv(path: str, max_rows: int | None = None) -> tuple[list[str], list[list[str]], int]:
    """
    Parse a CSV file. Returns (columns, rows, total_row_count).
    `rows` is capped at max_rows (None = all). Handles BOMs, ; or tab delimiters,
    Excel's cp1252 exports and ragged rows.
    """
    with open(path, "rb") as f:
        text = _decode(f.read())

    dialect = _sniff_dialect(text[:20000])
    reader = csv.reader(io.StringIO(text), dialect)

    columns: list[str] = []
    rows: list[list[str]] = []
    total = 0
    for record in reader:
        if not any(cell.strip() for cell in record):
            continue
        if not columns:
            columns = [c.strip() or f"Column {i + 1}" for i, c in enumerate(record)]
            continue
        total += 1
        if max_rows is None or len(rows) < max_rows:
            rows.append([c.strip() for c in record])

    width = max([len(columns)] + [len(r) for r in rows]) if (columns or rows) else 0
    columns = columns + [f"Column {i + 1}" for i in range(len(columns), width)]
    rows = [r + [""] * (width - len(r)) for r in rows]
    return columns, rows, total


def csv_to_text(path: str) -> tuple[str, int]:
    """
    Flatten a CSV into readable sentences ("Name: Ravi; City: Bengaluru") so the
    embedding model and spaCy NER understand it. Returns (text, row_count).
    """
    columns, rows, total = read_csv(path, max_rows=CSV_MAX_TEXT_ROWS)
    lines = ["Columns: " + ", ".join(columns)] if columns else []
    for r in rows:
        pairs = [f"{c}: {v[:CSV_MAX_CELL]}" for c, v in zip(columns, r) if v]
        if pairs:
            lines.append("; ".join(pairs) + ".")
    return "\n".join(lines), total


# ── Word (.docx) ─────────────────────────────────────────────────────────────

_W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


def _para_text(p) -> str:
    parts = []
    for node in p.iter():
        if node.tag == _W + "t" and node.text:
            parts.append(node.text)
        elif node.tag == _W + "tab":
            parts.append("\t")
        elif node.tag in (_W + "br", _W + "cr"):
            parts.append("\n")
    return "".join(parts)


def _block_text(el) -> list[str]:
    out = []
    for child in el:
        if child.tag == _W + "p":
            t = _para_text(child).strip()
            if t:
                out.append(t)
        elif child.tag == _W + "tbl":
            for tr in child.iter(_W + "tr"):
                cells = []
                for tc in tr.findall(_W + "tc"):
                    cell = " ".join(t for t in (_para_text(p).strip() for p in tc.iter(_W + "p")) if t)
                    cells.append(cell)
                if any(cells):
                    out.append(" | ".join(cells))
        elif child.tag == _W + "sdt":           # content controls wrap paragraphs
            content = child.find(_W + "sdtContent")
            if content is not None:
                out.extend(_block_text(content))
    return out


def docx_to_text(path: str) -> tuple[str, int]:
    """
    Extract text (paragraphs, tables, headers/footers) from a .docx file.
    Returns (text, approx_page_count).
    """
    if not zipfile.is_zipfile(path):
        raise ValueError(
            "This is not a .docx file. Old Word 97-2003 '.doc' files are not supported — "
            "open it in Word and use Save As → .docx."
        )
    with zipfile.ZipFile(path) as z:
        names = z.namelist()
        if "word/document.xml" not in names:
            raise ValueError("Invalid .docx file (word/document.xml missing).")
        body_root = ET.fromstring(z.read("word/document.xml"))
        body = body_root.find(_W + "body")
        blocks = _block_text(body) if body is not None else []

        extras = []
        for name in sorted(n for n in names if re.match(r"word/(header|footer)\d*\.xml$", n)):
            try:
                extras.extend(_block_text(ET.fromstring(z.read(name))))
            except ET.ParseError:
                pass

        pages = 1
        if "docProps/app.xml" in names:
            try:
                m = re.search(rb"<Pages>(\d+)</Pages>", z.read("docProps/app.xml"))
                if m:
                    pages = max(1, int(m.group(1)))
            except Exception:
                pass

    seen = set(blocks)
    extras = [e for e in extras if e not in seen]
    return "\n".join(blocks + extras), pages
