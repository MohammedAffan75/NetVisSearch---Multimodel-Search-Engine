import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import AuthScreen from './components/AuthScreen.jsx'
import { getToken, getUser } from './api'

// Show the sign-in screen until we have a security token
function Root() {
  const [user, setUser] = useState(() => (getToken() ? getUser() : null));
  useEffect(() => {
    const out = () => setUser(null);
    window.addEventListener('nv:logout', out);
    return () => window.removeEventListener('nv:logout', out);
  }, []);
  return user ? <App key={user.id} /> : <AuthScreen onAuthed={setUser} />;
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <Root />
  </StrictMode>,
)
