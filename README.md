# NetVisSearch 🌐🔍

**Your files. Searched by meaning. Visualized as a network.**

NetVisSearch is a 100% local, privacy-first semantic search engine that understands what your images and documents contain and visualizes their relationships in a stunning 3D force-directed graph.

![NetVisSearch Hero](https://images.unsplash.com/photo-1550751827-4bd374c3f58b?auto=format&fit=crop&q=80&w=2070)

## ✨ Key Features

- **Semantic Search**: Search in plain English (e.g., *"blood pressure report from March"* or *"photo near Eiffel Tower"*) and find the right file even if the exact words never appear.
- **Multimodal Understanding**: Uses **Jina-CLIP-v2** to understand both text and visual content in the same embedding space.
- **3D Entity Network**: Every file is automatically connected to others that share people, places, organizations, or dates using **spaCy NER**.
- **Interactive Visualization**: Explore your document ecosystem through a high-performance **Three.js** 3D force-directed network.
- **Local & Private**: All processing happens on your machine. No cloud uploads, no API keys, and zero data leakage.
- **Automated Pipeline**: Drop a file, and the system automatically handles OCR, Embedding, Entity Extraction, and Graph linking.
- **Many formats**: images (JPG, PNG, WEBP, BMP, TIFF), PDFs (text or scanned), Word documents (`.docx`) and CSV spreadsheets. Old `.doc` files must be re-saved as `.docx`.
- **Library**: browse, filter, sort, open and delete everything you've indexed (one at a time or in bulk).

## 🛠️ Tech Stack

- **Backend**: FastAPI (Python)
- **Vector Database**: DuckDB (`array_cosine_similarity` over 512-d vectors)
- **OCR Engine**: EasyOCR & PyMuPDF (fitz); Word/CSV parsed with the Python standard library
- **NLP**: spaCy (Named Entity Recognition)
- **Embeddings**: Jina-CLIP-v2 (512-dimensional multimodal vectors)
- **Frontend**: React + Vite + Tailwind CSS
- **Visualization**: 3D-Force-Graph (Three.js)

---

## 🚀 Getting Started

### Prerequisites

- **Python 3.10+**
- **Node.js 18+**
- **Git**

### 1. Clone the Repository

```bash
git clone https://github.com/yourusername/NetVisSearch.git
cd NetVisSearch
```

### 2. Backend Setup

It is highly recommended to use a virtual environment.

```powershell
# Create and activate virtual environment
python -m venv venv
.\venv\Scripts\activate

# Install dependencies
pip install -r requirements.txt

# Download the spaCy NLP model
python -m spacy download en_core_web_sm
```

### 3. Frontend Setup

```bash
cd frontend
npm install
```

### 4. Running the Project

Both servers must be running at the same time (two terminals).

#### Start the Backend
From the project root (with venv activated):
```powershell
python -m backend.api
```
The backend starts at `http://127.0.0.1:8000` (check `http://127.0.0.1:8000/health`).
The first start loads the AI models in the background (~1 minute); uploads/searches made
during that time simply wait for it.

#### Start the Frontend
In a new terminal:
```bash
cd frontend
npm run dev
```
Open `http://localhost:5173` (landing page) → **Get Started**, or go straight to
`http://localhost:5173/app.html`.

The frontend talks to the backend through the Vite proxy (`/api` → `http://127.0.0.1:8000`),
configured by `frontend/.env`:
```
VITE_API_URL=/api
```
Only change this to a full URL (e.g. `http://<server-ip>:8000`) when the backend runs on a
different machine — then restart `npm run dev`.

#### Troubleshooting
| Symptom | Fix |
|---|---|
| "Backend is not reachable" banner | Start `python -m backend.api` and keep that terminal open. |
| Backend killed / very slow on an 8 GB laptop | Set `EMBEDDING_DTYPE=bfloat16` in `.env` (halves model RAM). |
| `numpy.dtype size changed` on start | `pip install "numpy<2.0"` (spaCy 3.7 needs NumPy 1.x). |
| "legacy HNSW index" warning | Connect to the internet once and restart the backend (it drops the old index automatically). |

#### Bulk-ingest a folder (optional)
```powershell
python -m backend.ingest path\to\folder
```

---

## 🐋 Docker Setup (Alternative)

If you have Docker installed, you can start the entire stack with one command:

```bash
docker compose up --build
```
Then open `http://localhost`. The database and uploads live in `./data`, models in `./model_cache`
(run `python download_models.py` once beforehand to avoid downloading inside the container).
The backend container needs ~5 GB RAM (or set `EMBEDDING_DTYPE=bfloat16`).

---

## 📁 Project Structure

```text
NetVisSearch/
├── backend/            # FastAPI Application
│   ├── api.py          # API Endpoints
│   ├── ingest.py       # Ingestion Pipeline (OCR -> Embed -> Graph)
│   ├── search.py       # Semantic Search Logic
│   ├── db.py           # DuckDB Vector Storage
│   ├── textdocs.py     # Word (.docx) and CSV text extraction
│   └── graph.py        # Entity Extraction & NetworkX Logic
├── frontend/           # React + Vite Application
│   ├── src/            # App, GraphView, components/ (Library, DocumentModal, …)
│   ├── index.html      # Landing Page
│   └── app.html        # Main Application Dashboard
├── data/               # Local storage for uploads
└── netvis.duckdb       # Local vector database file
```

## 🔒 Privacy

NetVisSearch was built with the belief that your personal data shouldn't be the price for intelligence. 
- No telemetry.
- No external API calls for processing.
- All AI models run locally on your CPU/GPU.