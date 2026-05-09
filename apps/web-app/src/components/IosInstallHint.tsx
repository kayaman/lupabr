import { useEffect, useState } from 'react';

const DISMISS_KEY = 'lupabr.ios-install-hint.dismissed';

/**
 * NF PWA-8: iOS Safari has no `beforeinstallprompt` event and no native
 * "Install app" affordance — the user has to know about Share → Add to
 * Home Screen. We surface a small one-time card explaining the flow,
 * shown only when:
 *   - the UA is iOS Safari (not Chrome iOS, which can't install PWAs at all)
 *   - the app isn't already running standalone
 *   - the user hasn't dismissed the hint before (sticky-once)
 */
function isIosSafari(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  // iOS = iPhone/iPad/iPod. Exclude in-app webviews (FBAN/FBAV/Instagram) and
  // non-Safari browsers (CriOS = Chrome iOS, FxiOS = Firefox iOS).
  const ios = /iPhone|iPad|iPod/.test(ua) && !/FBAN|FBAV|Instagram|CriOS|FxiOS|EdgiOS/.test(ua);
  if (!ios) return false;
  // Safari proper has "Safari" in UA AND not "CriOS"/"FxiOS" (already
  // excluded above).
  return /Safari/.test(ua);
}

function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  // biome-ignore lint/suspicious/noExplicitAny: navigator.standalone is iOS-specific
  const nav = navigator as any;
  return !!nav.standalone || window.matchMedia('(display-mode: standalone)').matches;
}

export function IosInstallHint() {
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (!isIosSafari() || isStandalone()) return;
    if (localStorage.getItem(DISMISS_KEY) === '1') return;
    // Defer the show by ~3s so it doesn't compete with the user's first
    // glance at the answer surface.
    const t = window.setTimeout(() => setShow(true), 3000);
    return () => window.clearTimeout(t);
  }, []);

  if (!show) return null;

  const dismiss = () => {
    localStorage.setItem(DISMISS_KEY, '1');
    setShow(false);
  };

  return (
    <dialog open className="ios-install-hint" aria-label="Adicionar Lupa à tela inicial">
      <div className="ios-install-hint-body">
        <strong>Adicione Lupa à tela inicial</strong>
        <p>
          Toque em{' '}
          <span className="ios-share-icon" aria-hidden="true">
            ⎋
          </span>{' '}
          Compartilhar e escolha <strong>Adicionar à Tela de Início</strong>. Lupa abre como app,
          sem barra do navegador.
        </p>
      </div>
      <button
        type="button"
        className="ios-install-hint-dismiss"
        onClick={dismiss}
        aria-label="Dispensar"
      >
        ×
      </button>
    </dialog>
  );
}
