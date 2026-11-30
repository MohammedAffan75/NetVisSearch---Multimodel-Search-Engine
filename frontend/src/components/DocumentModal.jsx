import { useMemo, useState } from 'react';
import { TypeTag } from './Glyph';
import { ENTITY_LABELS, ENTITY_ORDER, formatBytes, formatDate, typeOf } from '../lib/format';
import { fileUrl } from '../api';

const ENTITY_COLORS = {
  PERSON: '#0d9488', ORG: '#7c3aed', GPE: '#2563eb', LOC: '#0284c7',
  DATE: '#d97706', EVENT: '#e11d48', PRODUCT: '#475569',
};

/* ── Previews ─────────────────────────────────────────────────────────────── */

const ImagePreview = ({ doc }) => (
  <div className="w-full h-full min-h-[260px] dot-field-night bg-night grid place-items-center p-4 sm:p-6">
    <img src={fileUrl(doc.thumb_url)} alt={doc.filename} className="max-w-full max-h-[70vh] object-contain rounded-md shadow-2xl ring-1 ring-white/10" />
  </div>
);

const CsvPreview = ({ doc }) => {
  const table = doc.table;
  if (!table) return <TextPaper doc={doc} />;
  return (
    <div className="w-full h-full min-h-[260px] flex flex-col bg-white">
      <div className="px-4 py-2.5 border-b border-line flex items-center gap-3 font-mono text-[10.5px] uppercase tracking-wider text-mute bg-amber-50/60">
        <span className="text-t-csv font-semibold">{table.columns.length} columns</span>
        <span>{table.total_rows.toLocaleString()} rows</span>
        {table.total_rows > table.rows.length && <span className="ml-auto text-faint">showing first {table.rows.length}</span>}
      </div>
      <div className="flex-1 overflow-auto scroll-thin">
        <table className="sheet w-max min-w-full text-[12px] border-collapse">
          <thead>
            <tr>
              <th className="bg-slate-50 border-b border-r border-line px-2 py-1.5 font-mono text-[10px] text-faint text-right">#</th>
              {table.columns.map((c, i) => (
                <th key={i} className="bg-slate-50 border-b border-r border-line px-3 py-1.5 text-left font-semibold text-ink whitespace-nowrap">{c}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((r, i) => (
              <tr key={i} className="hover:bg-amber-50/50">
                <td className="border-b border-r border-line px-2 py-1 font-mono text-[10px] text-faint text-right tabular-nums">{i + 1}</td>
                {r.map((v, j) => (
                  <td key={j} className="border-b border-r border-line px-3 py-1 text-ink-soft whitespace-nowrap max-w-[22rem] truncate" title={v}>{v}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

// Group consecutive "a | b | c" lines (Word tables) into table blocks
const toBlocks = (text) => {
  const blocks = [];
  for (const line of (text || '').split(/\n+/).filter(Boolean).slice(0, 120)) {
    if (line.includes(' | ')) {
      const cells = line.split(' | ');
      const last = blocks[blocks.length - 1];
      if (last?.table) last.rows.push(cells);
      else blocks.push({ table: true, rows: [cells] });
    } else {
      blocks.push({ table: false, text: line });
    }
  }
  return blocks;
};

const TextPaper = ({ doc }) => {
  const blocks = toBlocks(doc.ocr_text);
  return (
    <div className="w-full h-full min-h-[260px] overflow-auto scroll-thin bg-slate-100 p-4 sm:p-8">
      <article className="mx-auto max-w-[560px] bg-white shadow-[0_10px_40px_-15px_rgb(15_23_42/0.35)] rounded-sm px-7 sm:px-10 py-9 border-t-4"
               style={{ borderTopColor: typeOf(doc.doc_type).color }}>
        {blocks.length ? blocks.map((b, i) => (b.table ? (
          <div key={i} className="my-3 overflow-x-auto scroll-thin">
            <table className="w-full text-[12px] border-collapse">
              <tbody>
                {b.rows.map((r, ri) => (
                  <tr key={ri} className={ri === 0 ? 'bg-slate-50 font-semibold text-ink' : 'text-ink-soft'}>
                    {r.map((c, ci) => <td key={ci} className="border border-line px-2.5 py-1.5 align-top">{c}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p key={i} className={`text-[13px] leading-relaxed text-ink-soft ${i === 0 ? 'font-semibold text-ink text-[15px] mb-3' : 'mb-2.5'}`}>{b.text}</p>
        ))) : <p className="text-sm text-faint italic">This document has no readable text.</p>}
      </article>
    </div>
  );
};

const Preview = ({ doc }) => {
  if (doc.doc_type === 'csv') return <CsvPreview doc={doc} />;
  if (doc.doc_type === 'docx') return <TextPaper doc={doc} />;
  return <ImagePreview doc={doc} />;
};

/* ── Modal ────────────────────────────────────────────────────────────────── */

const DocumentModal = ({ doc, onClose, onDelete, onOpenDoc }) => {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showText, setShowText] = useState(false);
  const t = typeOf(doc.doc_type);

  const grouped = useMemo(() => {
    const g = {};
    for (const e of doc.entities || []) (g[e.label] ||= []).push(e.text);
    return ENTITY_ORDER.filter(k => g[k]).map(k => [k, g[k]]);
  }, [doc]);

  const meta = [
    ['Type', t.label],
    ['Size', formatBytes(doc.size_bytes)],
    doc.doc_type === 'csv' && doc.table ? ['Rows', doc.table.total_rows.toLocaleString()] : ['Pages', doc.page_count || 1],
    ['Indexed', formatDate(doc.created_at)],
  ];

  const handleDelete = async () => {
    setBusy(true);
    try { await onDelete(doc); } finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-0 sm:p-4" role="dialog" aria-modal="true" aria-label={doc.filename}>
      <div className="absolute inset-0 bg-night/60 backdrop-blur-sm fade-in" onClick={onClose} />
      <div className="relative bg-white w-full max-w-6xl h-full sm:h-auto sm:max-h-[90vh] sm:rounded-3xl shadow-2xl overflow-hidden flex flex-col lg:flex-row rise">
        {/* Preview */}
        <div className="lg:w-[58%] h-[42vh] lg:h-auto lg:max-h-[90vh] shrink-0 border-b lg:border-b-0 lg:border-r border-line overflow-hidden flex">
          <Preview doc={doc} />
        </div>

        {/* Details */}
        <div className="flex-1 min-h-0 flex flex-col">
          <div className="px-6 pt-5 pb-4 border-b border-line flex items-start gap-3">
            <div className="min-w-0">
              <TypeTag type={doc.doc_type} />
              <h2 className="mt-1.5 text-lg sm:text-xl font-bold text-ink leading-snug break-words">{doc.filename}</h2>
            </div>
            <button onClick={onClose} className="ml-auto -mr-2 -mt-1 w-9 h-9 grid place-items-center rounded-full text-faint hover:text-ink hover:bg-slate-100 shrink-0" aria-label="Close">
              <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M6 6l12 12M18 6 6 18" strokeLinecap="round" /></svg>
            </button>
          </div>

          <div className="flex-1 overflow-y-auto scroll-thin px-6 py-5 space-y-6">
            <dl className="grid grid-cols-4 gap-px bg-line rounded-xl overflow-hidden border border-line">
              {meta.map(([k, v]) => (
                <div key={k} className="bg-white px-3 py-2.5">
                  <dt className="font-mono text-[9.5px] uppercase tracking-wider text-faint">{k}</dt>
                  <dd className="text-[13px] font-semibold text-ink mt-0.5 truncate">{v}</dd>
                </div>
              ))}
            </dl>

            <section>
              <h3 className="font-mono text-[10.5px] uppercase tracking-[0.18em] text-mute mb-3">Entities found</h3>
              {grouped.length ? (
                <div className="space-y-3">
                  {grouped.map(([label, items]) => (
                    <div key={label} className="flex gap-3">
                      <span className="w-24 shrink-0 pt-1 text-[11px] font-semibold flex items-center gap-1.5 h-6" style={{ color: ENTITY_COLORS[label] }}>
                        <span className="w-1.5 h-1.5 rounded-full" style={{ background: ENTITY_COLORS[label] }} />
                        {ENTITY_LABELS[label] || label}
                      </span>
                      <div className="flex flex-wrap gap-1.5 min-w-0">
                        {items.slice(0, 18).map((x, i) => (
                          <span key={i} className="text-[12px] px-2 py-1 rounded-md bg-slate-100 text-ink-soft max-w-full truncate">{x}</span>
                        ))}
                        {items.length > 18 && <span className="text-[11px] text-faint self-center">+{items.length - 18} more</span>}
                      </div>
                    </div>
                  ))}
                </div>
              ) : <p className="text-sm text-faint">No people, places, organisations or dates were detected.</p>}
            </section>

            <section>
              <h3 className="font-mono text-[10.5px] uppercase tracking-[0.18em] text-mute mb-3">Linked files</h3>
              {doc.neighbors?.length ? (
                <ul className="space-y-1.5">
                  {doc.neighbors.map(n => (
                    <li key={n.id}>
                      <button onClick={() => onOpenDoc(n.id)} className="w-full text-left flex items-center gap-3 px-3 py-2 rounded-xl border border-line hover:border-signal hover:bg-teal-50/40 transition-colors group">
                        <TypeTag type={n.doc_type} className="w-9 shrink-0" />
                        <span className="text-sm font-medium text-ink truncate group-hover:text-signal">{n.filename}</span>
                        <span className="ml-auto text-[11px] text-mute truncate max-w-[45%]">via <span className="font-semibold text-ink-soft">{n.via}</span></span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-faint">Not connected to other files yet — links appear when files share a person, place, organisation or date.</p>}
            </section>

            {doc.doc_type !== 'docx' && (
              <section>
                <button onClick={() => setShowText(s => !s)} className="font-mono text-[10.5px] uppercase tracking-[0.18em] text-mute hover:text-ink flex items-center gap-2">
                  <svg className={`w-3 h-3 transition-transform ${showText ? 'rotate-90' : ''}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"><path d="m9 6 6 6-6 6" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  {doc.doc_type === 'csv' ? 'Indexed text' : 'Extracted text'} <span className="text-faint">{(doc.ocr_text || '').length.toLocaleString()} chars</span>
                </button>
                {showText && (
                  <pre className="mt-3 max-h-64 overflow-auto scroll-thin bg-paper border border-line rounded-xl p-4 font-mono text-[11px] leading-relaxed text-ink-soft whitespace-pre-wrap">
                    {doc.ocr_text || 'No text extracted from this document.'}
                  </pre>
                )}
              </section>
            )}
          </div>

          {/* Actions */}
          <div className="px-6 py-4 border-t border-line flex items-center gap-2 bg-paper/60">
            {confirm ? (
              <>
                <span className="text-sm font-semibold text-rose-600 mr-auto">Delete this file and its links?</span>
                <button onClick={() => setConfirm(false)} className="h-10 px-4 rounded-xl text-sm font-semibold text-ink-soft hover:bg-white border border-transparent hover:border-line">Cancel</button>
                <button onClick={handleDelete} disabled={busy} className="h-10 px-4 rounded-xl text-sm font-semibold bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white">
                  {busy ? 'Deleting…' : 'Delete'}
                </button>
              </>
            ) : (
              <>
                <a href={fileUrl(doc.file_url)} target="_blank" rel="noreferrer"
                   className="h-10 px-4 rounded-xl bg-ink hover:bg-signal text-white text-sm font-semibold flex items-center gap-2 transition-colors">
                  <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  Open original
                </a>
                <button onClick={() => setConfirm(true)} className="ml-auto h-10 px-4 rounded-xl text-sm font-semibold text-rose-600 hover:bg-rose-50 flex items-center gap-2">
                  <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  Delete
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default DocumentModal;
