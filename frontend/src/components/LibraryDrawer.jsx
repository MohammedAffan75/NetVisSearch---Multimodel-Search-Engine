import { useEffect, useMemo, useState } from 'react';
import { DocThumb, TypeTag } from './Glyph';
import { TYPES, formatBytes, formatDate, typeOf } from '../lib/format';
import { fileUrl } from '../api';

const SORTS = {
  newest: { label: 'Newest first', fn: (a, b) => (b.created_at || '').localeCompare(a.created_at || '') },
  oldest: { label: 'Oldest first', fn: (a, b) => (a.created_at || '').localeCompare(b.created_at || '') },
  name:   { label: 'Name A–Z',     fn: (a, b) => a.filename.localeCompare(b.filename, undefined, { numeric: true }) },
  size:   { label: 'Largest',      fn: (a, b) => (b.size_bytes || 0) - (a.size_bytes || 0) },
  linked: { label: 'Most linked',  fn: (a, b) => b.link_count - a.link_count || b.entity_count - a.entity_count },
};

const IconBtn = ({ title, onClick, href, danger, children }) => {
  const cls = `w-8 h-8 grid place-items-center rounded-lg transition-colors ${danger ? 'text-faint hover:text-rose-600 hover:bg-rose-50' : 'text-faint hover:text-ink hover:bg-slate-100'}`;
  if (href) {
    return <a href={href} target="_blank" rel="noreferrer" title={title} aria-label={title} className={cls} onClick={(e) => e.stopPropagation()}>{children}</a>;
  }
  return <button type="button" title={title} aria-label={title} className={cls} onClick={(e) => { e.stopPropagation(); onClick(); }}>{children}</button>;
};

const metaLine = (d) => {
  const t = typeOf(d.doc_type);
  const parts = [t.label, formatBytes(d.size_bytes)];
  if (d.doc_type === 'pdf' || d.doc_type === 'docx') parts.push(`${d.page_count || 1} pg`);
  parts.push(formatDate(d.created_at));
  return parts.join(' · ');
};

const Row = ({ d, selecting, selected, toggle, confirming, setConfirming, onOpen, onDelete, busy }) => {
  const isConfirm = confirming === d.id;
  return (
    <li
      onClick={() => (selecting ? toggle(d.id) : onOpen(d.id))}
      className={`group relative flex items-center gap-3 sm:gap-4 px-3 sm:px-4 py-3 cursor-pointer transition-colors ${
        isConfirm ? 'bg-rose-50' : selected ? 'bg-teal-50/70' : 'hover:bg-slate-50'
      }`}
    >
      {selecting && (
        <span className={`w-5 h-5 shrink-0 rounded-md border-2 grid place-items-center transition-colors ${selected ? 'bg-signal border-signal' : 'border-slate-300 bg-white'}`}>
          {selected && <svg className="w-3 h-3 text-white" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="4"><path d="m5 12 5 5 9-10" strokeLinecap="round" strokeLinejoin="round" /></svg>}
        </span>
      )}
      <DocThumb doc={d} className="w-12 h-12 sm:w-14 sm:h-14 rounded-lg shrink-0 ring-1 ring-line" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-ink truncate" title={d.filename}>{d.filename}</p>
        <p className="font-mono text-[10.5px] text-faint truncate mt-0.5">{metaLine(d)}</p>
        <div className="flex items-center gap-3 mt-1 font-mono text-[10px] uppercase tracking-wider">
          <span className="text-mute">{d.entity_count} entities</span>
          {d.link_count > 0 && <span className="text-signal">{d.link_count} linked</span>}
          {d.missing && <span className="text-rose-500">file missing</span>}
        </div>
      </div>

      {isConfirm ? (
        <div className="flex items-center gap-2 shrink-0" onClick={(e) => e.stopPropagation()}>
          <span className="hidden sm:inline text-xs font-semibold text-rose-600">Delete for good?</span>
          <button onClick={() => setConfirming(null)} className="h-8 px-3 rounded-lg text-xs font-semibold text-ink-soft hover:bg-white border border-transparent hover:border-line">Cancel</button>
          <button disabled={busy} onClick={() => onDelete([d.id])}
            className="h-8 px-3 rounded-lg text-xs font-semibold bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white">
            {busy ? 'Deleting…' : 'Delete'}
          </button>
        </div>
      ) : !selecting && (
        <div className="flex items-center gap-0.5 shrink-0 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100 transition-opacity">
          <IconBtn title="Open original file" href={fileUrl(d.file_url)}>
            <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </IconBtn>
          <IconBtn title="Delete" danger onClick={() => setConfirming(d.id)}>
            <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </IconBtn>
        </div>
      )}
    </li>
  );
};

