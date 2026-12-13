import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Answer, renderBlock } from './components/Answer';
import { AuthErrorCard } from './components/AuthErrorCard';
import { AuthExpiredModal } from './components/AuthExpiredModal';
import { Composer } from './components/Composer';
import { EmptyState } from './components/EmptyState';
import { Header } from './components/Header';
import { IosInstallHint } from './components/IosInstallHint';
import { OfflineBanner } from './components/OfflineBanner';
import { PushOptIn } from './components/PushOptIn';
import { ShareLinkDialog } from './components/ShareLinkDialog';
import { Sidebar } from './components/Sidebar';
import { Sources } from './components/Sources';
import { UpdateToast } from './components/UpdateToast';
import { WaitlistGate } from './components/WaitlistGate';
import { isAdmin } from './lib/admin';
import {
  AuthExpiredError,
  type OwnerShareItem,
  QuotaExceededError,
  ask,
  getConversation,
  listConversations,
  listShares,
  postFeedback,
  revokeShare,
  setConversationCollection,
  setConversationStarred,
  simplifyAnswer,
} from './lib/api';
import { getCurrentEmail, getCurrentUserOrNull, login, logout, onAuthEvent } from './lib/auth';
import {
  type CognitoCallbackError,
  clearCallbackError,
  readCallbackError,
} from './lib/auth-callback';
import {
  cacheConversationList,
  cacheTurn,
  countPendingAsks,
  enqueueAsk,
  readCachedConversationList,
  readPendingAsks,
  removePendingAsk,
} from './lib/offline-cache';
import { buildShareText } from './lib/share';
import type { AnswerBlock, ChatTurn, ConversationSummary, Source } from './types';

const COMPOSER_DRAFT_KEY = 'lupabr.composer.draft';

const SAMPLE_SOURCES: Source[] = [
  {
    date: '12/03/2024',
    name: 'Empenho 2024NE000142 — Diárias e passagens · UG 250000',
    url: 'portaltransparencia.gov.br/empenhos/2024NE000142',
  },
  {
    date: '04/04/2024',
    name: 'Execução orçamentária 2024 — Função Saúde',
    url: 'portaltransparencia.gov.br/orcamento/2024/saude',
  },
  {
    date: '20/12/2024',
    name: 'Relatório anual de gestão · Min. da Saúde',
    url: 'portaltransparencia.gov.br/relatorios/saude-2024',
  },
  {
    date: '15/01/2025',
    name: 'SIAFI · Despesas com diárias por unidade gestora',
    url: 'portaltransparencia.gov.br/siafi/despesas-diarias',
  },
];

const SAMPLE_BLOCKS: AnswerBlock[] = [
  {
    kind: 'lead',
    text: 'O Ministério da Saúde executou R$ 162,3 bi em despesas em 2024 — sendo R$ 487 mi em diárias e passagens, distribuídos em 21.402 empenhos.',
  },
  {
    kind: 'callout',
    eyebrow: 'Saúde · diárias 2024',
    number: 'R$ 487 mi',
    label: 'em 21.402 empenhos liquidados',
  },
  {
    kind: 'body',
    text: 'A maior concentração ocorreu na função "Atenção Básica", com R$ 142 mi em diárias para deslocamento de equipes do SUS. Em comparação, as despesas com passagens aéreas somaram R$ 211 mi, distribuídos em 4.118 trechos.',
  },
  {
    kind: 'bar-chart',
    accentIdx: 0,
    rows: [
      { label: 'Saúde', value: 162.3, formatted: 'R$ 162,3 bi' },
      { label: 'Educação', value: 148.0, formatted: 'R$ 148,0 bi' },
      { label: 'Defesa', value: 122.1, formatted: 'R$ 122,1 bi' },
      { label: 'Trabalho', value: 98.4, formatted: 'R$  98,4 bi' },
      { label: 'Cidades', value: 67.2, formatted: 'R$  67,2 bi' },
    ],
  },
  {
    kind: 'body',
    text: 'A tabela abaixo resume os dez maiores empenhos de diárias do exercício:',
  },
  {
    kind: 'data-table',
    headers: [
      { label: 'Empenho' },
      { label: 'Unidade gestora' },
      { label: 'Data' },
      { label: 'Valor (R$)', num: true },
    ],
    rows: [
      ['2024NE000142', 'Min. da Saúde · Sede', '12/03/2024', '4.218.770'],
      ['2024NE000218', 'FNS · Brasília', '04/04/2024', '3.901.220'],
      ['2024NE000305', 'ANVISA', '22/05/2024', '2.118.044'],
      ['2024NE000412', 'FIOCRUZ · RJ', '11/06/2024', '1.882.401'],
      ['2024NE000521', 'INCA', '08/07/2024', '1.402.118'],
    ],
  },
];

