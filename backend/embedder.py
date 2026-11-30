import io
import os
import threading

import numpy as np
from PIL import Image, ImageOps

from backend import config

# Lazy model loading singletons
_model = None
_processor = None
_lock = threading.RLock()   # guards lazy init and inference across request threads


def _load():
    """
    Lazy load the Jina-CLIP-v2 model and processor once.
    """
    global _model, _processor
    if _model is None:
        with _lock:
            if _model is None:
                import torch
                from transformers import AutoModel, AutoProcessor

                torch.set_grad_enabled(False)
                print(f"[embed] Loading {config.EMBEDDING_MODEL} (first use can take a minute)...")
                processor = AutoProcessor.from_pretrained(
                    config.EMBEDDING_MODEL,
                    trust_remote_code=True,
                    cache_dir=str(config.HF_CACHE_DIR),
                )
                dtype = {"bfloat16": torch.bfloat16, "bf16": torch.bfloat16,
                         "float16": torch.float16, "fp16": torch.float16}.get(config.EMBEDDING_DTYPE, torch.float32)
                model = AutoModel.from_pretrained(
                    config.EMBEDDING_MODEL,
                    trust_remote_code=True,
                    cache_dir=str(config.HF_CACHE_DIR),
                    torch_dtype=dtype,
                )
                model.eval()
                _processor = processor
                _model = model
                print("[embed] Model ready.")
    return _model, _processor


def _normalise(vec) -> list[float]:
    """
    Slice to config.EMBEDDING_DIM (Matryoshka embeddings) and L2-normalise.
    """
    vec = np.asarray(vec, dtype=np.float32).reshape(-1)[:config.EMBEDDING_DIM]
    vec = np.nan_to_num(vec)
    norm = np.linalg.norm(vec)
    # Epsilon prevents division by zero
    return (vec / (norm + 1e-9)).astype(float).tolist()


def embed_text(text: str) -> list[float]:
    """
    Generate a normalised embedding for a text string.
    """
    if not text or not text.strip():
        return [0.0] * config.EMBEDDING_DIM

    import torch
    model, processor = _load()
    with _lock, torch.no_grad():
        # Tokenizer is not thread-safe ("Already borrowed"), so keep it under the lock
        inputs = processor(
            text=[text],
            return_tensors="pt",
            padding=True,
            truncation=True,
            max_length=512,
        )
        outputs = model.get_text_features(
            input_ids=inputs['input_ids'],
            attention_mask=inputs.get('attention_mask'),
        )

    return _normalise(outputs[0].float().cpu().numpy())


def embed_long_text(text: str, chunk_chars: int = 1500, max_chunks: int = 6) -> list[float]:
    """
    Embed a long text document (Word / CSV). The model only reads ~512 tokens at a
    time, so embed up to `max_chunks` evenly spread chunks and average them.
    """
    text = (text or "").strip()
    if len(text) <= chunk_chars:
        return embed_text(text)
    chunks = [text[i:i + chunk_chars] for i in range(0, len(text), chunk_chars)]
    if len(chunks) > max_chunks:
        step = len(chunks) / max_chunks
        chunks = [chunks[int(i * step)] for i in range(max_chunks)]
    vecs = np.array([embed_text(c) for c in chunks if c.strip()])
    return _normalise(vecs.mean(axis=0))


def load_image(image_path: str) -> Image.Image:
    """
    Load an image file (or the first page of a PDF) as an RGB PIL image.
    """
    ext = os.path.splitext(image_path)[1].lower()
    if ext == ".pdf":
        import fitz  # PyMuPDF
        doc = fitz.open(image_path)
        try:
            if len(doc) == 0:
                raise ValueError("PDF has no pages")
            pix = doc[0].get_pixmap(dpi=150)  # moderate DPI for speed
            img = Image.open(io.BytesIO(pix.tobytes("png")))
            img.load()
        finally:
            doc.close()
    else:
        img = Image.open(image_path)
        img = ImageOps.exif_transpose(img)
        img.load()

    # Flatten transparency onto white instead of black
    if img.mode in ("RGBA", "LA", "P"):
        img = img.convert("RGBA")
        bg = Image.new("RGB", img.size, (255, 255, 255))
        bg.paste(img, mask=img.split()[-1])
        return bg
    return img.convert("RGB")


def embed_image(image_path: str) -> list[float]:
    """
    Generate a normalised embedding for an image file or PDF first page.
    """
    import torch

    model, processor = _load()
    img = load_image(image_path)
    with _lock, torch.no_grad():
        inputs = processor(images=[img], return_tensors="pt")
        outputs = model.get_image_features(pixel_values=inputs['pixel_values'].to(model.dtype))

    return _normalise(outputs[0].float().cpu().numpy())


def embed_multimodal(image_path: str, text: str) -> list[float]:
    """
    Generate a combined embedding by averaging image and text embeddings.
    Used for document indexing.
    """
    img_emb = np.array(embed_image(image_path))
    if text and text.strip():
        txt_emb = np.array(embed_text(text))
        combined = (img_emb + txt_emb) / 2.0
        return _normalise(combined)
    return img_emb.tolist()


if __name__ == "__main__":
    t1 = "A photo of a dog"
    e1 = embed_text(t1)
    print(f"Text dim: {len(e1)}, First 5: {e1[:5]}")

    t2 = "A picture of a puppy"
    e2 = embed_text(t2)
    print(f"Similarity ('dog' vs 'puppy'): {np.dot(e1, e2):.4f}")
