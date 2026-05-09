/**
 * NF PWA-2 phase 1: tiny IndexedDB wrapper for offline conversation reads.
 *
 * Why raw IDB instead of Dexie: keeps the bundle lean (~150 LoC vs adding
 * ~30 KB of dep). The API surface we need is small enough that the
 * abstraction cost would exceed the value.
 *
 * Schema (DB `lupabr-offline`, version 1):
 *   - `conversations`  keyPath `id` — list payload from GET /conversations
 *   - `messages`       keyPath `[conversationId, index]` — assistant turns
 *                      indexed by conversation + ordering position
 *   - `meta`           keyPath `key` — sessionStorage-ish kv for last-sync
 *                      timestamps etc
 *
 * Phase 2 will add Background Sync for queued questions, source-page
 * caching, and reconciliation against the server on reconnect.
 */

import type { AnswerBlock, ConversationSummary, Source } from '../types';

const DB_NAME = 'lupabr-offline';
const DB_VERSION = 1;

const STORE_CONVERSATIONS = 'conversations';
const STORE_MESSAGES = 'messages';
const STORE_META = 'meta';

export type CachedTurn =
  | { conversationId: string; index: number; role: 'user'; text: string }
  | {
      conversationId: string;
      index: number;
      role: 'assistant';
      blocks: AnswerBlock[];
      sources: Source[];
      asOf: string;
      lede?: string;
      followUps?: string[];
    };

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB not available'));
  }
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_CONVERSATIONS)) {
        db.createObjectStore(STORE_CONVERSATIONS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_MESSAGES)) {
        db.createObjectStore(STORE_MESSAGES, { keyPath: ['conversationId', 'index'] });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx(
  storeNames: string | string[],
  mode: IDBTransactionMode,
): Promise<{ tx: IDBTransaction; stores: Record<string, IDBObjectStore> }> {
  return openDb().then((db) => {
    const transaction = db.transaction(storeNames, mode);
    const names = Array.isArray(storeNames) ? storeNames : [storeNames];
    const stores: Record<string, IDBObjectStore> = {};
    for (const name of names) stores[name] = transaction.objectStore(name);
    return { tx: transaction, stores };
  });
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/**
 * Cache the conversation list returned by GET /conversations. Replaces the
 * full set so a deletion on the server is reflected on the next read.
 */
export async function cacheConversationList(items: ConversationSummary[]): Promise<void> {
  try {
    const { tx: t, stores } = await tx(STORE_CONVERSATIONS, 'readwrite');
    const store = stores[STORE_CONVERSATIONS]!;
    store.clear();
    for (const item of items) store.put(item);
    await new Promise<void>((resolve, reject) => {
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    });
  } catch {
    /* best-effort cache; never crash the app on IDB failure */
  }
}

export async function readCachedConversationList(): Promise<ConversationSummary[]> {
  try {
    const { stores } = await tx(STORE_CONVERSATIONS, 'readonly');
    return await reqToPromise(
      stores[STORE_CONVERSATIONS]!.getAll() as IDBRequest<ConversationSummary[]>,
    );
  } catch {
    return [];
  }
}

/**
 * Append an assistant turn after a successful /ask. The `index` is the
 * position within the conversation (0-based). Caller is responsible for
 * picking a sensible index; we don't try to reconcile against the server.
 */
export async function cacheTurn(turn: CachedTurn): Promise<void> {
  try {
    const { tx: t, stores } = await tx(STORE_MESSAGES, 'readwrite');
    stores[STORE_MESSAGES]!.put(turn);
    await new Promise<void>((resolve, reject) => {
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    });
  } catch {
    /* best-effort */
  }
}

export async function readCachedTurns(conversationId: string): Promise<CachedTurn[]> {
  try {
    const { stores } = await tx(STORE_MESSAGES, 'readonly');
    const range = IDBKeyRange.bound(
      [conversationId, Number.NEGATIVE_INFINITY],
      [conversationId, Number.POSITIVE_INFINITY],
      false,
      false,
    );
    return await reqToPromise(stores[STORE_MESSAGES]!.getAll(range) as IDBRequest<CachedTurn[]>);
  } catch {
    return [];
  }
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  try {
    const { tx: t, stores } = await tx(STORE_META, 'readwrite');
    stores[STORE_META]!.put({ key, value });
    await new Promise<void>((resolve, reject) => {
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    });
  } catch {
    /* best-effort */
  }
}

export async function getMeta<T = unknown>(key: string): Promise<T | undefined> {
  try {
    const { stores } = await tx(STORE_META, 'readonly');
    const row = await reqToPromise(
      stores[STORE_META]!.get(key) as IDBRequest<{ key: string; value: T } | undefined>,
    );
    return row?.value;
  } catch {
    return undefined;
  }
}
