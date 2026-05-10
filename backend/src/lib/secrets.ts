import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';

const client = new SecretsManagerClient({});

/**
 * III-7: TTL'd in-memory cache. Rotations propagate within `ttlMs` to running
 * Lambda warm containers; a 401 from upstream invalidates the entry immediately.
 */
const TTL_MS = Number.parseInt(process.env.SECRETS_CACHE_TTL_MS ?? '3600000', 10); // 1h

type CacheEntry = { value: string; fetchedAt: number };

const cache = new Map<string, CacheEntry>();

function freshEnough(entry: CacheEntry): boolean {
  return Date.now() - entry.fetchedAt < TTL_MS;
}

async function getSecretString(secretId: string): Promise<string> {
  const cached = cache.get(secretId);
  if (cached && freshEnough(cached)) return cached.value;

  const res = await client.send(new GetSecretValueCommand({ SecretId: secretId }));
  if (!res.SecretString) throw new Error(`Secret ${secretId} has no SecretString`);

  let value = res.SecretString.trim();
  if (value.startsWith('{')) {
    try {
      const obj = JSON.parse(value) as Record<string, unknown>;
      if (typeof obj.value === 'string') {
        value = obj.value;
      } else {
        const firstString = Object.values(obj).find((v): v is string => typeof v === 'string');
        if (firstString) value = firstString;
      }
    } catch {
      // not JSON; fall through with the raw string
    }
  }
  cache.set(secretId, { value, fetchedAt: Date.now() });
  return value;
}

/**
 * III-7: invalidate one or all entries. Call this on upstream 401 to force a
 * refetch on the next invocation.
 */
export function invalidateSecretsCache(secretId?: string): void {
  if (secretId) cache.delete(secretId);
  else cache.clear();
}

export async function getApiKeys(): Promise<{
  anthropicApiKey: string;
  portalApiKey: string;
}> {
  const anthropicId = process.env.ANTHROPIC_SECRET_ID ?? 'magj/anthropic-api-key';
  const portalId = process.env.PORTAL_SECRET_ID ?? 'PORTAL_TRANSPARENCIA_TOKEN';
  const [anthropicApiKey, portalApiKey] = await Promise.all([
    getSecretString(anthropicId),
    getSecretString(portalId),
  ]);
  return { anthropicApiKey, portalApiKey };
}

/**
 * NF PWA-5 phase 2: VAPID private key for the push sender. Returns null
 * when `VAPID_PRIVATE_SECRET_ID` is unset, which is the default until an
 * operator runs `web-push generate-vapid-keys` and publishes the result
 * (see infra/RUNBOOK.md). The push code path no-ops in that case.
 */
export async function getVapidPrivateKey(): Promise<string | null> {
  const id = process.env.VAPID_PRIVATE_SECRET_ID;
  if (!id) return null;
  return await getSecretString(id);
}
