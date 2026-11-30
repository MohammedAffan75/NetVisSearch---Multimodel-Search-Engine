import { useState } from 'react';
import { typeOf } from '../lib/format';
import { fileUrl } from '../api';

/** Small coloured type tag: IMG / PDF / DOC / CSV */
export const TypeTag = ({ type, className = '' }) => {
  const t = typeOf(type);
  return (
    <span
      className={`inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold tracking-wider ${className}`}
      style={{ color: t.color }}
    >
      <span className="w-1.5 h-1.5 rounded-full" style={{ background: t.color }} />
      {t.short}
    </span>
  );
};

/** Paper-like miniature for text documents (Word / CSV) */
const TextMiniature = ({ type, preview = '' }) => {
  const t = typeOf(type);
  if (type === 'csv') {
    const lines = preview.split('\n').slice(1, 7);
    return (
      <div className="w-full h-full bg-white p-2.5 flex flex-col gap-[3px]">
        <div className="h-1.5 rounded-sm" style={{ background: t.color, opacity: 0.85 }} />
        {Array.from({ length: Math.max(lines.length, 4) }).map((_, i) => (
          <div key={i} className="grid grid-cols-3 gap-[3px]">
            {[0, 1, 2].map(c => (
              <div key={c} className="h-1.5 rounded-sm" style={{ background: t.soft }} />
            ))}
          </div>
        ))}
      </div>
    );
  }
  const words = preview.replace(/\s+/g, ' ').trim();
  return (
    <div className="w-full h-full bg-white p-2.5 overflow-hidden">
      <div className="h-1.5 w-2/3 rounded-sm mb-1.5" style={{ background: t.color, opacity: 0.85 }} />
      <p className="text-[5.5px] leading-[8px] text-slate-400 break-words">{words.slice(0, 420) || ' '}</p>
    </div>
  );
};

/**
 * Document thumbnail that knows how to show every type:
 * real image for images/PDF pages, a stylised miniature for Word/CSV.
 */
export const DocThumb = ({ doc, className = '', fit = 'cover' }) => {
  const [failed, setFailed] = useState(false);
  const t = typeOf(doc.doc_type);
  const showImage = doc.thumb_url && !failed;

  return (
    <div className={`relative overflow-hidden bg-slate-100 ${className}`}>
      {showImage ? (
        <img
          src={fileUrl(doc.thumb_url)}
          alt=""
          loading="lazy"
          onError={() => setFailed(true)}
          className={`w-full h-full ${fit === 'cover' ? 'object-cover' : 'object-contain'} ${doc.doc_type === 'pdf' ? 'object-top' : ''}`}
        />
      ) : doc.thumb_url ? (
        <div className="w-full h-full grid place-items-center text-slate-300" title="Original file not found on disk">
          <svg className="w-1/3 h-1/3 min-w-4 min-h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" strokeLinejoin="round" /><path d="M14 3v5h5M9.5 12.5l5 5M14.5 12.5l-5 5" strokeLinecap="round" /></svg>
        </div>
      ) : (
        <TextMiniature type={doc.doc_type} preview={doc.preview ?? doc.ocr_preview ?? ''} />
      )}
      <span className="absolute left-0 top-0 bottom-0 w-[3px]" style={{ background: t.color }} />
    </div>
  );
};