const LibraryDrawer = ({ open, onClose, docs, loading, error, onRefresh, onOpenDoc, onDelete, onPickFiles }) => {
  const [filter, setFilter] = useState('');
  const [type, setType] = useState('all');
  const [sort, setSort] = useState('newest');
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState(() => new Set());
  const [confirming, setConfirming] = useState(null);
  const [bulkConfirm, setBulkConfirm] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) {
      setSelecting(false); setSelected(new Set()); setConfirming(null); setBulkConfirm(false);
    }
  }, [open]);

  const counts = useMemo(() => {
    const c = { all: docs.length };
    for (const d of docs) c[d.doc_type] = (c[d.doc_type] || 0) + 1;
    return c;
  }, [docs]);

  const visible = useMemo(() => {
    const f = filter.trim().toLowerCase();
    return docs
      .filter(d => type === 'all' || d.doc_type === type)
      .filter(d => !f || d.filename.toLowerCase().includes(f) || (d.preview || '').toLowerCase().includes(f))
      .sort(SORTS[sort].fn);
  }, [docs, filter, type, sort]);

  const toggle = (id) => setSelected(prev => {
    const n = new Set(prev);
    n.has(id) ? n.delete(id) : n.add(id);
    return n;
  });
  const allVisibleSelected = visible.length > 0 && visible.every(d => selected.has(d.id));

  const doDelete = async (ids) => {
    setBusy(true);
    try {
      await onDelete(ids);
      setSelected(prev => { const n = new Set(prev); ids.forEach(i => n.delete(i)); return n; });
      setConfirming(null); setBulkConfirm(false);
    } finally {
      setBusy(false);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[90] flex justify-end" role="dialog" aria-modal="true" aria-label="Library">
      <div className="absolute inset-0 bg-night/40 backdrop-blur-[2px] fade-in" onClick={onClose} />
      <aside className="relative w-full max-w-[640px] h-full bg-white shadow-2xl flex flex-col slide-in">
        {/* Header */}
        <div className="px-5 sm:px-6 pt-5 pb-4 border-b border-line">
          <div className="flex items-start gap-3">
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-signal">Everything you've indexed</p>
              <h2 className="display text-2xl text-ink mt-1">Library <span className="text-faint font-mono text-base align-middle normal-case tracking-normal">{docs.length}</span></h2>
            </div>
            <div className="ml-auto flex items-center gap-1">
              <IconBtn title="Refresh" onClick={onRefresh}>
                <svg className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" strokeLinecap="round" strokeLinejoin="round" /></svg>
              </IconBtn>
              <IconBtn title="Close" onClick={onClose}>
                <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M6 6l12 12M18 6 6 18" strokeLinecap="round" /></svg>
              </IconBtn>
            </div>
          </div>

          {/* Toolbar */}
          <div className="mt-4 flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <svg className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-faint" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" strokeLinecap="round" /></svg>
              <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter by name or text…"
                className="w-full h-10 pl-9 pr-3 rounded-xl border border-line bg-paper text-sm outline-none focus:border-signal focus:bg-white" />
            </div>
            <div className="flex gap-2">
              <select value={sort} onChange={(e) => setSort(e.target.value)}
                className="h-10 px-3 rounded-xl border border-line bg-white text-sm text-ink-soft outline-none focus:border-signal">
                {Object.entries(SORTS).map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}
              </select>
              <button onClick={() => { setSelecting(s => !s); setSelected(new Set()); setConfirming(null); setBulkConfirm(false); }}
                className={`h-10 px-3.5 rounded-xl border text-sm font-semibold transition-colors ${selecting ? 'bg-ink text-white border-ink' : 'bg-white border-line text-ink-soft hover:border-ink/30'}`}>
                {selecting ? 'Done' : 'Select'}
              </button>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap gap-1.5">
            {[{ key: 'all', label: 'All' }, ...Object.values(TYPES)].map(t => (
              <button key={t.key} onClick={() => setType(t.key)}
                className={`h-7 px-2.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors ${type === t.key ? 'bg-slate-900 text-white' : 'text-ink-soft hover:bg-slate-100'}`}>
                {t.color && <span className="w-1.5 h-1.5 rounded-full" style={{ background: t.color }} />}
                {t.label}
                <span className={`font-mono text-[10px] ${type === t.key ? 'text-white/60' : 'text-faint'}`}>{counts[t.key] || 0}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto scroll-thin">
          {error ? (
            <div className="p-8 text-center text-sm text-rose-600">{error}</div>
          ) : loading && !docs.length ? (
            <ul className="divide-y divide-line">
              {[0, 1, 2, 3].map(i => (
                <li key={i} className="flex items-center gap-4 px-4 py-3">
                  <div className="w-14 h-14 rounded-lg bg-slate-100 animate-pulse" />
                  <div className="flex-1 space-y-2"><div className="h-3.5 w-1/2 bg-slate-100 rounded animate-pulse" /><div className="h-3 w-1/3 bg-slate-100 rounded animate-pulse" /></div>
                </li>
              ))}
            </ul>
          ) : !docs.length ? (
            <div className="p-10 text-center">
              <p className="font-display font-bold uppercase text-lg text-ink">The shelf is empty</p>
              <p className="text-sm text-mute mt-1 mb-5">Add images, PDFs, Word documents or CSV files to start building your network.</p>
              <button onClick={onPickFiles} className="h-10 px-5 rounded-xl bg-ink hover:bg-signal text-white text-sm font-semibold">Add files</button>
            </div>
          ) : !visible.length ? (
            <div className="p-10 text-center text-sm text-mute">Nothing matches this filter.</div>
          ) : (
            <>
              {selecting && (
                <button onClick={() => setSelected(allVisibleSelected ? new Set() : new Set(visible.map(d => d.id)))}
                  className="w-full text-left px-4 py-2 font-mono text-[10px] uppercase tracking-wider text-signal hover:bg-slate-50 border-b border-line">
                  {allVisibleSelected ? 'Clear selection' : `Select all ${visible.length}`}
                </button>
              )}
              <ul className="divide-y divide-line">
                {visible.map(d => (
                  <Row key={d.id} d={d} selecting={selecting} selected={selected.has(d.id)} toggle={toggle}
                       confirming={confirming} setConfirming={setConfirming} onOpen={onOpenDoc} onDelete={doDelete} busy={busy} />
                ))}
              </ul>
            </>
          )}
        </div>

        {/* Bulk action bar */}
        {selecting && (
          <div className="border-t border-line px-5 py-3 flex items-center gap-3 bg-white">
            <span className="font-mono text-xs text-ink-soft"><span className="text-ink font-semibold">{selected.size}</span> selected</span>
            <div className="ml-auto flex items-center gap-2">
              {bulkConfirm ? (
                <>
                  <span className="hidden sm:inline text-xs font-semibold text-rose-600">Delete {selected.size} file{selected.size > 1 ? 's' : ''} permanently?</span>
                  <button onClick={() => setBulkConfirm(false)} className="h-9 px-3 rounded-lg text-sm font-semibold text-ink-soft hover:bg-slate-100">Cancel</button>
                  <button disabled={busy} onClick={() => doDelete([...selected])}
                    className="h-9 px-4 rounded-lg text-sm font-semibold bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white">
                    {busy ? 'Deleting…' : 'Yes, delete'}
                  </button>
                </>
              ) : (
                <button disabled={!selected.size} onClick={() => setBulkConfirm(true)}
                  className="h-9 px-4 rounded-lg text-sm font-semibold bg-rose-600 hover:bg-rose-700 disabled:bg-slate-200 disabled:text-slate-400 text-white flex items-center gap-2">
                  <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  Delete selected
                </button>
              )}
            </div>
          </div>
        )}
      </aside>
    </div>
  );
};

export default LibraryDrawer;
