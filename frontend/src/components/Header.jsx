import { useState, useEffect, useRef } from 'react';
import { importUrl, getUser, signOut, errorMessage,
         googleConfig, googleAccessToken, googleSession, googlePoll, googleImport } from '../api';

/* Google Photos: Google's own picker → we download only what the user selects */
const GooglePhotos = ({ onImported }) => {
  const [cfg, setCfg] = useState(null);
  const [step, setStep] = useState('idle');        // idle | auth | pick | importing
  const [error, setError] = useState(null);
  const sess = useRef(null);                        // { token, session_id, picker_uri }
  const timer = useRef(null);

  useEffect(() => {
    googleConfig().then(r => setCfg(r.data)).catch(() => setCfg({}));
    return () => clearInterval(timer.current);
  }, []);
  useEffect(() => { if (cfg?.client_id) googleAccessToken.preload?.(); }, [cfg]);

  const fail = (err, msg) => { clearInterval(timer.current); setStep('idle'); setError(err?.response ? errorMessage(err, msg) : (err?.message || msg)); };

  const start = async () => {
    setError(null); setStep('auth');
    try {
      const token = await googleAccessToken(cfg.client_id, cfg.scope);
      const { data } = await googleSession(token);
      sess.current = { token, ...data };
      setStep('pick');
    } catch (err) { fail(err, 'Google sign-in failed'); }
  };

  const openPicker = () => {
    window.open(sess.current.picker_uri, 'gphotos', 'width=1000,height=720');
    clearInterval(timer.current);
    timer.current = setInterval(async () => {
      try {
        const { data } = await googlePoll(sess.current.token, sess.current.session_id);
        if (!data.ready) return;
        clearInterval(timer.current);
        setStep('importing');
        const res = await googleImport(sess.current.token, sess.current.session_id);
        setStep('idle');
        onImported?.(res.data);
      } catch (err) { fail(err, 'Google Photos import failed'); }
    }, 3000);
  };

  if (!cfg) return null;
  if (!cfg.client_id) {
    return <p className="text-xs text-mute">Google Photos: add <code className="font-mono">GOOGLE_CLIENT_ID</code> to <code className="font-mono">.env</code> and restart the backend.</p>;
  }
  return (
    <div className="space-y-2">
      {step === 'idle' && (
        <button type="button" onClick={start}
                className="w-full h-9 rounded-lg border border-line bg-paper hover:border-signal text-ink text-sm font-semibold flex items-center justify-center gap-2 transition-colors">
          <svg className="w-4 h-4" viewBox="0 0 24 24"><path fill="#EA4335" d="M12 2a5 5 0 0 1 5 5v5H12z"/><path fill="#FBBC04" d="M22 12a5 5 0 0 1-5 5h-5v-5z"/><path fill="#34A853" d="M12 22a5 5 0 0 1-5-5v-5h5z"/><path fill="#4285F4" d="M2 12a5 5 0 0 1 5-5h5v5z"/></svg>
          Pick from Google Photos
        </button>
      )}
      {step === 'auth' && <p className="text-xs text-mute">Signing in with Google…</p>}
      {step === 'pick' && (
        <div className="space-y-1.5">
          <button type="button" onClick={openPicker} className="w-full h-9 rounded-lg bg-signal text-white text-sm font-semibold">Open Google Photos picker</button>
          <p className="text-xs text-mute">Select photos, press Done — they'll be indexed here automatically (up to 50).</p>
        </div>
      )}
      {step === 'importing' && <p className="text-xs text-signal">Downloading & indexing your photos… this can take a minute.</p>}
      {error && <p className="text-xs text-rose-600">{error}</p>}
    </div>
  );
};
import ThemeToggle from './ThemeToggle';

