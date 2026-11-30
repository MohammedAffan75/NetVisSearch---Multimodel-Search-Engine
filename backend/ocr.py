import os
import sys
import threading
from pathlib import Path

import fitz  # PyMuPDF

from backend import config

IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".bmp", ".tiff", ".tif", ".webp"}

_reader = None
_reader_lock = threading.Lock()   # guards lazy init AND inference (EasyOCR is not thread-safe)


def get_reader():
    """
    Lazy singleton for the EasyOCR reader.
    """
    global _reader
    if _reader is None:
        import easyocr
        print("[ocr] Loading EasyOCR (first use can take a while)...")
        _reader = easyocr.Reader(
            ['en'],
            gpu=False,
            model_storage_directory=str(config.HF_CACHE_DIR),
            verbose=False,
        )
        print("[ocr] EasyOCR ready.")
    return _reader


def _image_bytes_for_ocr(image_path: str) -> bytes:
    """
    Read the image ourselves and hand EasyOCR raw bytes.

    EasyOCR opens paths with cv2.imread(), which on Windows silently fails for
    non-ASCII paths (e.g. 'F1 🏁🏎️ _bg.jpg') and for some formats (webp/tiff/
    palette PNGs). Normalising through Pillow -> PNG bytes avoids all of that,
    and downscaling huge scans keeps CPU OCR time reasonable.
    """
    from io import BytesIO
    from PIL import Image, ImageOps

    with Image.open(image_path) as im:
        im = ImageOps.exif_transpose(im)
        im = im.convert("RGB")
        max_side = 2560
        if max(im.size) > max_side:
            im.thumbnail((max_side, max_side))
        buf = BytesIO()
        im.save(buf, format="PNG")
        return buf.getvalue()


def ocr_bytes(img_bytes: bytes, label: str = "image") -> str:
    try:
        with _reader_lock:
            reader = get_reader()
            # detail=0 returns only text, paragraph=True groups them
            results = reader.readtext(img_bytes, detail=0, paragraph=True)
        text = " ".join(results).strip()
        print(f"[ocr] {label} → {len(text)} chars")
        return text
    except Exception as e:
        print(f"[ocr] Warning: OCR failed for {label}: {e}")
        return ""


def ocr_image(image_path: str) -> str:
    """
    Perform OCR on a single image file.
    """
    try:
        data = _image_bytes_for_ocr(image_path)
    except Exception as e:
        print(f"[ocr] Warning: could not open image {image_path}: {e}")
        return ""
    return ocr_bytes(data, label=os.path.basename(image_path))


def ocr_pdf(pdf_path: str) -> tuple[str, int]:
    """
    Extract text from a PDF, falling back to OCR for non-searchable pages.
    """
    filename = os.path.basename(pdf_path)
    try:
        doc = fitz.open(pdf_path)
    except Exception as e:
        print(f"[ocr] Warning: could not open PDF {filename}: {e}")
        return "", 0

    try:
        page_texts = []
        page_count = len(doc)
        for n, page in enumerate(doc):
            # Try native text extraction first
            text = page.get_text().strip()

            # Heuristic: if text is too short, the page is probably a scan/image
            if len(text) > 50:
                page_texts.append(text)
            else:
                # Render page in memory and OCR the PNG bytes (no shared temp files)
                pix = page.get_pixmap(dpi=200)
                ocr_text = ocr_bytes(pix.tobytes("png"), label=f"{filename} p{n + 1}")
                page_texts.append(ocr_text or text)

        full_text = "\n\n".join(t for t in page_texts if t)
        print(f"[ocr] pdf: {filename} → {page_count} pages, {len(full_text)} chars")
        return full_text, page_count
    except Exception as e:
        print(f"[ocr] Warning: PDF extraction failed for {pdf_path}: {e}")
        return "", 0
    finally:
        doc.close()


def extract_text(filepath: str) -> tuple[str, int]:
    """
    Unified entry point for text extraction from documents or images.
    """
    path = Path(filepath)
    if not path.exists():
        raise FileNotFoundError(f"File not found: {filepath}")

    ext = path.suffix.lower()

    if ext == ".pdf":
        return ocr_pdf(filepath)
    elif ext == ".csv":
        from backend.textdocs import csv_to_text
        text, rows = csv_to_text(filepath)
        print(f"[text] csv: {path.name} → {rows} rows, {len(text)} chars")
        return text, 1
    elif ext == ".docx":
        from backend.textdocs import docx_to_text
        text, pages = docx_to_text(filepath)
        print(f"[text] docx: {path.name} → {pages} pages, {len(text)} chars")
        return text, pages
    elif ext in IMAGE_EXTENSIONS:
        # Images always have page count = 1
        return ocr_image(filepath), 1
    else:
        raise ValueError(f"Unsupported file extension: {ext}")


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("Usage: python -m backend.ocr <path_to_file>")
        sys.exit(1)

    target_file = sys.argv[1]
    try:
        extracted_text, pages = extract_text(target_file)
        print(f"\n--- Extraction Result ({pages} pages) ---")
        print(extracted_text[:400] + ("..." if len(extracted_text) > 400 else ""))
    except Exception as e:
        print(f"Error: {e}")
