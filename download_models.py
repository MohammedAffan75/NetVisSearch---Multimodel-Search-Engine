import os
import sys

# Ensure backend config is readable
sys.path.append(os.path.dirname(os.path.abspath(__file__)))

from backend import config

def pre_download():
    print("=== NetVisSearch Model Pre-downloading ===")

    # 1. Download spaCy model if not already done (handled in build command usually)
    try:
        import spacy
        print("[spacy] checking model...")
        spacy.load("en_core_web_sm")
        print("[spacy] model already installed.")
    except Exception:
        print("[spacy] downloading en_core_web_sm...")
        os.system("python -m spacy download en_core_web_sm")

    # 2. Download transformers Jina CLIP v2
    print(f"\n[transformers] Downloading {config.EMBEDDING_MODEL} to {config.HF_CACHE_DIR}...")
    try:
        from transformers import AutoModel, AutoProcessor
        AutoProcessor.from_pretrained(
            config.EMBEDDING_MODEL,
            trust_remote_code=True,
            cache_dir=str(config.HF_CACHE_DIR)
        )
        AutoModel.from_pretrained(
            config.EMBEDDING_MODEL,
            trust_remote_code=True,
            cache_dir=str(config.HF_CACHE_DIR)
        )
        print("[transformers] Jina CLIP model downloaded successfully.")
    except Exception as e:
        print(f"[transformers] Error downloading CLIP model: {e}")

    # 3. Download EasyOCR English models
    print(f"\n[ocr] Downloading EasyOCR models to {config.HF_CACHE_DIR}...")
    try:
        import easyocr
        easyocr.Reader(
            ['en'],
            gpu=False,
            model_storage_directory=str(config.HF_CACHE_DIR)
        )
        print("[ocr] EasyOCR models downloaded successfully.")
    except Exception as e:
        print(f"[ocr] Error downloading EasyOCR models: {e}")

    print("\n=== All models downloaded and cached! ===")

if __name__ == "__main__":
    pre_download()