/* Dynamic data input: paste a link to a PDF / image / CSV / Word file */
const ImportUrl = ({ onImported }) => {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const { data } = await importUrl(url.trim());
      setOpen(false); setUrl('');
      onImported?.(data);
    } catch (err) {
      setError(errorMessage(err, 'Import failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative">
      <button onClick={() => setOpen(o => !o)} title="Import a file from a web link"
              className="h-10 px-3 rounded-xl border border-line bg-white hover:border-ink/30 text-ink-soft flex items-center gap-2 text-sm font-semibold transition-colors">
        <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" strokeLinecap="round" /></svg>
        <span className="hidden md:inline">Import</span>
      </button>
      {open && (
        <form onSubmit={submit} className="absolute right-0 top-12 w-[min(92vw,380px)] bg-white border border-line rounded-2xl shadow-xl p-4 space-y-3 rise">
          <p className="text-sm font-semibold text-ink">Import from a link or Google Photos</p>
          <input autoFocus required type="url" value={url} onChange={e => setUrl(e.target.value)} placeholder="https://example.com/report.pdf"
                 className="w-full h-10 px-3 rounded-lg border border-line bg-paper text-ink text-sm outline-none focus:border-signal" />
          <p className="text-xs text-mute">PDF, image, CSV or .docx — it is downloaded and indexed like an upload.</p>
          {error && <p className="text-xs text-rose-600">{error}</p>}
          <button disabled={busy} className="w-full h-9 rounded-lg bg-ink hover:bg-signal text-white text-sm font-semibold transition-colors disabled:opacity-60">
            {busy ? 'Downloading & indexing…' : 'Import'}
          </button>
          <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-wider text-faint"><span className="flex-1 h-px bg-line" />or<span className="flex-1 h-px bg-line" /></div>
          <GooglePhotos onImported={(r) => { setOpen(false); onImported?.(r); }} />
        </form>
      )}
    </div>
  );
};

const Stat = ({ value, label }) => (
  <span className="flex items-baseline gap-1.5">
    <span className="text-ink font-semibold tabular-nums">{value ?? 0}</span>
    <span className="text-faint">{label}</span>
  </span>
);

const Header = ({ stats, backendDown, onOpenLibrary, onPickFiles, onImported }) => (
  <header className="sticky top-0 z-40 bg-paper/80 backdrop-blur-md border-b border-line">
    <div className="max-w-[1400px] mx-auto px-4 md:px-8 h-16 flex items-center gap-4">
      <a href="/index.html" className="flex items-center gap-2.5 shrink-0 group" title="Back to the landing page">
        <span className={`w-2 h-2 rounded-full ${backendDown ? 'bg-rose-500' : 'bg-signal pulse-dot'}`}
              style={{ boxShadow: backendDown ? 'none' : '0 0 10px #0d9488' }} />
        <span className="font-display font-bold text-lg tracking-tight text-signal group-hover:text-ink transition-colors">
          NetVisSearch
        </span>
      </a>

      <div className="hidden lg:flex items-center gap-4 ml-4 pl-4 border-l border-line font-mono text-[11px] uppercase tracking-wider">
        <Stat value={stats.doc_count} label="files" />
        <span className="text-line">/</span>
        <Stat value={stats.entity_count} label="entities" />
      </div>

      <div className="ml-auto flex items-center gap-2">
        <ImportUrl onImported={onImported} />
        <button
          onClick={onOpenLibrary}
          className="h-10 pl-3.5 pr-3 rounded-xl border border-line bg-white hover:border-ink/30 hover:bg-slate-50 transition-colors flex items-center gap-2.5 text-sm font-semibold text-ink-soft"
        >
          <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 5h4v14H4zM10 5h4v14h-4zM16.5 5.5l3.8-1 3 13.5-3.8 1z" strokeLinejoin="round" /></svg>
          <span className="hidden sm:inline">Library</span>
          <span className="font-mono text-[11px] min-w-6 px-1.5 py-0.5 rounded-md bg-slate-100 text-mute tabular-nums">{stats.doc_count ?? 0}</span>
        </button>
        <button
          onClick={onPickFiles}
          className="h-10 px-4 rounded-xl bg-ink hover:bg-signal text-white transition-colors flex items-center gap-2 text-sm font-semibold shadow-sm"
        >
          <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="M12 5v14M5 12h14" strokeLinecap="round" /></svg>
          <span className="hidden sm:inline">Add files</span>
        </button>
        <ThemeToggle />
        <button onClick={signOut} title={`Signed in as ${getUser()?.email || ''} — sign out`}
                className="h-10 px-3 rounded-xl border border-line bg-white hover:border-rose-300 hover:text-rose-600 text-ink-soft flex items-center gap-2 text-sm font-semibold transition-colors">
          <span className="w-6 h-6 rounded-full bg-signal text-white text-[11px] font-bold flex items-center justify-center uppercase">{(getUser()?.email || '?')[0]}</span>
          <span className="hidden xl:inline">Sign out</span>
        </button>
      </div>
    </div>
  </header>
);

export default Header;
