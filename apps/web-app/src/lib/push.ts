/**
 * NF PWA-5: client-side push subscription helpers.
 *
 * Phase 1 ships subscription plumbing only — once VAPID keys are generated
 * and dropped into the conversations Lambda's env, the user can subscribe
 * here and the subscription persists in DDB. The server-side send-push
 * trigger (when an /ask completes) is phase 2.
 */
import { getIdToken } from './auth';

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? 'https://api.lupabr.magj.dev').replace(
  /\/$/,
  '',
);

export const pushSupported = (): boolean => {
  if (typeof window === 'undefined') return false;
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
};

/**
 * Try to fetch the application server's VAPID public key. Returns null when
 * the backend hasn't been configured yet (503 → "feature disabled" on the
 * server). The opt-in component uses this to decide whether to render.
 */
export async function fetchVapidPublicKey(): Promise<string | null> {
  try {
    const token = await getIdToken();
    if (!token) return null;
    const res = await fetch(`${API_BASE}/push/vapid-public-key`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { publicKey?: string };
    return body.publicKey ?? null;
  } catch {
    return null;
  }
}

function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const b64 = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(b64);
  const arr = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
  return arr;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let s = '';
  for (let i = 0; i < bytes.byteLength; i++) s += String.fromCharCode(bytes[i] as number);
  return window.btoa(s);
}

export type PushSubscriptionPayload = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
};

function toPayload(sub: PushSubscription): PushSubscriptionPayload {
  const p256dh = sub.getKey('p256dh');
  const auth = sub.getKey('auth');
  if (!p256dh || !auth) throw new Error('subscription missing keys');
  return {
    endpoint: sub.endpoint,
    keys: {
      p256dh: arrayBufferToBase64(p256dh),
      auth: arrayBufferToBase64(auth),
    },
  };
}

/**
 * Subscribe the current installation to push. Requires the SW to be active
 * (PWA-1 ships it) and Notification permission to be granted (caller asks
 * via Notification.requestPermission). Returns the subscription so the
 * caller can POST it to the backend.
 */
export async function subscribePush(vapidPublicKey: string): Promise<PushSubscriptionPayload> {
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
  });
  return toPayload(sub);
}

/**
 * Get the current subscription if one already exists for this installation.
 * Useful on app boot to know whether to render the opt-in UI.
 */
export async function currentSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}

export async function unsubscribePush(): Promise<string | null> {
  const sub = await currentSubscription();
  if (!sub) return null;
  const endpoint = sub.endpoint;
  await sub.unsubscribe();
  return endpoint;
}
