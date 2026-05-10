import { useEffect, useState } from 'react';

/**
 * NF PWA-2: status banner shown above the chat.
 *
 * - Offline: explains that previously-loaded conversations are still
 *   readable from the IDB cache and that new questions will be queued.
 * - Online + outbox non-empty (phase 2): briefly surfaces that the
 *   queued asks are draining, so the user understands the brief delay
 *   before the queued placeholders fill in.
 */
export function OfflineBanner({ queuedCount = 0 }: { queuedCount?: number }) {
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

  if (!offline && queuedCount === 0) return null;

  if (offline) {
    return (
      <output aria-live="polite" className="offline-banner">
        <span className="offline-dot" aria-hidden="true" />
        Você está offline. Conversas anteriores ficam visíveis;{' '}
        {queuedCount > 0
          ? `${queuedCount} pergunta${queuedCount > 1 ? 's' : ''} em fila — `
          : 'novas perguntas '}
        sai{queuedCount > 0 ? 'em' : ''} quando a conexão voltar.
      </output>
    );
  }

  return (
    <output aria-live="polite" className="offline-banner offline-banner-syncing">
      <span className="offline-dot" aria-hidden="true" />
      Sincronizando {queuedCount} pergunta{queuedCount > 1 ? 's' : ''} em fila…
    </output>
  );
}
