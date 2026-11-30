import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  getStats, uploadFile, searchDocs, getDocDetails, listDocuments, deleteMany, errorMessage,
} from './api';
import GraphView from './GraphView';
import Header from './components/Header';
import SearchBar from './components/SearchBar';
import { ResultRow, RecentRow, ResultSkeleton } from './components/ResultList';
import { DropOverlay, EmptyIntake, UploadQueue } from './components/Uploads';
import LibraryDrawer from './components/LibraryDrawer';
import DocumentModal from './components/DocumentModal';
import { ACCEPTED_EXT, isAccepted, isLegacyDoc } from './lib/format';

const PANEL_H = 580;
const SUGGESTIONS = ['medical report with test results', 'photo of a person', 'sales figures by region', 'project proposal'];
let uploadSeq = 0;

const useIsDesktop = () => {
  const [desk, setDesk] = useState(() => window.innerWidth >= 1024);
  useEffect(() => {
    const on = () => setDesk(window.innerWidth >= 1024);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return desk;
};

const App = () => {
  const [stats, setStats] = useState({ doc_count: 0, entity_count: 0, edge_count: 0 });
  const [backendDown, setBackendDown] = useState(false);

  const [query, setQuery] = useState('');
  const [scope, setScope] = useState('all');
  const [results, setResults] = useState([]);
  const [searched, setSearched] = useState('');
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState(null);

  const [docs, setDocs] = useState([]);
  const [docsLoading, setDocsLoading] = useState(true);
  const [docsError, setDocsError] = useState(null);
  const [libraryOpen, setLibraryOpen] = useState(false);

  const [viewingDoc, setViewingDoc] = useState(null);
  const [docLoading, setDocLoading] = useState(false);

  const [uploads, setUploads] = useState([]);
  const [dragging, setDragging] = useState(false);
  const [graphKey, setGraphKey] = useState(0);
  const [toast, setToast] = useState(null);

  const fileInputRef = useRef(null);
  const dragDepth = useRef(0);
  const isDesktop = useIsDesktop();

  /* ── data loading ─────────────────────────────────────────────────────── */

  const fetchStats = useCallback(async () => {
    try {
      const { data } = await getStats();
      setStats(data);
      setBackendDown(false);
    } catch {
      setBackendDown(true);
    }
  }, []);

  const fetchDocs = useCallback(async () => {
    setDocsLoading(true);
    try {
      const { data } = await listDocuments();
      setDocs(data.documents || []);
      setDocsError(null);
    } catch (err) {
      setDocsError(errorMessage(err, 'Could not load the library'));
    } finally {
      setDocsLoading(false);
    }
  }, []);

  const refreshAll = useCallback(() => {
    fetchStats();
    fetchDocs();
    setGraphKey(k => k + 1);
  }, [fetchStats, fetchDocs]);

  useEffect(() => { fetchStats(); fetchDocs(); }, [fetchStats, fetchDocs]);

  const showToast = (msg, tone = 'ok') => {
    setToast({ msg, tone, id: Date.now() });
    setTimeout(() => setToast(t => (t && Date.now() - t.id >= 3000 ? null : t)), 3200);
  };

  /* ── search ───────────────────────────────────────────────────────────── */

  const runSearch = useCallback(async (q, sc) => {
    const text = (q ?? '').trim();
    if (!text) return;
    setSearching(true);
    setError(null);
    try {
      const { data } = await searchDocs(text, 12, sc === 'all' ? [] : [sc]);
      setResults(data.results || []);
      setSearched(text);
    } catch (err) {
      setResults([]);
      setSearched('');
      setError(errorMessage(err, 'Search failed'));
    } finally {
      setSearching(false);
    }
  }, []);

  const handleSearch = (e) => { e?.preventDefault(); runSearch(query, scope); };

  const changeScope = (sc) => {
    setScope(sc);
    if (searched) runSearch(searched, sc);
  };

  const clearSearch = () => { setResults([]); setSearched(''); setQuery(''); setError(null); };

  /* ── documents ────────────────────────────────────────────────────────── */

  const openDoc = useCallback(async (docId) => {
    if (!docId) return;
    setDocLoading(true);
    try {
      const { data } = await getDocDetails(docId);
      setViewingDoc(data);
    } catch (err) {
      showToast(errorMessage(err, 'Could not open document'), 'error');
    } finally {
      setDocLoading(false);
    }
  }, []);

  const deleteDocs = async (ids) => {
    try {
      const { data } = await deleteMany(ids);
      const gone = new Set(data.deleted || ids);
      setResults(prev => prev.filter(r => !gone.has(r.id)));
      setDocs(prev => prev.filter(d => !gone.has(d.id)));
      if (viewingDoc && gone.has(viewingDoc.id)) setViewingDoc(null);
      showToast(`Deleted ${gone.size} file${gone.size === 1 ? '' : 's'}`);
      refreshAll();
    } catch (err) {
      showToast(errorMessage(err, 'Delete failed'), 'error');
      throw err;
    }
  };

  /* ── uploads ──────────────────────────────────────────────────────────── */

  const patchUpload = (id, patch) => setUploads(prev => prev.map(u => (u.id === id ? { ...u, ...patch } : u)));

  const handleUpload = async (fileList) => {
    const files = Array.from(fileList || []);
    if (!files.length) return;

    const jobs = files.map(f => ({ id: ++uploadSeq, file: f }));
    setUploads(prev => [
      ...jobs.map(({ id, file }) => {
        const bad = isLegacyDoc(file.name)
          ? 'Old .doc format — open in Word and Save As .docx'
          : !isAccepted(file.name) ? 'Unsupported type — use images, PDF, .docx or .csv' : null;
        return { id, name: file.name, state: bad ? 'error' : 'pending', stage: 'queued', pct: 0, status: bad || 'Queued' };
      }),
      ...prev.filter(u => u.state === 'pending'),
    ]);

    let changed = false;
    for (const { id, file } of jobs) {
      if (!isAccepted(file.name)) continue;
      patchUpload(id, { stage: 'uploading', status: 'Uploading…' });
      try {
        const { data } = await uploadFile(file, (pct) => {
          if (pct < 100) patchUpload(id, { pct, status: `Uploading · ${pct}%` });
          else patchUpload(id, { stage: 'processing', status: 'Reading text, finding entities, embedding…' });
        });
        patchUpload(id, {
          state: 'done',
          docId: data.doc_id,
          status: data.duplicate
            ? 'Already in your library'
            : `Indexed · ${data.entity_count} entities${data.edge_count ? ` · ${data.edge_count} new links` : ''}`,
        });
        changed = true;
        fetchStats();
      } catch (err) {
        patchUpload(id, { state: 'error', status: errorMessage(err, 'Upload failed') });
      }
    }
    if (changed) refreshAll();
  };

  const pickFiles = () => fileInputRef.current?.click();

  // Whole-window drag & drop
  useEffect(() => {
    const hasFiles = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');
    const enter = (e) => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth.current += 1; setDragging(true); };
    const over = (e) => { if (hasFiles(e)) e.preventDefault(); };
    const leave = (e) => { if (!hasFiles(e)) return; dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDragging(false); };
    const drop = (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth.current = 0;
      setDragging(false);
      handleUpload(e.dataTransfer.files);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Escape closes the top-most layer
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      if (viewingDoc) setViewingDoc(null);
      else if (libraryOpen) setLibraryOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [viewingDoc, libraryOpen]);

  // Lock page scroll under overlays
  useEffect(() => {
    document.body.style.overflow = viewingDoc || libraryOpen ? 'hidden' : '';
  }, [viewingDoc, libraryOpen]);

  /* ── derived ──────────────────────────────────────────────────────────── */

  const counts = useMemo(() => {
    const c = { all: docs.length };
    for (const d of docs) c[d.doc_type] = (c[d.doc_type] || 0) + 1;
    return c;
  }, [docs]);

  const recent = docs.slice(0, 12);
  const libraryEmpty = !docsLoading && !docsError && docs.length === 0;

  /* ── render ───────────────────────────────────────────────────────────── */

  return (
    <div className="min-h-screen dot-field">
      <Header stats={stats} backendDown={backendDown} onOpenLibrary={() => { setLibraryOpen(true); fetchDocs(); }} onPickFiles={pickFiles}
        onImported={(r) => {
          refreshAll();
          if (r.imported) {   // Google Photos batch
            const n = r.imported.filter(i => !i.duplicate).length, bad = r.failed.length;
            showToast(`Imported ${n} photo${n === 1 ? '' : 's'} from Google Photos${bad ? ` · ${bad} failed` : ''}${r.skipped_videos ? ` · ${r.skipped_videos} videos skipped` : ''}`, bad && !n ? 'error' : 'ok');
          } else {
            showToast(r.duplicate ? `${r.filename} was already indexed` : `Imported ${r.filename}`);
          }
        }} />

      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={ACCEPTED_EXT.join(',')}
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files || []);
          e.target.value = '';
          handleUpload(files);
        }}
      />

      {backendDown && (
        <div className="max-w-[1400px] mx-auto px-4 md:px-8 pt-5">
          <div className="rounded-2xl border border-amber-200 bg-amber-50 px-5 py-4 flex flex-col sm:flex-row sm:items-center gap-3 text-sm text-amber-900">
            <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0 hidden sm:block" />
            <span>
              The search engine isn't answering. In the project folder run{' '}
              <code className="font-mono text-[12px] bg-amber-100 px-1.5 py-0.5 rounded">python -m backend.api</code> and keep that window open.
            </span>
            <button onClick={refreshAll} className="sm:ml-auto h-9 px-4 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-semibold text-xs uppercase tracking-wide">Retry</button>
          </div>
        </div>
      )}

      <main className="max-w-[1400px] mx-auto px-4 md:px-8 pt-6 md:pt-8 pb-6">
        {/* Search — full width */}
        <SearchBar
          query={query}
          setQuery={setQuery}
          onSubmit={handleSearch}
          loading={searching}
          scope={scope}
          setScope={changeScope}
          counts={counts}
          suggestions={searched || libraryEmpty ? [] : SUGGESTIONS}
          onSuggestion={(s) => { setQuery(s); runSearch(s, scope); }}
        />

        <div className="mt-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left panel: results or recent files (same height as the graph, scrolls inside) */}
          <section className="panel lg:col-span-5 min-w-0 flex flex-col overflow-hidden" style={{ height: isDesktop ? PANEL_H : 'auto' }}>
            {searching && !results.length ? (
              <div className="p-5"><ResultSkeleton /></div>
            ) : searched ? (
              <>
                <div className="flex items-baseline gap-3 px-5 pt-4 pb-3 border-b border-line">
                  <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-mute shrink-0">
                    <span className="text-ink font-semibold">{results.length}</span> match{results.length === 1 ? '' : 'es'}
                  </p>
                  <p className="font-semibold text-ink truncate">“{searched}”</p>
                  <button onClick={clearSearch} className="ml-auto font-mono text-[10px] uppercase tracking-wider text-faint hover:text-ink shrink-0">clear</button>
                </div>
                <div className="flex-1 overflow-y-auto scroll-thin p-4">
                  {error && <div className="mb-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>}
                  {results.length ? (
                    <div className="space-y-3">
                      {results.map((r, i) => <ResultRow key={r.id} res={r} rank={i + 1} query={searched} onOpen={openDoc} />)}
                    </div>
                  ) : !error && (
                    <div className="py-10 text-center">
                      <p className="font-display font-bold uppercase text-ink">Nothing close enough</p>
                      <p className="text-sm text-mute mt-1">Try describing what the file shows or says{scope !== 'all' ? ', or widen the filter to Everything' : ''}.</p>
                    </div>
                  )}
                </div>
              </>
            ) : libraryEmpty ? (
              <div className="p-5 flex-1 overflow-y-auto">
                {error && <div className="mb-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>}
                <EmptyIntake onPick={pickFiles} />
              </div>
            ) : (
              <>
                <div className="flex items-center px-5 pt-4 pb-3 border-b border-line">
                  <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-mute">Recent files</p>
                  <button onClick={() => setLibraryOpen(true)} className="ml-auto text-sm font-semibold text-signal hover:text-ink flex items-center gap-1">
                    All {docs.length} <span aria-hidden>→</span>
                  </button>
                </div>
                <div className="flex-1 overflow-y-auto scroll-thin p-2">
                  {error && <div className="m-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>}
                  {docsLoading && !docs.length
                    ? <p className="px-3 py-6 text-sm text-faint">Loading…</p>
                    : recent.map(d => <RecentRow key={d.id} doc={d} onOpen={openDoc} />)}
                </div>
                <button onClick={pickFiles}
                  className="m-3 mt-0 rounded-xl border border-dashed border-line hover:border-signal px-4 py-3 text-left transition-colors group flex items-center gap-3">
                  <span className="w-8 h-8 rounded-lg bg-slate-100 group-hover:bg-teal-50 text-signal grid place-items-center text-lg leading-none">+</span>
                  <span>
                    <span className="block text-sm font-semibold text-ink group-hover:text-signal">Add files</span>
                    <span className="block text-xs text-mute">or drop anywhere · images, PDF, Word, CSV</span>
                  </span>
                </button>
              </>
            )}
          </section>

          {/* Graph */}
          <div className="lg:col-span-7 min-w-0">
            <GraphView
              searchResults={results}
              refreshKey={graphKey}
              height={isDesktop ? PANEL_H : 420}
              onNodeClick={(node) => openDoc(node.id)}
            />
          </div>
        </div>
      </main>

      <footer className="max-w-[1400px] mx-auto px-4 md:px-8 pb-10 pt-4 flex flex-wrap gap-x-6 gap-y-1 font-mono text-[10px] uppercase tracking-wider text-faint">
        <span>Jina-CLIP-v2 · spaCy · DuckDB</span>
        <span>No cloud · no API keys</span>
        <span className="ml-auto">press <kbd className="border border-line rounded px-1">/</kbd> to search</span>
      </footer>

      <LibraryDrawer
        open={libraryOpen}
        onClose={() => setLibraryOpen(false)}
        docs={docs}
        loading={docsLoading}
        error={docsError}
        onRefresh={fetchDocs}
        onOpenDoc={openDoc}
        onDelete={deleteDocs}
        onPickFiles={pickFiles}
      />

      {viewingDoc && (
        <DocumentModal
          key={viewingDoc.id}
          doc={viewingDoc}
          onClose={() => setViewingDoc(null)}
          onDelete={(d) => deleteDocs([d.id])}
          onOpenDoc={openDoc}
        />
      )}

      {docLoading && (
        <div className="fixed inset-0 z-[110] grid place-items-center pointer-events-none">
          <div className="w-12 h-12 rounded-2xl bg-white shadow-xl grid place-items-center">
            <span className="w-5 h-5 rounded-full border-2 border-slate-200 border-t-signal animate-spin" />
          </div>
        </div>
      )}

      <UploadQueue items={uploads} onClear={() => setUploads([])} onOpen={openDoc} />
      <DropOverlay visible={dragging} />

      {toast && (
        <div key={toast.id} className={`fixed z-[130] top-20 left-1/2 -translate-x-1/2 px-4 py-2.5 rounded-xl shadow-lg text-sm font-semibold rise ${toast.tone === 'error' ? 'bg-rose-600 text-white' : 'bg-ink text-white'}`}>
          {toast.msg}
        </div>
      )}
    </div>
  );
};

export default App;
