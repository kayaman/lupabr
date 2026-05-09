import { useEffect, useState } from 'react';
import { deletePushSubscription, postPushSubscription } from '../lib/api';
import {
  currentSubscription,
  fetchVapidPublicKey,
  pushSupported,
  subscribePush,
  unsubscribePush,
} from '../lib/push';

const DISMISS_KEY = 'lupabr.push-opt-in.dismissed';

/**
 * NF PWA-5: minimal opt-in card. Renders only when:
 *  - the browser supports Service Worker + PushManager + Notification
 *  - the backend has a VAPID public key configured (GET succeeds)
 *  - the user hasn't already subscribed
 *  - the user hasn't dismissed the card
 */
export function PushOptIn() {
  const [vapidKey, setVapidKey] = useState<string | null>(null);
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (!pushSupported()) return;
    if (localStorage.getItem(DISMISS_KEY) === '1') return;
    void (async () => {
      const existing = await currentSubscription();
      if (existing) return; // already subscribed
      const key = await fetchVapidPublicKey();
      if (cancelled || !key) return;
      setVapidKey(key);
      setShow(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (!show || !vapidKey) return null;

  const dismiss = (sticky: boolean) => {
    if (sticky) localStorage.setItem(DISMISS_KEY, '1');
    setShow(false);
  };

  const onAllow = async () => {
    setBusy(true);
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        dismiss(true);
        return;
      }
      const sub = await subscribePush(vapidKey);
      await postPushSubscription(sub);
      dismiss(true);
    } catch {
      // Best-effort: clean up the local subscription if the backend POST failed.
      const ep = await unsubscribePush();
      if (ep) await deletePushSubscription(ep).catch(() => {});
      dismiss(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog open className="push-opt-in" aria-label="Receber notificações">
      <div className="push-opt-in-body">
        <strong>Avisar quando a resposta estiver pronta</strong>
        <p>
          Permita notificações para que Lupa avise você no celular ou desktop quando uma pergunta
          longa terminar — útil quando o assistente faz várias consultas ao Portal.
        </p>
      </div>
      <div className="push-opt-in-actions">
        <button type="button" className="push-opt-in-primary" onClick={onAllow} disabled={busy}>
          {busy ? 'Permitindo…' : 'Permitir'}
        </button>
        <button type="button" className="push-opt-in-dismiss" onClick={() => dismiss(true)}>
          Agora não
        </button>
      </div>
    </dialog>
  );
}
