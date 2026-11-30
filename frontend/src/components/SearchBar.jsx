import { useEffect, useRef } from 'react';
import { TYPES } from '../lib/format';

const SCOPES = [{ key: 'all', label: 'Everything' }, ...Object.values(TYPES).map(t => ({ key: t.key, label: t.label, color: t.color }))];

const SearchBar = ({ query, setQuery, onSubmit, loading, scope, setScope, counts, suggestions, onSuggestion }) => {
  const inputRef = useRef(null);

  // "/" focuses the search box from anywhere
  useEffect(() => {
    const onKey = (e) => {
      const tag = document.activeElement?.tagName;
      if (e.key === '/' && tag !== 'INPUT' && tag !== 'TEXTAREA') {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <section className="rise">
      <div className="flex items-end justify-between gap-4 mb-4">
        <h1 className="display text-2xl sm:text-3xl leading-none text-ink">
          Ask your files<span className="text-signal">.</span>
        </h1>
        <p className="hidden sm:block font-mono text-[10px] uppercase tracking-[0.2em] text-faint">Semantic search · text + images</p>
      </div>

      <form onSubmit={onSubmit} className="relative">
        <div className="group flex items-center bg-white rounded-2xl border border-line shadow-[0_1px_0_#e2e8f0,0_12px_32px_-18px_rgb(15_23_42/0.25)] focus-within:border-signal focus-within:ring-4 focus-within:ring-teal-500/10 transition-all">
          <svg className="w-5 h-5 ml-5 text-faint group-focus-within:text-signal shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" strokeLinecap="round" /></svg>
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Describe what you're looking for — “discharge summary from April”, “sales by region”…"
            className="flex-1 min-w-0 bg-transparent px-4 py-3.5 sm:py-4 text-base sm:text-lg outline-none text-ink placeholder:text-faint"
            aria-label="Search your documents"
          />
          <kbd className="hidden md:block mr-3 font-mono text-[11px] text-faint border border-line rounded-md px-1.5 py-0.5">/</kbd>
          <button
            type="submit"
            disabled={loading || !query.trim()}
            className="m-1.5 h-11 px-5 sm:px-7 rounded-xl bg-signal hover:bg-teal-700 disabled:bg-slate-200 disabled:text-slate-400 text-white font-display font-bold uppercase tracking-tight text-sm sm:text-base transition-colors flex items-center gap-2"
          >
            {loading && <span className="w-4 h-4 rounded-full border-2 border-white/40 border-t-white animate-spin" />}
            {loading ? 'Searching' : 'Search'}
          </button>
        </div>
      </form>

      <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {SCOPES.map(s => {
          const active = scope === s.key;
          const n = s.key === 'all' ? counts.all : counts[s.key];
          return (
            <button
              key={s.key}
              type="button"
              onClick={() => setScope(s.key)}
              className={`h-8 px-3 rounded-full border text-xs font-semibold flex items-center gap-2 transition-colors ${
                active ? 'bg-ink border-ink text-white' : 'bg-white border-line text-ink-soft hover:border-ink/30'
              }`}
            >
              {s.color && <span className="w-2 h-2 rounded-full" style={{ background: s.color }} />}
              {s.label}
              <span className={`font-mono text-[10px] ${active ? 'text-white/60' : 'text-faint'}`}>{n ?? 0}</span>
            </button>
          );
        })}
      </div>

      {suggestions.length > 0 && (
        <div className="hidden md:flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm lg:ml-auto">
          <span className="font-mono text-[10px] uppercase tracking-widest text-faint">try</span>
          {suggestions.map(sug => (
            <button key={sug} type="button" onClick={() => onSuggestion(sug)}
              className="text-ink-soft hover:text-signal underline decoration-line decoration-2 underline-offset-4 hover:decoration-signal transition-colors">
              {sug}
            </button>
          ))}
        </div>
      )}
      </div>
    </section>
  );
};

export default SearchBar;