const SAMPLE_HISTORY: ConversationSummary[] = [
  { id: 'c1', label: 'Diárias do Min. da Saúde em 2024', meta: 'agora', starred: true },
  { id: 'c2', label: 'Contratos acima de R$ 10 mi · Defesa', meta: '2h', collection: 'Defesa' },
  { id: 'c3', label: 'Servidores ativos por órgão', meta: 'ontem' },
  { id: 'c4', label: 'Execução do Bolsa Família 2023', meta: '3 dias', collection: 'Educação' },
  { id: 'c5', label: 'Emendas parlamentares 2024', meta: '1 sem' },
  { id: 'c6', label: 'Auxílio-saúde de servidores', meta: '2 sem' },
];

type ConversationState = {
  id: string | null;
  question: string | null;
  turns: ChatTurn[];
  sources: Source[];
  asOf: string;
};

const EMPTY: ConversationState = {
  id: null,
  question: null,
  turns: [],
  sources: [],
  asOf: '06/05/2026',
};

const SAMPLE: ConversationState = {
  id: 'c1',
  question: 'Quanto a Saúde gastou em diárias em 2024?',
  turns: [
    { role: 'user', text: 'Quanto a Saúde gastou em diárias em 2024?' },
    { role: 'assistant', blocks: SAMPLE_BLOCKS },
  ],
  sources: SAMPLE_SOURCES,
  asOf: '06/05/2026',
};

