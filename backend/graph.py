import threading
import uuid
import spacy
import networkx as nx
from backend import config

_nlp = None
_nlp_lock = threading.Lock()

def get_nlp():
    """
    Lazy singleton for the spaCy NLP model.
    """
    global _nlp
    if _nlp is None:
        with _nlp_lock:
            if _nlp is None:
                try:
                    _nlp = spacy.load(config.SPACY_MODEL)
                except OSError:
                    # Fallback for local dev if model isn't downloaded yet
                    print(f"[graph] Model {config.SPACY_MODEL} not found. Downloading...")
                    from spacy.cli import download
                    download(config.SPACY_MODEL)
                    try:
                        _nlp = spacy.load(config.SPACY_MODEL)
                    except OSError:
                        # Freshly pip-installed package isn't importable until restart
                        import importlib
                        importlib.invalidate_caches()
                        _nlp = importlib.import_module(config.SPACY_MODEL).load()
    return _nlp

# Entities we care about for the knowledge graph
KEEP_LABELS = {"PERSON", "ORG", "GPE", "LOC", "DATE", "PRODUCT", "EVENT"}

def extract_entities(text: str) -> list[dict]:
    """
    Extract relevant named entities from text using spaCy.
    """
    if not text or len(text) < 10:
        return []
    
    try:
        nlp = get_nlp()
    except Exception as e:
        # Never fail an upload just because NER is unavailable
        print(f"[graph] Warning: spaCy unavailable, skipping entity extraction: {e}")
        return []
    # Cap text length to avoid OOM or performance issues
    with _nlp_lock:
        doc = nlp(text[:100_000])
    
    seen = set()
    entities = []
    
    for ent in doc.ents:
        if ent.label_ in KEEP_LABELS:
            clean = " ".join(ent.text.split())
            if len(clean) < 2:
                continue
            # spaCy often tags plain numbers ("420000") and words like "Month" as
            # DATE; those create meaningless links between unrelated files.
            if ent.label_ == "DATE":
                digits = clean.replace(",", "").replace(".", "")
                if not any(ch.isdigit() for ch in clean) or (digits.isdigit() and len(digits) != 4):
                    continue
            # Deduplicate by (lowercase text, label)
            key = (clean.lower(), ent.label_)
            if key not in seen:
                seen.add(key)
                entities.append({
                    "text": clean,
                    "label": ent.label_
                })
                
    # Cap per document so a huge CSV cannot flood the graph
    return entities[:200]

def store_entities(con, doc_id: str, entities: list[dict]):
    """
    Persist entities and create shared-entity edges between documents.
    """
    edge_count = 0
    for ent in entities:
        ent_id = str(uuid.uuid4())
        # 1. Insert the entity record
        con.execute(
            "INSERT INTO entities (id, doc_id, ent_text, ent_label) VALUES (?, ?, ?, ?)",
            [ent_id, doc_id, ent.get("text"), ent.get("label")]
        )
        
        # 2. Find other documents that share this entity text (case-insensitive)
        # Only link documents that belong to the same user
        others = con.execute(
            """
            SELECT DISTINCT e.doc_id FROM entities e
            JOIN documents d ON d.id = e.doc_id
            WHERE lower(e.ent_text) = lower(?) AND e.doc_id != ?
              AND d.user_id IS NOT DISTINCT FROM (SELECT user_id FROM documents WHERE id = ?)
            """,
            [ent.get("text"), doc_id, doc_id]
        ).fetchall()
        
        for (other_doc_id,) in others:
            # 3. Check if an edge already exists in either direction
            exists = con.execute(
                """
                SELECT 1 FROM doc_edges 
                WHERE (source_id = ? AND target_id = ?) 
                   OR (source_id = ? AND target_id = ?)
                """,
                [doc_id, other_doc_id, other_doc_id, doc_id]
            ).fetchone()
            
            if not exists:
                edge_id = str(uuid.uuid4())
                con.execute(
                    """
                    INSERT INTO doc_edges (id, source_id, target_id, shared_entity, weight) 
                    VALUES (?, ?, ?, ?, ?)
                    """,
                    [edge_id, doc_id, other_doc_id, ent.get("text"), 1.0]
                )
                edge_count += 1
                
    return edge_count

def build_networkx_graph(con, user_id: str | None = None) -> nx.Graph:
    """
    Build a NetworkX graph from the database state.
    """
    G = nx.Graph()
    
    # Load nodes (Documents)
    docs = con.execute(
        "SELECT id, filename, doc_type FROM documents WHERE user_id IS NOT DISTINCT FROM ?", [user_id]
    ).fetchall()
    for doc_id, filename, doc_type in docs:
        G.add_node(doc_id, label=filename, doc_type=doc_type)

    # Load edges (Doc Edges). Skip edges whose documents no longer exist,
    # otherwise networkx silently creates label-less phantom nodes.
    edges = con.execute("SELECT source_id, target_id, shared_entity, weight FROM doc_edges").fetchall()
    for src, tgt, ent, w in edges:
        if src not in G or tgt not in G:
            continue
        if G.has_edge(src, tgt):
            G[src][tgt]["weight"] += float(w or 1.0)
            G[src][tgt]["label"] += f", {ent}"
        else:
            G.add_edge(src, tgt, label=ent, weight=float(w or 1.0))
        
    return G

def graph_to_json(G: nx.Graph) -> dict:
    """
    Format graph for 3d-force-graph consumption.
    """
    nodes = []
    for node_id, data in G.nodes(data=True):
        nodes.append({
            "id": node_id,
            "label": data.get("label", node_id),
            "doc_type": data.get("doc_type", "image")
        })
        
    links = []
    for u, v, data in G.edges(data=True):
        links.append({
            "source": u,
            "target": v,
            "label": data.get("label", ""),
            "weight": data.get("weight", 1.0)
        })
        
    return {"nodes": nodes, "links": links}
