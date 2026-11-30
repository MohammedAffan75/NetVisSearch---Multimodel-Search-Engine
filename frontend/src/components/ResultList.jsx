import { DocThumb, TypeTag } from './Glyph';
import { highlightParts, pad2, relativeTime } from '../lib/format';

/** 10-segment signal meter for similarity */
const Signal = ({ score }) => {
  // CLIP cosine scores live roughly in 0.15–0.65; stretch that onto 10 bars
  const level = Math.max(1, Math.min(10, Math.round(((score - 0.1) / 0.55) * 10)));
  return (
    <div className="flex items-end gap-[2px] h-3.5" title={`Similarity ${(score * 100).toFixed(1)}%`}>
      {Array.from({ length: 10 }).map((_, i) => (
        <span key={i} className="w-[3px] rounded-[1px]"
          style={{ height: `${35 + i * 6.5}%`, background: i < level ? '#0d9488' : '#e2e8f0' }} />
      ))}
    </div>
  );
};

const Snippet = ({ text, query }) => (
  <p className="text-[13px] leading-relaxed text-mute line-clamp-2">
    {highlightParts(text, query).map((p, i) => (p.hit ? <mark key={i} className="hit">{p.text}</mark> : <span key={i}>{p.text}</span>))}
  </p>
);

export const ResultRow = ({ res, rank, query, onOpen }) => (
  <button
    onClick={() => onOpen(res.id)}
    className="rise w-full text-left group flex gap-4 p-3 sm:p-4 rounded-2xl bg-white border border-line hover:border-ink/25 hover:shadow-[0_14px_30px_-20px_rgb(15_23_42/0.45)] transition-all"
    style={{ animationDelay: `${Math.min(rank, 8) * 35}ms` }}
  >
    <span className="hidden sm:block font-mono text-xs text-faint pt-1 w-6 shrink-0 tabular-nums">{pad2(rank)}</span>
    <DocThumb doc={res} className="w-20 h-20 sm:w-24 sm:h-24 rounded-xl shrink-0 ring-1 ring-line" />
    <div className="min-w-0 flex-1 flex flex-col gap-1.5">
      <div className="flex items-center gap-3">
        <TypeTag type={res.doc_type} />
        <span className="ml-auto flex items-center gap-2">
          <Signal score={res.score} />
          <span className="font-mono text-[11px] text-ink-soft tabular-nums">{(res.score * 100).toFixed(0)}%</span>
        </span>
      </div>
      <h3 className="font-semibold text-ink truncate group-hover:text-signal transition-colors" title={res.filename}>{res.filename}</h3>
      {res.ocr_preview
        ? <Snippet text={res.ocr_preview} query={query} />
        : <p className="text-[13px] text-faint italic">No text inside — matched on what the image shows.</p>}
      {(res.entities?.length > 0 || res.neighbors?.length > 0) && (
        <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
          {res.entities.slice(0, 3).map((e, i) => (
            <span key={i} className="text-[11px] px-2 py-0.5 rounded-md bg-slate-100 text-ink-soft truncate max-w-[12rem]">{e.text}</span>
          ))}
          {res.entities.length > 3 && <span className="text-[11px] text-faint">+{res.entities.length - 3}</span>}
          {res.neighbors?.length > 0 && (
            <span className="ml-auto font-mono text-[10px] uppercase tracking-wider text-signal flex items-center gap-1">
              <svg className="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><circle cx="5" cy="12" r="2.5" /><circle cx="19" cy="6" r="2.5" /><circle cx="19" cy="18" r="2.5" /><path d="M7.3 11 16.7 7M7.3 13l9.4 4" /></svg>
              {res.neighbors.length} linked
            </span>
          )}
        </div>
      )}
    </div>
  </button>
);

export const RecentRow = ({ doc, onOpen }) => (
  <button
    onClick={() => onOpen(doc.id)}
    className="w-full text-left flex items-center gap-3 p-2 pr-3 rounded-xl hover:bg-white hover:shadow-sm border border-transparent hover:border-line transition-all group"
  >
    <DocThumb doc={doc} className="w-11 h-11 rounded-lg shrink-0 ring-1 ring-line" />
    <div className="min-w-0 flex-1">
      <p className="text-sm font-semibold text-ink truncate group-hover:text-signal">{doc.filename}</p>
      <p className="font-mono text-[10px] text-faint uppercase tracking-wider flex items-center gap-2">
        <TypeTag type={doc.doc_type} /> {relativeTime(doc.created_at)}
      </p>
    </div>
    {doc.link_count > 0 && (
      <span className="font-mono text-[10px] uppercase tracking-wider text-signal flex items-center gap-1 shrink-0">
        <svg className="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><circle cx="5" cy="12" r="2.5" /><circle cx="19" cy="6" r="2.5" /><circle cx="19" cy="18" r="2.5" /><path d="M7.3 11 16.7 7M7.3 13l9.4 4" /></svg>
        {doc.link_count}
      </span>
    )}
  </button>
);

export const ResultSkeleton = () => (
  <div className="space-y-3">
    {[0, 1, 2].map(i => (
      <div key={i} className="flex gap-4 p-4 rounded-2xl bg-white border border-line">
        <div className="w-24 h-24 rounded-xl bg-slate-100 animate-pulse" />
        <div className="flex-1 space-y-2.5 pt-1">
          <div className="h-3 w-16 rounded bg-slate-100 animate-pulse" />
          <div className="h-4 w-2/3 rounded bg-slate-100 animate-pulse" />
          <div className="h-3 w-full rounded bg-slate-100 animate-pulse" />
          <div className="h-3 w-4/5 rounded bg-slate-100 animate-pulse" />
        </div>
      </div>
    ))}
  </div>
);
