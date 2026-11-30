import { TypeTag } from './Glyph';

const extType = (name = '') => {
  const n = name.toLowerCase();
  if (n.endsWith('.pdf')) return 'pdf';
  if (n.endsWith('.docx') || n.endsWith('.doc')) return 'docx';
  if (n.endsWith('.csv')) return 'csv';
  return 'image';
};

/** Full-window overlay shown while files are dragged over the page */
export const DropOverlay = ({ visible }) => {
  if (!visible) return null;
  return (
    <div className="fixed inset-0 z-[120] bg-night/85 backdrop-blur-sm dot-field-night fade-in grid place-items-center pointer-events-none">
      <div className="text-center px-6">
        <div className="mx-auto mb-6 w-24 h-24 rounded-3xl border-2 border-dashed border-signal-bright/70 grid place-items-center">
          <svg className="w-10 h-10 text-signal-bright" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 16V4m0 0-4.5 4.5M12 4l4.5 4.5M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </div>
        <p className="display text-white text-3xl sm:text-5xl">Drop to index</p>
        <p className="mt-3 font-mono text-xs uppercase tracking-[0.2em] text-slate-400">images · pdf · word · csv — stays on this machine</p>
      </div>
    </div>
  );
};

/** Big empty-state intake shown when nothing is indexed yet */
export const EmptyIntake = ({ onPick }) => (
  <button onClick={onPick}
    className="rise w-full rounded-3xl border-2 border-dashed border-line hover:border-signal bg-white/70 hover:bg-white p-8 sm:p-12 text-left transition-colors group">
    <div className="flex flex-col sm:flex-row sm:items-center gap-6">
      <div className="flex -space-x-3 shrink-0">
        {['image', 'pdf', 'docx', 'csv'].map((t, i) => (
          <div key={t} style={{ transform: `rotate(${(i - 1.5) * 6}deg)` }}>
            <div className="w-14 h-16 rounded-lg bg-white border border-line shadow-sm grid place-items-center group-hover:-translate-y-1.5 transition-transform"
                 style={{ transitionDelay: `${i * 40}ms` }}>
              <TypeTag type={t} />
            </div>
          </div>
        ))}
      </div>
      <div>
        <p className="font-display font-bold text-xl text-ink uppercase tracking-tight">Nothing indexed yet</p>
        <p className="text-mute mt-1">Drop scans, photos, PDFs, Word documents or spreadsheets anywhere on this page — or click to choose files. Text is read, entities are linked, nothing leaves your computer.</p>
      </div>
    </div>
  </button>
);

const StageBar = ({ u }) => {
  if (u.state === 'done') return <div className="h-[3px] rounded-full bg-signal" />;
  if (u.state === 'error') return <div className="h-[3px] rounded-full bg-rose-400" />;
  if (u.stage === 'processing') {
    return (
      <div className="h-[3px] rounded-full bg-slate-100 overflow-hidden">
        <div className="h-full w-2/5 bg-signal/70 rounded-full scan-bar" />
      </div>
    );
  }
  return (
    <div className="h-[3px] rounded-full bg-slate-100 overflow-hidden">
      <div className="h-full bg-ink/70 rounded-full transition-[width] duration-300" style={{ width: `${u.pct || 2}%` }} />
    </div>
  );
};

/** Floating queue of uploads with per-file stages */
export const UploadQueue = ({ items, onClear, onOpen }) => {
  if (!items.length) return null;
  const active = items.filter(u => u.state === 'pending').length;
  return (
    <div className="fixed z-[80] bottom-4 right-4 left-4 sm:left-auto sm:w-[380px] rounded-2xl bg-white border border-line shadow-[0_24px_60px_-20px_rgb(15_23_42/0.45)] overflow-hidden rise">
      <div className="flex items-center justify-between px-4 py-3 border-b border-line">
        <p className="font-mono text-[11px] uppercase tracking-wider text-ink-soft">
          {active ? <>Indexing <span className="text-signal">{active}</span> file{active > 1 ? 's' : ''}…</> : 'Intake complete'}
        </p>
        {!active && (
          <button onClick={onClear} className="text-faint hover:text-ink p-1 -m-1" aria-label="Dismiss">
            <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M6 6l12 12M18 6 6 18" strokeLinecap="round" /></svg>
          </button>
        )}
      </div>
      <ul className="max-h-72 overflow-y-auto scroll-thin divide-y divide-line">
        {items.map(u => (
          <li key={u.id} className="px-4 py-3 space-y-2">
            <div className="flex items-center gap-3">
              <TypeTag type={extType(u.name)} className="w-9 shrink-0" />
              {u.docId ? (
                <button onClick={() => onOpen(u.docId)} className="text-sm font-medium text-ink truncate hover:text-signal text-left" title={u.name}>{u.name}</button>
              ) : (
                <span className="text-sm font-medium text-ink truncate" title={u.name}>{u.name}</span>
              )}
            </div>
            <StageBar u={u} />
            <p className={`text-[11px] ${u.state === 'error' ? 'text-rose-500' : u.state === 'done' ? 'text-signal' : 'text-mute'}`}>{u.status}</p>
          </li>
        ))}
      </ul>
    </div>
  );
};
