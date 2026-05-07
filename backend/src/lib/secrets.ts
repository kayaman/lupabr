import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';

const client = new SecretsManagerClient({});

const cache = new Map<string, string>();

/**
 * Fetch a secret value as a plain string. The secret may be stored as either:
 *   - a raw plaintext token, or
 *   - a JSON object — in which case the first string-valued key is returned (or `value` if present).
 *
 * Cached in module scope so subsequent invocations within the same Lambda warm container
 * skip the SecretsManager call entirely.
 */
async function getSecretString(secretId: string): Promise<string> {
  const cached = cache.get(secretId);
  if (cached) return cached;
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
  cache.set(secretId, value);
  return value;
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
