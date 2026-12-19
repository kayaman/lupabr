import type { AnswerBlock, Source } from '../types';
import { getIdToken } from './auth';

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? 'https://api.lupabr.magj.dev').replace(
  /\/$/,
  '',
);

/**
 * V-2: thrown when the API returns 401. The caller should prompt the user to
 * re-authenticate and preserve any in-progress work (e.g., composer draft).
 */
export class AuthExpiredError extends Error {
  constructor() {
    super('Sessão expirada');
    this.name = 'AuthExpiredError';
  }
}

/**
 * Thrown when the API returns 429 (daily quota exceeded). Includes seconds
 * until the next midnight in the user's timezone.
 */
export class QuotaExceededError extends Error {
  readonly retryAfterSeconds: number;
  readonly serverMessage: string;
  constructor(retryAfterSeconds: number, serverMessage: string) {
    super('Limite diário atingido');
    this.name = 'QuotaExceededError';
    this.retryAfterSeconds = retryAfterSeconds;
    this.serverMessage = serverMessage;
  }
}

export type AskRequest = {
  conversationId?: string;
  question: string;
};

/**
 * Today's token budget. `used`/`limit` are weighted token units (input +
 * 4x output); `limit` is null for accounts with no limit. Resets at midnight
 * BRT (`resetsAt`, ISO).
 */
export type UsageSnapshot = { used: number; limit: number | null; resetsAt: string };

export type AskResponse = {
  conversationId: string;
  blocks: AnswerBlock[];
  sources: Source[];
  asOf: string;
  followUps?: string[];
  // NF-A-3
  lede?: string;
  /** Budget right after this answer. */
  usage?: UsageSnapshot;
};

export type ConversationListItem = {
  id: string;
  label: string;
  updatedAt: string;
  starred?: boolean;
  collection?: string;
};

async function authedFetch(path: string, init?: RequestInit): Promise<Response> {
  const token = await getIdToken();
  const headers = new Headers(init?.headers);
  headers.set('Content-Type', 'application/json');
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const res = await fetch(`${API_BASE}${path}`, { ...init, headers });
  if (res.status === 401) {
    throw new AuthExpiredError();
  }
  if (res.status === 429) {
    const body = await res.json().catch(() => ({ message: '' }));
    const retryAfter = Number.parseInt(res.headers.get('Retry-After') ?? '0', 10) || 0;
    throw new QuotaExceededError(retryAfter, String(body.message ?? ''));
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({ message: 'Erro inesperado' }));
    throw new Error(String(body.message ?? `API ${res.status}`));
  }
  return res;
}

export async function ask(req: AskRequest): Promise<AskResponse> {
  // III-6: stable per-question idempotency key so a client retry returns the
  // original result instead of charging twice.
  const idempotencyKey =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const res = await authedFetch('/ask', {
    method: 'POST',
    body: JSON.stringify(req),
    headers: { 'Idempotency-Key': idempotencyKey },
  });
  // 200: answered from the idempotency cache. 202: the answer runs as a
  // background job (it can outlast API Gateway's 30s limit), so poll it.
  if (res.status !== 202) return (await res.json()) as AskResponse;
  return await pollAskJob(idempotencyKey);
}

/** Give up a little after the server's own job deadline (150s). */
const ASK_POLL_DEADLINE_MS = 170_000;

type AskJobBody = AskResponse | { status: 'pending' } | { status: 'failed'; message?: string };

async function pollAskJob(jobId: string): Promise<AskResponse> {
  const deadline = Date.now() + ASK_POLL_DEADLINE_MS;
  // Most answers land in 5-25s: poll quickly at first, then back off.
  let delay = 1_000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, delay));
    delay = Math.min(delay * 1.5, 4_000);
    const res = await authedFetch(`/ask/${encodeURIComponent(jobId)}`);
    if (res.status === 202) continue;
    const body = (await res.json()) as AskJobBody;
    if ('status' in body && body.status === 'failed') {
      throw new Error(body.message || 'Não foi possível concluir a resposta.');
    }
    if ('status' in body && body.status === 'pending') continue;
    return body as AskResponse;
  }
  throw new Error('A resposta está demorando mais que o esperado. Tente novamente em instantes.');
}

export async function getUsage(): Promise<UsageSnapshot> {
  const res = await authedFetch('/usage');
  return (await res.json()) as UsageSnapshot;
}

export async function listConversations(): Promise<ConversationListItem[]> {
  const res = await authedFetch('/conversations');
  return (await res.json()) as ConversationListItem[];
}

/**
 * Hydration payload for a single conversation. Used by the sidebar →
 * /c/:id route to rebuild the chat surface from server state. Backend
 * stores assistant turns as JSON-stringified FinalAnswer; this client
 * leaves the parsing to the caller (App.tsx) because it owns the
 * ChatTurn type shape.
 */
export type ConversationDetail = {
  id: string;
  label: string;
  updatedAt: string;
  messages: { role: 'user' | 'assistant'; content: string; createdAt: string }[];
  cursor?: string | null;
};

export async function getConversation(id: string): Promise<ConversationDetail> {
  const res = await authedFetch(`/conversations/${encodeURIComponent(id)}`);
  return (await res.json()) as ConversationDetail;
}

export async function deleteConversation(id: string): Promise<void> {
  await authedFetch(`/conversations/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

/** NF-G-1: toggle the star flag on a conversation. */
export async function setConversationStarred(id: string, starred: boolean): Promise<void> {
  await authedFetch(`/conversations/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ starred }),
  });
}

