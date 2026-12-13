import { useEffect, useState } from 'react';
import { PublicShareNotAvailable, type PublicShareResponse, fetchPublicShare } from '../lib/api';
import type { AnswerBlock, Source } from '../types';
import { renderBlock } from './Answer';
import { Sources } from './Sources';

/**
 * NF-F-4 phase 2 (spec §6): read-only public conversation viewer.
 *
 * Rendered when App boots and the URL carries `?t=<token>`. It:
 *   - Fetches GET /share/:token (no auth).
 *   - Strips owner-only chrome (no sidebar, composer, retry/feedback toolbar).
 *   - Injects <meta name="robots" content="noindex,nofollow"> so the URL
 *     doesn't end up in search results.
 *   - Offers a single "Abrir esta pergunta no Lupa" CTA that lands the
 *     viewer on the authed app with the question pre-filled.
 */

type PublicTurn =
  | { role: 'user'; text: string }
  | { role: 'assistant'; blocks: AnswerBlock[]; lede?: string; sources: Source[] };

function parseTurns(turns: PublicShareResponse['turns']): {
  display: PublicTurn[];
  firstQuestion: string | null;
  allSources: Source[];
} {
  const display: PublicTurn[] = [];
  let firstQuestion: string | null = null;
  const allSources: Source[] = [];
  for (const t of turns) {
    if (t.role === 'user') {
      if (firstQuestion === null) firstQuestion = t.content;
      display.push({ role: 'user', text: t.content });
      continue;
    }
    try {
      const parsed = JSON.parse(t.content) as {
        blocks?: AnswerBlock[];
        sources?: Source[];
        lede?: string;
      };
      const blocks = Array.isArray(parsed.blocks) ? parsed.blocks : [];
      const sources = Array.isArray(parsed.sources) ? parsed.sources : [];
      const item: PublicTurn = { role: 'assistant', blocks, sources };
      if (parsed.lede) item.lede = parsed.lede;
      display.push(item);
      for (const s of sources) allSources.push(s);
    } catch {
      // Older turn shape or malformed payload — render the raw text so the
      // page never goes blank.
      display.push({ role: 'assistant', blocks: [{ kind: 'body', text: t.content }], sources: [] });
    }
  }
  return { display, firstQuestion, allSources };
}

function useNoIndexMeta() {
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.setAttribute('name', 'robots');
    meta.setAttribute('content', 'noindex,nofollow');
    document.head.appendChild(meta);
    return () => {
      document.head.removeChild(meta);
    };
  }, []);
}

export function PublicConversation({ token }: { token: string }) {
  useNoIndexMeta();
  const [data, setData] = useState<PublicShareResponse | null>(null);
  const [error, setError] = useState<'not_found' | 'gone' | 'feature_disabled' | 'network' | null>(
    null,
  );

  useEffect(() => {
    let alive = true;
    setData(null);
    setError(null);
    fetchPublicShare(token)
      .then((r) => {
        if (!alive) return;
        setData(r);
      })
      .catch((e) => {
        if (!alive) return;
        if (e instanceof PublicShareNotAvailable) {
          setError(e.reason);
        } else {
          setError('network');
        }
      });
    return () => {
      alive = false;
    };
  }, [token]);

  if (error) {
    return (
      <div className="public-shell">
        <PublicHeader />
        <main className="public-main public-error">
          <h1>{ERROR_COPY[error].title}</h1>
          <p>{ERROR_COPY[error].body}</p>
          <a className="public-cta" href="https://app.lupabr.magj.dev">
            Abrir Lupa
          </a>
        </main>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="public-shell">
        <PublicHeader />
        <main className="public-main">
          <div className="public-skeleton" aria-busy="true" />
        </main>
      </div>
    );
  }

  const { display, firstQuestion, allSources } = parseTurns(data.turns);

  return (
    <div className="public-shell">
      <PublicHeader />
      <main className="public-main">
        <div className="convo-head">
          <div>
            <div className="title">{data.conversation.label}</div>
          </div>
          <div className="meta">
            {allSources.length} fontes · {data.asOf} · público
          </div>
        </div>
        <div className="convo-body">
          {display.map((turn, i) =>
            turn.role === 'user' ? (
              <div className="turn" key={i}>
                <div className="who">Você</div>
                <div className="bubble-user-wrap">
                  <div className="bubble-user">{turn.text}</div>
                </div>
              </div>
            ) : (
              <div className="turn" key={i}>
                <div className="who">
                  <span className="dot-amber" /> Lupa
                </div>
                <div className="answer">
                  {turn.lede && (
                    <div className="answer-lede">
                      <span className="answer-lede-eyebrow">Por que isso importa</span>
                      <span className="answer-lede-text">{turn.lede}</span>
                    </div>
                  )}
                  {turn.blocks.map((b, j) => renderBlock(b, j))}
                </div>
              </div>
            ),
          )}
        </div>
        {allSources.length > 0 && <Sources sources={allSources} />}
        <div className="public-cta-row">
          <a
            className="public-cta"
            href={
              firstQuestion
                ? `https://app.lupabr.magj.dev/?ask=${encodeURIComponent(firstQuestion)}`
                : 'https://app.lupabr.magj.dev'
            }
          >
            Abrir esta pergunta no Lupa
          </a>
        </div>
      </main>
    </div>
  );
}

const ERROR_COPY: Record<
  'not_found' | 'gone' | 'feature_disabled' | 'network',
  {
    title: string;
    body: string;
  }
> = {
  not_found: {
    title: 'Link não encontrado',
    body: 'Esse link nunca existiu ou foi digitado incorretamente.',
  },
  gone: {
    title: 'Link expirado',
    body: 'Este link já não está mais ativo. Links públicos do Lupa valem 30 dias e podem ser revogados pelo autor.',
  },
  feature_disabled: {
    title: 'Recurso indisponível',
    body: 'O compartilhamento público está temporariamente desativado.',
  },
  network: {
    title: 'Não foi possível abrir o link',
    body: 'Verifique sua conexão e tente novamente.',
  },
};

function PublicHeader() {
  return (
    <header className="public-header">
      <a className="public-brand" href="https://lupabr.magj.dev">
        <span className="public-brand-mark">Lupa</span>
        <span className="public-brand-tag">·</span>
        <span className="public-brand-sub">Brasil</span>
      </a>
    </header>
  );
}
