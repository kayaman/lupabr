import webpush, { type WebPushError } from 'web-push';
import { listPushSubscriptionsByUser, removePushSubscription } from './ddb';
import type { Logger } from './log';
import { getVapidPrivateKey } from './secrets';

/**
 * NF PWA-5 phase 2: send a Web Push notification to every subscription a
 * user has registered. Fans out across devices, deletes 410-Gone /
 * 404-Not-Found subscriptions automatically, and never throws — the caller
 * (ask Lambda) treats this as fire-and-forget so a flaky push provider can
 * never delay a chat response.
 *
 * Activation gate: `VAPID_PUBLIC_KEY` env var **and** the private key from
 * `VAPID_PRIVATE_SECRET_ID` Secrets Manager entry. Either missing → no-op.
 * That keeps the feature dark in any environment where the operator
 * hasn't generated a keypair yet.
 *
 * Why not Background Sync queue or SQS: this is best-effort, ephemeral,
 * and the user-facing answer is already in DDB. Re-driving on failure
 * isn't worth the operational surface for a notification.
 */
export type PushPayload = {
  /** notification title; SW falls back to "Lupa Brasil" if absent */
  title?: string;
  /** notification body — single short sentence is best */
  body?: string;
  /**
   * Click target. Relative path inside the app (e.g.
   * `/c/{conversationId}`). The SW resolves it against the page origin.
   */
  url?: string;
};

let configured = false;
let configuredKey: string | null = null;

async function ensureConfigured(): Promise<boolean> {
  const publicKey = process.env.VAPID_PUBLIC_KEY ?? '';
  const subject = process.env.VAPID_SUBJECT ?? 'mailto:m@rco.sh';
  if (!publicKey) return false;
  // setVapidDetails caches synchronously inside web-push; we only need to
  // call it again when the secret rotates (tracked via configuredKey).
  const privateKey = await getVapidPrivateKey();
  if (!privateKey) return false;
  if (configured && configuredKey === privateKey) return true;
  webpush.setVapidDetails(subject, publicKey, privateKey);
  configured = true;
  configuredKey = privateKey;
  return true;
}

export async function sendPushToUser(
  userSub: string,
  payload: PushPayload,
  log: Logger,
): Promise<void> {
  try {
    const ok = await ensureConfigured();
    if (!ok) return;
    const subs = await listPushSubscriptionsByUser(userSub);
    if (subs.length === 0) return;
    const body = JSON.stringify(payload);
    await Promise.all(
      subs.map(async (s) => {
        try {
          await webpush.sendNotification(
            { endpoint: s.endpoint, keys: s.keys },
            body,
            // 4h TTL is plenty for "your answer is ready" — older than that
            // and the user has likely moved on.
            { TTL: 4 * 3600 },
          );
        } catch (e) {
          const err = e as WebPushError;
          // 410 Gone (subscription expired) and 404 Not Found are the
          // canonical signals to drop the row. Other failures (network,
          // 5xx from the push service) leave the row alone for the next
          // ask to retry.
          if (err?.statusCode === 410 || err?.statusCode === 404) {
            await removePushSubscription(userSub, s.endpoint);
            log.info('push subscription pruned (gone)', { statusCode: err.statusCode });
          } else {
            log.warn('push send failed', { statusCode: err?.statusCode, error: err?.message });
          }
        }
      }),
    );
  } catch (e) {
    // Belt-and-suspenders: never let push errors leak into the caller.
    log.warn('push fanout failed', { error: e });
  }
}