/**
 * NF-G-1 phase 2: assign a conversation to a named collection bucket, or
 * pass null to remove it from any bucket. The backend validates the name
 * shape (1–40 chars after trim).
 */
export async function setConversationCollection(
  id: string,
  collection: string | null,
): Promise<void> {
  await authedFetch(`/conversations/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ collection }),
  });
}

/**
 * NF-F-2: persist thumbs feedback for a specific assistant turn.
 * `kind: null` removes the previous vote (toggle-off).
 */
export async function postFeedback(args: {
  conversationId: string;
  turnIndex: number;
  kind: 'up' | 'down' | null;
}): Promise<void> {
  await authedFetch(`/conversations/${encodeURIComponent(args.conversationId)}/feedback`, {
    method: 'POST',
    body: JSON.stringify({ turnIndex: args.turnIndex, kind: args.kind }),
  });
}

/**
 * NF PWA-5: register a Push subscription with the backend.
 */
export async function postPushSubscription(payload: {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}): Promise<void> {
  await authedFetch('/push/subscribe', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function deletePushSubscription(endpoint: string): Promise<void> {
  await authedFetch('/push/subscribe', {
    method: 'DELETE',
    body: JSON.stringify({ endpoint }),
  });
}

/**
 * NF-C-3: rewrite an answer in plain language for a teenager. Same daily
 * quota cost as a normal /ask call. Returns the simplified blocks; the
 * frontend caches the result locally so the toggle is instant on retap.
 */
export type SimplifyResponse = {
  blocks: AnswerBlock[];
  sources: Source[];
  followUps?: string[];
  lede?: string;
  usage?: UsageSnapshot;
};

export async function simplifyAnswer(input: {
  blocks: AnswerBlock[];
  sources: Source[];
  followUps?: string[];
  lede?: string;
}): Promise<SimplifyResponse> {
  const res = await authedFetch('/ask/simplify', {
    method: 'POST',
    body: JSON.stringify({
      blocks: input.blocks,
      sources: input.sources,
      ...(input.followUps ? { follow_ups: input.followUps } : {}),
      ...(input.lede ? { lede: input.lede } : {}),
    }),
  });
  return (await res.json()) as SimplifyResponse;
}

/**
 * NF-F-4 phase 2: public-share-link API surface.
 *
 * Mint / revoke are owner-only (JWT-protected). `fetchPublicShare` hits the
 * dedicated public Lambda and runs without credentials — used by the read-only
 * /c/:id?t=<token> viewer. The shapes mirror the handler responses in
 * backend/src/handlers/conversations.ts and backend/src/handlers/share.ts.
 */
export type MintShareResponse = {
  token: string;
  url: string;
  expiresAt: number;
};

export async function mintShare(conversationId: string): Promise<MintShareResponse> {
  const res = await authedFetch(`/conversations/${encodeURIComponent(conversationId)}/share`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
  return (await res.json()) as MintShareResponse;
}

export async function revokeShare(conversationId: string, token: string): Promise<void> {
  await authedFetch(
    `/conversations/${encodeURIComponent(conversationId)}/share/${encodeURIComponent(token)}`,
    { method: 'DELETE' },
  );
}

export type OwnerShareItem = {
  token: string;
  conversationId: string;
  conversationLabel: string;
  createdAt: string;
  expiresAt: number;
  url: string;
};

export async function listShares(): Promise<OwnerShareItem[]> {
  try {
    const res = await authedFetch('/shares');
    return (await res.json()) as OwnerShareItem[];
  } catch (e) {
    // Feature-flagged off → backend returns 503. Treat as "no shares" rather
    // than surfacing an error in the sidebar.
    if (e instanceof Error && /503|feature_unavailable/.test(e.message)) return [];
    throw e;
  }
}

export type PublicShareResponse = {
  conversation: { id: string; label: string };
  turns: { role: 'user' | 'assistant'; content: string; createdAt: string }[];
  asOf: string;
  ownerLabel: string;
};

export type PublicShareError = 'not_found' | 'gone' | 'feature_disabled';

export class PublicShareNotAvailable extends Error {
  readonly reason: PublicShareError;
  constructor(reason: PublicShareError) {
    super(reason);
    this.name = 'PublicShareNotAvailable';
    this.reason = reason;
  }
}

export async function fetchPublicShare(token: string): Promise<PublicShareResponse> {
  const res = await fetch(`${API_BASE}/share/${encodeURIComponent(token)}`, {
    credentials: 'omit',
  });
  if (res.status === 404) throw new PublicShareNotAvailable('not_found');
  if (res.status === 410) throw new PublicShareNotAvailable('gone');
  if (res.status === 503) throw new PublicShareNotAvailable('feature_disabled');
  if (!res.ok) throw new Error(`share ${res.status}`);
  return (await res.json()) as PublicShareResponse;
}

/**
 * NF-D-1: public, unauthenticated fetch of trending topics. 5-minute client cache.
 */
export type TrendingItem = { slug: string; count: number; label: string };

let trendingCache: { at: number; items: TrendingItem[] } | null = null;
const TRENDING_TTL_MS = 5 * 60 * 1000;

export async function getTrending(): Promise<TrendingItem[]> {
  if (trendingCache && Date.now() - trendingCache.at < TRENDING_TTL_MS) {
    return trendingCache.items;
  }
  try {
    const res = await fetch(`${API_BASE}/trending`, { credentials: 'omit' });
    if (!res.ok) return [];
    const items = (await res.json()) as TrendingItem[];
    trendingCache = { at: Date.now(), items };
    return items;
  } catch {
    return [];
  }
}
