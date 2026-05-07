import type { AnswerBlock, Source } from '../types';
import { getIdToken } from './auth';

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? 'https://api.lupabr.com').replace(/\/$/, '');

export type AskRequest = {
  conversationId?: string;
  question: string;
};

export type AskResponse = {
  conversationId: string;
  blocks: AnswerBlock[];
  sources: Source[];
  asOf: string;
};

export type ConversationListItem = {
  id: string;
  label: string;
  updatedAt: string;
};

async function authedFetch(path: string, init?: RequestInit): Promise<Response> {
  const token = await getIdToken();
  const headers = new Headers(init?.headers);
  headers.set('Content-Type', 'application/json');
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const res = await fetch(`${API_BASE}${path}`, { ...init, headers });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`API ${res.status} ${res.statusText}: ${text}`);
  }
  return res;
}

export async function ask(req: AskRequest): Promise<AskResponse> {
  const res = await authedFetch('/ask', { method: 'POST', body: JSON.stringify(req) });
  return (await res.json()) as AskResponse;
}

export async function listConversations(): Promise<ConversationListItem[]> {
  const res = await authedFetch('/conversations');
  return (await res.json()) as ConversationListItem[];
}

export async function deleteConversation(id: string): Promise<void> {
  await authedFetch(`/conversations/${encodeURIComponent(id)}`, { method: 'DELETE' });
}