export function App() {
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [email, setEmail] = useState<string | null>(null);
  const navigate = useNavigate();
  const [convo, setConvo] = useState<ConversationState>(SAMPLE);
  const [history, setHistory] = useState<ConversationSummary[]>(SAMPLE_HISTORY);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [authExpired, setAuthExpired] = useState(false);
  // NF PWA-2 phase 2: number of /ask requests sitting in the IDB outbox
  // (updated on enqueue and after each drain).
  const [queuedCount, setQueuedCount] = useState(0);
  const drainingRef = useRef(false);
  const [callbackError, setCallbackError] = useState<CognitoCallbackError | null>(() =>
    readCallbackError(),
  );
  // NF-F-4 phase 2: owner-side public-share state.
  const [shares, setShares] = useState<OwnerShareItem[]>([]);
  const [shareDialogOpen, setShareDialogOpen] = useState(false);

  useEffect(() => {
    const resolve = async () => {
      const u = await getCurrentUserOrNull();
      if (u === null) {
        setAuthed(false);
        setEmail(null);
        return;
      }
      setAuthed(true);
      setEmail(await getCurrentEmail());
    };
    void resolve();
    clearCallbackError();

    return onAuthEvent((event) => {
      if (event === 'signInWithRedirect' || event === 'signedIn') {
        void resolve();
      } else if (event === 'signInWithRedirect_failure' || event === 'signedOut') {
        setAuthed(false);
        setEmail(null);
      }
    });
  }, []);

  // V-4: dynamic <title> per route. Crawlers without JS see the index.html
  // default; users in-browser get the question reflected in the tab.
  useEffect(() => {
    document.title = convo.question ? `${convo.question} · Lupa Brasil` : 'Lupa Brasil — Web App';
  }, [convo.question]);

  // NF PWA-5 phase 3: clear the OS badge when the user focuses the tab.
  // The SW sets the badge from the `push` handler (sw.ts) — clearing here
  // means the dot stays exactly until the user looks at the app, which is
  // the entire point of having a badge in the first place. Also fire once
  // on mount so a hard refresh while focused doesn't leave a stale dot.
  useEffect(() => {
    const nav = navigator as Navigator & { clearAppBadge?: () => Promise<void> };
    if (typeof nav.clearAppBadge !== 'function') return;
    const clear = () => {
      if (!document.hidden) void nav.clearAppBadge?.();
    };
    clear();
    document.addEventListener('visibilitychange', clear);
    return () => document.removeEventListener('visibilitychange', clear);
  }, []);

  // NF PWA-4: Web Share Target receive. Manifest declares share_target with
  // params {title, text → ask, url}. Combine into a single seed and stash in
  // sessionStorage so the Composer's draft restore picks it up on first paint.
  useEffect(() => {
    const url = new URL(window.location.href);
    const parts = [
      url.searchParams.get('ask'),
      url.searchParams.get('title'),
      url.searchParams.get('url'),
    ]
      .filter((v): v is string => !!v && v.trim().length > 0)
      .map((s) => s.trim());
    if (parts.length === 0) return;
    sessionStorage.setItem(COMPOSER_DRAFT_KEY, parts.join(' — '));
    // Clean the params out of the URL so a refresh doesn't re-seed.
    url.searchParams.delete('ask');
    url.searchParams.delete('title');
    url.searchParams.delete('url');
    window.history.replaceState({}, '', url.toString());
  }, []);

  // NF PWA-2: load the conversation list from the server (and mirror to IDB
  // for offline reads), or fall back to the IDB cache when the call fails.
  // Extracted so the `online` reconnect listener (phase 2) can rerun it.
  const refreshConversationList = useCallback(async () => {
    try {
      const items = await listConversations();
      const summaries: ConversationSummary[] = items.map((i) => ({
        id: i.id,
        label: i.label,
        meta: i.updatedAt,
        ...(i.starred ? { starred: true } : {}),
        ...(i.collection ? { collection: i.collection } : {}),
      }));
      setHistory(summaries);
      void cacheConversationList(summaries);
    } catch {
      const cached = await readCachedConversationList();
      if (cached.length > 0) setHistory(cached);
    }
  }, []);

  useEffect(() => {
    if (!authed) return;
    void refreshConversationList();
  }, [authed, refreshConversationList]);

  // NF rehydrate: when the URL holds /c/:id and we're not already showing
  // that conversation, fetch it from the server and rebuild the chat
  // surface. Assistant turns are stored server-side as JSON-stringified
  // FinalAnswer payloads — parse them back into ChatTurn here. Malformed
  // / legacy rows fall back to a plain `body` block so the screen never
  // goes blank. Cached IDB turns are NOT consulted as the primary source:
  // the server is authoritative, and the latency for an already-finished
  // conversation is fine.
  const location = useLocation();
  useEffect(() => {
    if (!authed) return;
    const match = location.pathname.match(/^\/c\/([^/?#]+)$/);
    const id = match?.[1];
    if (!id) return;
    if (convo.id === id && convo.turns.length > 0) return; // already loaded
    let alive = true;
    (async () => {
      try {
        const detail = await getConversation(id);
        if (!alive) return;
        const turns: ChatTurn[] = [];
        const allSources: Source[] = [];
        let firstQuestion: string | null = null;
        let asOf = new Intl.DateTimeFormat('pt-BR').format(new Date(detail.updatedAt));
        for (const m of detail.messages) {
          if (m.role === 'user') {
            if (firstQuestion === null) firstQuestion = m.content;
            turns.push({ role: 'user', text: m.content });
            continue;
          }
          try {
            const parsed = JSON.parse(m.content) as {
              blocks?: AnswerBlock[];
              sources?: Source[];
              follow_ups?: string[];
              lede?: string;
            };
            const blocks = Array.isArray(parsed.blocks) ? parsed.blocks : [];
            const sources = Array.isArray(parsed.sources) ? parsed.sources : [];
            turns.push({
              role: 'assistant',
              blocks,
              ...(parsed.lede ? { lede: parsed.lede } : {}),
              ...(parsed.follow_ups ? { followUps: parsed.follow_ups } : {}),
            });
            for (const s of sources) allSources.push(s);
            if (m.createdAt) asOf = new Intl.DateTimeFormat('pt-BR').format(new Date(m.createdAt));
          } catch {
            turns.push({ role: 'assistant', blocks: [{ kind: 'body', text: m.content }] });
          }
        }
        setConvo({
          id: detail.id,
          question: firstQuestion,
          turns,
          sources: allSources,
          asOf,
        });
      } catch (e) {
        if (e instanceof AuthExpiredError) {
          setAuthExpired(true);
          return;
        }
        // Other errors: silently leave the current state. The empty
        // /c/:id route already shows the previous (or sample) conversation;
        // not great, but better than crashing.
      }
    })();
    return () => {
      alive = false;
    };
  }, [authed, location.pathname, convo.id, convo.turns.length]);

  // NF-F-4 phase 2: refresh the user's active share tokens. Backend returns
  // [] when PUBLIC_LINKS_ENABLED is off, so the sidebar section stays hidden
  // until the flag flips in production.
  const refreshShares = useCallback(async () => {
    try {
      const items = await listShares();
      setShares(items);
    } catch {
      // Silent — the sidebar section just stays hidden until the next refresh.
    }
  }, []);

  useEffect(() => {
    if (!authed) return;
    void refreshShares();
  }, [authed, refreshShares]);

  const handleRevokeShare = useCallback(
    async (conversationId: string, token: string) => {
      // Optimistic: drop it from the sidebar immediately.
      setShares((prev) => prev.filter((s) => s.token !== token));
      try {
        await revokeShare(conversationId, token);
      } catch {
        // Re-sync on failure so the user can retry.
        void refreshShares();
      }
    },
    [refreshShares],
  );

  // NF PWA-2 phase 2: drain the /ask outbox on reconnect.
  //
  // FIFO replay of queued questions: each item resolves to its real
  // /ask response and (a) replaces the queued placeholder in the active
  // convo when the conversationId matches, (b) caches the new turn for
  // offline reads, (c) drops the row from IDB, (d) increments a
  // re-fetched conversation list at the end.
  //
  // Single-flight (drainingRef) guards against double drains when the
  // browser fires repeated `online` events on a flaky link. Auth/quota
  // failures stop the drain mid-batch — items stay queued and we'll
  // retry on the next reconnect.
  const drainOutbox = useCallback(async () => {
    if (drainingRef.current) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    drainingRef.current = true;
    try {
      const items = await readPendingAsks();
      if (items.length === 0) return;
      for (const item of items) {
        try {
          const res = await ask({
            ...(item.conversationId ? { conversationId: item.conversationId } : {}),
            question: item.question,
          });
          // Cache user + assistant turns for offline reads. We don't know
          // the precise server-side turn index here; use timestamp as a
          // stable fallback (cacheTurn keys on [conversationId, index]).
          const baseIndex = Date.now();
          void cacheTurn({
            conversationId: res.conversationId,
            index: baseIndex,
            role: 'user',
            text: item.question,
          });
          void cacheTurn({
            conversationId: res.conversationId,
            index: baseIndex + 1,
            role: 'assistant',
            blocks: res.blocks,
            sources: res.sources,
            asOf: res.asOf,
            ...(res.lede ? { lede: res.lede } : {}),
            ...(res.followUps && res.followUps.length > 0 ? { followUps: res.followUps } : {}),
          });
          // Splice the real answer into the active conversation when the
          // user is still looking at it. The placeholder is the first
          // queued assistant turn whose immediately-preceding user turn
          // matches this question.
          setConvo((prev) => {
            const matchesConvo =
              prev.id === item.conversationId ||
              (item.conversationId === null && prev.id === res.conversationId);
            if (!matchesConvo) return prev;
            const idx = prev.turns.findIndex(
              (t, i) =>
                t.role === 'assistant' &&
                t.queued === true &&
                i > 0 &&
                prev.turns[i - 1]?.role === 'user' &&
                (prev.turns[i - 1] as { role: 'user'; text: string }).text === item.question,
            );
            if (idx === -1) return prev;
            const next = [...prev.turns];
            next[idx] = {
              role: 'assistant',
              blocks: res.blocks,
              ...(res.followUps && res.followUps.length > 0 ? { followUps: res.followUps } : {}),
              ...(res.lede ? { lede: res.lede } : {}),
            };
            return {
              ...prev,
              id: res.conversationId,
              turns: next,
              sources: res.sources,
              asOf: res.asOf,
            };
          });
          if (item.id !== undefined) await removePendingAsk(item.id);
        } catch (e) {
          // Auth-expired / quota / network blip — leave remaining items in
          // the queue and let the next online event try again.
          if (e instanceof AuthExpiredError) setAuthExpired(true);
          break;
        }
      }
      setQueuedCount(await countPendingAsks());
      // Reconcile the sidebar — drained asks may have produced new
      // conversations or moved existing ones to "today".
      await refreshConversationList();
    } finally {
      drainingRef.current = false;
    }
  }, [refreshConversationList]);

  useEffect(() => {
    if (!authed) return;
    void countPendingAsks().then(setQueuedCount);
    if (typeof navigator !== 'undefined' && navigator.onLine) {
      void drainOutbox();
    }
    const onOnline = () => void drainOutbox();
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [authed, drainOutbox]);

  // NF-G-1: optimistic star toggle. Updates UI immediately; on API failure,
  // reverts and surfaces the error inline so we don't lie about persistence.
  const applyStar = (id: string, value: boolean) =>
    setHistory((prev) =>
      prev.map((c) => {
        if (c.id !== id) return c;
        const { starred: _omit, ...rest } = c;
        return value ? { ...rest, starred: true } : rest;
      }),
    );

  const handleStar = (id: string, starred: boolean) => {
    applyStar(id, starred);
    void setConversationStarred(id, starred).catch((e) => {
      applyStar(id, !starred);
      if (e instanceof AuthExpiredError) setAuthExpired(true);
      else
        setError(
          e instanceof Error ? e.message : 'Não foi possível atualizar o estado do estrelado.',
        );
    });
  };

  // NF-G-1 phase 2: optimistic collection assignment with revert-on-failure.
  const applyCollection = (id: string, value: string | null) =>
    setHistory((prev) =>
      prev.map((c) => {
        if (c.id !== id) return c;
        const { collection: _omit, ...rest } = c;
        return value ? { ...rest, collection: value } : rest;
      }),
    );

  const handleCollection = (id: string, collection: string | null) => {
    const previous = history.find((c) => c.id === id)?.collection ?? null;
    applyCollection(id, collection);
    void setConversationCollection(id, collection).catch((e) => {
      applyCollection(id, previous);
      if (e instanceof AuthExpiredError) setAuthExpired(true);
      else setError(e instanceof Error ? e.message : 'Não foi possível salvar a coleção.');
    });
  };

  const handleSend = async (q: string) => {
    if (authed === false) {
      void login();
      return;
    }
    setError(null);

    // NF PWA-2 phase 2: when offline, save the question to the IDB outbox
    // and surface a "queued" placeholder turn. The drain effect picks it up
    // on the next `online` event and replaces the placeholder with the real
    // answer in-place (when the user is still on this conversation).
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setConvo((prev) => ({
        ...prev,
        question: q,
        turns: [
          ...prev.turns,
          { role: 'user', text: q },
          { role: 'assistant', blocks: [], queued: true },
        ],
      }));
      const id = await enqueueAsk({
        conversationId: convo.id,
        question: q,
        createdAt: Date.now(),
      });
      if (id !== null) setQueuedCount((c) => c + 1);
      return;
    }

    setPending(true);
    setConvo((prev) => ({
      ...prev,
      question: q,
      turns: [...prev.turns, { role: 'user', text: q }],
    }));

    try {
      const res = await ask({
        ...(convo.id ? { conversationId: convo.id } : {}),
        question: q,
      });
      setConvo({
        id: res.conversationId,
        question: q,
        turns: [
          ...convo.turns,
          { role: 'user', text: q },
          {
            role: 'assistant',
            blocks: res.blocks,
            ...(res.followUps && res.followUps.length > 0 ? { followUps: res.followUps } : {}),
            ...(res.lede ? { lede: res.lede } : {}),
          },
        ],
        sources: res.sources,
        asOf: res.asOf,
      });
      // V-4: deep-link the new conversation so reload / share / back-button
      // all resolve to the same view.
      navigate(`/c/${res.conversationId}`);
      // NF PWA-2: cache the user turn + assistant turn for offline reading.
      // Index = position within the conversation's turn array, post-update.
      const baseIndex = convo.turns.length;
      void cacheTurn({
        conversationId: res.conversationId,
        index: baseIndex,
        role: 'user',
        text: q,
      });
      void cacheTurn({
        conversationId: res.conversationId,
        index: baseIndex + 1,
        role: 'assistant',
        blocks: res.blocks,
        sources: res.sources,
        asOf: res.asOf,
        ...(res.lede ? { lede: res.lede } : {}),
        ...(res.followUps && res.followUps.length > 0 ? { followUps: res.followUps } : {}),
      });
    } catch (e) {
      if (e instanceof AuthExpiredError) {
        sessionStorage.setItem(COMPOSER_DRAFT_KEY, q);
        setAuthExpired(true);
      } else if (e instanceof QuotaExceededError) {
        setError(e.serverMessage || 'Você atingiu o limite diário de perguntas.');
      } else {
        setError(
          e instanceof Error
            ? e.message
            : 'Não foi possível obter a resposta. Tente novamente em instantes.',
        );
      }
    } finally {
      setPending(false);
    }
  };

  const handleNew = () => {
    setConvo(EMPTY);
    setError(null);
    navigate('/');
  };

  // NF wave 3: render an assistant turn's blocks back to plain text for
  // clipboard. Charts/tables become a short summary line so the paste is
  // legible in any chat app.
  const blocksToPlain = (blocks: AnswerBlock[]): string =>
    blocks
      .map((b) => {
        switch (b.kind) {
          case 'lead':
          case 'body':
            return b.text;
          case 'callout':
            return `${b.eyebrow}\n${b.number} — ${b.label}`;
          case 'bar-chart':
          case 'line-chart':
            return b.rows.map((r) => `• ${r.label}: ${r.formatted}`).join('\n');
          case 'data-table':
            return b.rows.map((r) => r.join(' · ')).join('\n');
          default:
            return '';
        }
      })
      .filter(Boolean)
      .join('\n\n');

  const [copyToast, setCopyToast] = useState<string | null>(null);
  const [feedbackByTurn, setFeedbackByTurn] = useState<Record<number, 'up' | 'down'>>({});

  // NF-C-3: per-turn cache for simplified versions of answers. Map index →
  // { blocks, lede }. Toggle just flips a flag rather than re-fetching.
  type SimplifiedTurn = { blocks: AnswerBlock[]; lede?: string };
  const [simplifiedByTurn, setSimplifiedByTurn] = useState<Record<number, SimplifiedTurn>>({});
  const [simplifiedActive, setSimplifiedActive] = useState<Record<number, boolean>>({});
  const [simplifyBusyTurn, setSimplifyBusyTurn] = useState<number | null>(null);

  const handleSimplify = async (turnIndex: number) => {
    const turn = convo.turns[turnIndex];
    if (!turn || turn.role !== 'assistant') return;
    // Toggle off if a simplified version is already active.
    if (simplifiedActive[turnIndex]) {
      setSimplifiedActive((prev) => ({ ...prev, [turnIndex]: false }));
      return;
    }
    // Toggle on if cached.
    if (simplifiedByTurn[turnIndex]) {
      setSimplifiedActive((prev) => ({ ...prev, [turnIndex]: true }));
      return;
    }
    // First request — call API and cache.
    setSimplifyBusyTurn(turnIndex);
    try {
      const res = await simplifyAnswer({
        blocks: turn.blocks,
        sources: convo.sources,
        ...(turn.followUps ? { followUps: turn.followUps } : {}),
        ...(turn.lede ? { lede: turn.lede } : {}),
      });
      setSimplifiedByTurn((prev) => ({
        ...prev,
        [turnIndex]: {
          blocks: res.blocks,
          ...(res.lede ? { lede: res.lede } : {}),
        },
      }));
      setSimplifiedActive((prev) => ({ ...prev, [turnIndex]: true }));
    } catch (e) {
      if (e instanceof AuthExpiredError) setAuthExpired(true);
      else if (e instanceof QuotaExceededError) {
        setError(e.serverMessage || 'Você atingiu o limite diário de perguntas.');
      } else {
        setError(e instanceof Error ? e.message : 'Não foi possível simplificar a resposta.');
      }
    } finally {
      setSimplifyBusyTurn(null);
    }
  };

  const handleCopyTurn = async (blocks: AnswerBlock[], lede?: string) => {
    const body = blocksToPlain(blocks);
    // NF-A-3 polish: prepend the "Por que isso importa" lede above the body
    // so the clipboard payload leads with the citizen-grade framing.
    const text = lede ? `${lede}\n\n${body}` : body;
    try {
      await navigator.clipboard.writeText(`${text}\n\nPelo Lupa Brasil — lupabr.magj.dev`);
      setCopyToast('Resposta copiada.');
    } catch {
      setCopyToast('Não foi possível copiar.');
    }
    window.setTimeout(() => setCopyToast(null), 2000);
  };

  const handleRetry = () => {
    if (!convo.question) return;
    void handleSend(convo.question);
  };

  const handleFeedback = (turnIndex: number, kind: 'up' | 'down') => {
    // Optimistic toggle; the backend record is overwritten on every vote.
    let nextKind: 'up' | 'down' | null = kind;
    setFeedbackByTurn((prev) => {
      const next = { ...prev };
      if (next[turnIndex] === kind) {
        delete next[turnIndex];
        nextKind = null;
      } else {
        next[turnIndex] = kind;
      }
      return next;
    });
    if (!convo.id) return; // demo data / unsaved conversation
    void postFeedback({
      conversationId: convo.id,
      turnIndex,
      kind: nextKind,
    }).catch((e) => {
      if (e instanceof AuthExpiredError) setAuthExpired(true);
      // Non-auth errors are silent: the local toggle still reflects intent
      // and the next click will retry the persist.
    });
  };

  const showEmpty = convo.turns.length === 0;

  const conversationTitle = useMemo(() => convo.question ?? '', [convo.question]);

  // NF-F-2: short kebab-case slug derived from the question, used as part
  // of per-block PNG export filenames. Falls back to a generic name when
  // there's no question (demo/empty state).
  const topicSlug = useMemo(() => {
    const q = convo.question ?? '';
    // \p{M} matches combining marks left over from NFD-decomposing accented
    // letters (e.g. "ç" → "c" + cedilla). Stripped after lowercase.
    return q
      .toLowerCase()
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40);
  }, [convo.question]);

  // Admin-only beta: unauthenticated visitors land on the waitlist instead
  // of the chat shell. While `authed` is null we render nothing so we don't
  // flash either UI before the session check resolves. Authenticated
  // non-admins get a "logged in but no access yet" variant so they don't
  // see a broken chat shell whose every /ask call would 403.
  if (authed === false) {
    return (
      <>
        {callbackError && (
          <AuthErrorCard error={callbackError} onDismiss={() => setCallbackError(null)} />
        )}
        <WaitlistGate />
      </>
    );
  }
  if (authed === null) {
    return <div className="app" />;
  }
  if (!isAdmin(email)) {
    return (
      <>
        {callbackError && (
          <AuthErrorCard error={callbackError} onDismiss={() => setCallbackError(null)} />
        )}
        <WaitlistGate {...(email ? { signedInEmail: email } : {})} onLogout={() => void logout()} />
      </>
    );
  }

  return (
    <div className="app">
      {callbackError && (
        <AuthErrorCard error={callbackError} onDismiss={() => setCallbackError(null)} />
      )}
      {authExpired && <AuthExpiredModal onDismiss={() => setAuthExpired(false)} />}
      {copyToast && (
        <output aria-live="polite" className="toast app-toast">
          {copyToast}
        </output>
      )}
      <UpdateToast />
      <OfflineBanner queuedCount={queuedCount} />
      <IosInstallHint />
      {authed && <PushOptIn />}
      <Header email={email} />
      <div className="app-main">
        <Sidebar
          conversations={history}
          onNew={handleNew}
          onStar={handleStar}
          onCollection={handleCollection}
          shares={shares}
          onRevokeShare={handleRevokeShare}
        />
        <main className="convo">
          {showEmpty ? (
            <EmptyState onPick={handleSend} />
          ) : (
            <>
              <div className="convo-head">
                <div>
                  <div className="title">{conversationTitle}</div>
                </div>
                <div className="convo-head-right">
                  {convo.id && (
                    <button
                      className="tool-btn"
                      type="button"
                      onClick={() => setShareDialogOpen(true)}
                      title="Compartilhar como link público"
                      aria-label="Compartilhar como link público"
                    >
                      <svg className="lu lu-sm" viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                        <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                      </svg>
                      Link público
                    </button>
                  )}
                  <div className="meta">
                    {convo.sources.length} fontes · {convo.asOf}
                  </div>
                </div>
              </div>
              <div className="convo-body">
                {convo.turns.map((turn, i) =>
                  turn.role === 'user' ? (
                    <div className="turn" key={i}>
                      <div className="who">Você</div>
                      <div className="bubble-user-wrap">
                        <div className="bubble-user">{turn.text}</div>
                      </div>
                    </div>
                  ) : turn.queued ? (
                    // NF PWA-2 phase 2: placeholder for an /ask the user
                    // submitted while offline. Replaced in-place by the
                    // drainOutbox effect once the connection returns.
                    <div className="turn" key={i}>
                      <div className="who">
                        <span className="dot-amber" /> Lupa
                      </div>
                      <div className="body queued-placeholder">
                        Pergunta na fila — vai responder quando a conexão voltar.
                      </div>
                    </div>
                  ) : (
                    <div className="turn" key={i}>
                      <div className="who">
                        <span className="dot-amber" /> Lupa
                      </div>
                      <Answer
                        streaming={!!turn.streaming}
                        asOf={convo.asOf}
                        {...(turn.followUps ? { followUps: turn.followUps } : {})}
                        {...(() => {
                          const active = simplifiedActive[i] && simplifiedByTurn[i];
                          const lede = active ? simplifiedByTurn[i]?.lede : turn.lede;
                          return lede ? { lede } : {};
                        })()}
                        onFollowUp={handleSend}
                        onCopy={() => {
                          const active = simplifiedActive[i] && simplifiedByTurn[i];
                          handleCopyTurn(
                            active ? (simplifiedByTurn[i]?.blocks ?? turn.blocks) : turn.blocks,
                            active ? simplifiedByTurn[i]?.lede : turn.lede,
                          );
                        }}
                        onRetry={handleRetry}
                        onFeedback={(k) => handleFeedback(i, k)}
                        {...(feedbackByTurn[i] ? { feedback: feedbackByTurn[i] } : {})}
                        onSimplify={() => handleSimplify(i)}
                        {...(simplifiedActive[i] ? { simplified: true } : {})}
                        {...(simplifyBusyTurn === i ? { simplifyBusy: true } : {})}
                        speakable={(() => {
                          // NF PWA-4: text the "Ouvir" button reads aloud.
                          // Lede + lead + body, simplified version when active.
                          const active = simplifiedActive[i] && simplifiedByTurn[i];
                          const lede = active ? simplifiedByTurn[i]?.lede : turn.lede;
                          const blocks = active
                            ? (simplifiedByTurn[i]?.blocks ?? turn.blocks)
                            : turn.blocks;
                          const text = blocks
                            .filter((b) => b.kind === 'lead' || b.kind === 'body')
                            .map((b) => (b.kind === 'lead' || b.kind === 'body' ? b.text : ''))
                            .join(' ');
                          return [lede, text].filter(Boolean).join(' ');
                        })()}
                        sharePayload={(() => {
                          const lead = turn.blocks.find((b) => b.kind === 'lead');
                          const callout = turn.blocks.find((b) => b.kind === 'callout');
                          return buildShareText({
                            question: convo.question ?? '',
                            ...(lead && lead.kind === 'lead' ? { lead: lead.text } : {}),
                            ...(callout && callout.kind === 'callout'
                              ? { callout: { number: callout.number, label: callout.label } }
                              : {}),
                          });
                        })()}
                        {...(() => {
                          const callout = turn.blocks.find((b) => b.kind === 'callout');
                          if (!callout || callout.kind !== 'callout') return {};
                          const lead = turn.blocks.find((b) => b.kind === 'lead');
                          const topSource = convo.sources[0]?.url;
                          return {
                            cardData: {
                              eyebrow: callout.eyebrow,
                              number: callout.number,
                              label: callout.label,
                              ...(lead && lead.kind === 'lead' ? { lead: lead.text } : {}),
                              ...(topSource ? { topSource } : {}),
                            },
                          };
                        })()}
                      >
                        {(simplifiedActive[i] && simplifiedByTurn[i]
                          ? (simplifiedByTurn[i]?.blocks ?? turn.blocks)
                          : turn.blocks
                        ).map((b, j) =>
                          renderBlock(b, j, {
                            ...(topicSlug ? { topicSlug } : {}),
                            onUfPick: (_uf, name) => handleSend(`e em ${name}?`),
                          }),
                        )}
                      </Answer>
                    </div>
                  ),
                )}
                {pending && (
                  <div className="turn">
                    <div className="who">
                      <span className="dot-amber" /> Lupa
                    </div>
                    <div className="loading-dots">
                      <span /> <span /> <span />
                    </div>
                  </div>
                )}
                {error && (
                  <div className="turn">
                    <div className="who">Erro</div>
                    <div className="body" style={{ color: 'var(--negative-700)' }}>
                      {error}
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
          <Composer onSend={handleSend} disabled={pending} />
        </main>
        <Sources
          sources={convo.sources}
          {...(convo.question ? { onRefresh: handleRetry } : {})}
          {...(pending ? { refreshing: true } : {})}
        />
      </div>
      {shareDialogOpen && convo.id && (
        <ShareLinkDialog
          conversationId={convo.id}
          conversationLabel={conversationTitle}
          existing={(() => {
            const match = shares.find((s) => s.conversationId === convo.id);
            return match
              ? { token: match.token, url: match.url, expiresAt: match.expiresAt }
              : null;
          })()}
          onClose={() => setShareDialogOpen(false)}
          onMinted={(s) => {
            setShares((prev) => [
              {
                token: s.token,
                conversationId: convo.id as string,
                conversationLabel: conversationTitle,
                createdAt: new Date().toISOString(),
                expiresAt: s.expiresAt,
                url: s.url,
              },
              ...prev.filter((p) => p.token !== s.token),
            ]);
          }}
          onRevoked={(token) => {
            setShares((prev) => prev.filter((p) => p.token !== token));
          }}
        />
      )}
    </div>
  );
}
