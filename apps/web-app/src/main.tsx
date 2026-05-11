import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App';
import { PublicConversation } from './components/PublicConversation';
import './styles/app.css';
import '@design-system/colors_and_type.css';

const container = document.getElementById('root');
if (!container) throw new Error('Root container missing in index.html');

// NF-F-4 phase 2 (spec §5/§6): a URL with `?t=<token>` is the public share
// viewer. We branch *above* <App /> so the auth boot / sidebar / push / SW
// plumbing inside App never runs for an unauthenticated reader. The token
// is the only auth credential — :id in the path is human-readability only.
const initialToken = (() => {
  if (typeof window === 'undefined') return null;
  const t = new URLSearchParams(window.location.search).get('t');
  if (!t) return null;
  // Match the backend's plausibility check: SHARE-<YYYY>-W<WW>-<22 base32>.
  if (!/^SHARE-\d{4}-W\d{2}-[0-9A-HJKMNP-TV-Z]{22}$/.test(t)) return null;
  return t;
})();

createRoot(container).render(
  <StrictMode>
    {initialToken ? (
      <PublicConversation token={initialToken} />
    ) : (
      <BrowserRouter>
        <App />
      </BrowserRouter>
    )}
  </StrictMode>,
);
