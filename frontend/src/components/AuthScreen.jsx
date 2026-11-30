import { useState } from 'react';
import { login, signup, errorMessage } from '../api';
import ThemeToggle from './ThemeToggle';

const AuthScreen = ({ onAuthed }) => {
  const [mode, setMode] = useState('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const user = await (mode === 'login' ? login : signup)(email, password);
      onAuthed(user);
    } catch (err) {
      setError(errorMessage(err, mode === 'login' ? 'Sign in failed' : 'Could not create the account'));
    } finally {
      setBusy(false);
    }
  };

  const input = 'w-full h-11 px-3.5 rounded-xl border border-line bg-white text-ink placeholder:text-faint outline-none focus:border-signal focus:ring-4 focus:ring-teal-500/15 transition';

  return (
    <div className="min-h-screen dot-field flex items-center justify-center px-4 py-10">
      <div className="absolute top-4 right-4"><ThemeToggle /></div>
      <div className="w-full max-w-sm rise">
        <a href="/index.html" className="flex items-center gap-2.5 justify-center mb-8">
          <span className="w-2 h-2 rounded-full bg-signal pulse-dot" style={{ boxShadow: '0 0 10px #0d9488' }} />
          <span className="font-display font-bold text-xl tracking-tight text-signal">NetVisSearch</span>
        </a>
        <form onSubmit={submit} className="bg-white border border-line rounded-2xl p-6 shadow-sm space-y-4">
          <div>
            <h1 className="font-display font-bold text-2xl text-ink">{mode === 'login' ? 'Sign in' : 'Create account'}</h1>
            <p className="text-sm text-mute mt-1">Your library is private — only you can search or open your files.</p>
          </div>
          <label className="block space-y-1.5">
            <span className="font-mono text-[11px] uppercase tracking-wider text-mute">Email</span>
            <input className={input} type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com" />
          </label>
          <label className="block space-y-1.5">
            <span className="font-mono text-[11px] uppercase tracking-wider text-mute">Password</span>
            <input className={input} type="password" required minLength={8} value={password} onChange={e => setPassword(e.target.value)}
                   autoComplete={mode === 'login' ? 'current-password' : 'new-password'} placeholder="At least 8 characters" />
          </label>
          {error && <p className="text-sm text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">{error}</p>}
          <button disabled={busy} className="w-full h-11 rounded-xl bg-ink hover:bg-signal text-white font-semibold transition-colors disabled:opacity-60">
            {busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}
          </button>
          <p className="text-sm text-mute text-center">
            {mode === 'login' ? 'New here?' : 'Already have an account?'}{' '}
            <button type="button" onClick={() => { setMode(mode === 'login' ? 'signup' : 'login'); setError(null); }}
                    className="text-signal font-semibold hover:underline">
              {mode === 'login' ? 'Create an account' : 'Sign in'}
            </button>
          </p>
        </form>
        <p className="text-center font-mono text-[10px] uppercase tracking-wider text-faint mt-5">JWT secured · passwords hashed with scrypt</p>
      </div>
    </div>
  );
};

export default AuthScreen;
