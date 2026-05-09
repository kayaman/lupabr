import { useEffect, useState } from 'react';

/**
 * NF PWA-2: tiny banner that appears when the browser reports offline.
 * Doesn't block the UI; just sets expectations so the user knows why
 * /ask might fail, and that previously-loaded conversations are still
 * readable from the IDB cache.
 */
export function OfflineBanner() {
  const [offline, setOffline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? !navigator.onLine : false,
  );

  useEffect(() => {
    const onChange = () => setOffline(!navigator.onLine);
    window.addEventListener('online', onChange);
    window.addEventListener('offline', onChange);
    return () => {
      window.removeEventListener('online', onChange);
      window.removeEventListener('offline', onChange);
    };
  }, []);

  if (!offline) return null;

  return (
    <output aria-live="polite" className="offline-banner">
      <span className="offline-dot" aria-hidden="true" />
      Você está offline. Conversas anteriores ficam visíveis; novas perguntas aguardam a conexão
      voltar.
    </output>
  );
}
