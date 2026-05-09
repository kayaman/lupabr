import { useRegisterSW } from 'virtual:pwa-register/react';

/**
 * NF PWA-1: when the Workbox service worker detects a new build, surface
 * a brand-spec toast inviting the user to apply the update. We use
 * `registerType: 'prompt'` so the new SW waits in `installing` state
 * until the user accepts; that keeps mid-conversation refreshes from
 * vaporizing the chat composer's draft.
 */
export function UpdateToast() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisterError(error) {
      // Surfaces in dev if the SW fails to register (often: served from a
      // non-secure origin or path mismatch). Production users never see this.
      console.warn('[pwa] sw register error', error);
    },
  });

  if (!needRefresh) return null;

  return (
    <output aria-live="polite" className="update-toast">
      <span className="update-toast-text">Nova versão da Lupa disponível.</span>
      <div className="update-toast-actions">
        <button
          type="button"
          className="update-toast-primary"
          onClick={() => void updateServiceWorker(true)}
        >
          Atualizar
        </button>
        <button
          type="button"
          className="update-toast-dismiss"
          onClick={() => setNeedRefresh(false)}
          aria-label="Dispensar"
        >
          ×
        </button>
      </div>
    </output>
  );
}
