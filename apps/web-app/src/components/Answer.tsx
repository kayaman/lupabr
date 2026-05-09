import { type ReactNode, useEffect, useState } from 'react';
import type { SharePayload } from '../lib/share';
import { speak, speechSynthesisAvailable } from '../lib/speech';
import type { AnswerBlock, BarRow, ComparisonAnchor, TableHeader } from '../types';
import type { AnswerCardData } from './AnswerCardTemplate';
import { BlockExport } from './BlockExport';
import { GlossaryText } from './GlossaryText';
import { MapBR } from './MapBR';
import { ScaleNumber } from './ScaleNumber';
import { ShareButton } from './ShareButton';

export function CalloutData({
  eyebrow,
  number,
  label,
  comparison,
}: {
  eyebrow: string;
  number: string;
  label: string;
  comparison?: ComparisonAnchor[];
}) {
  return (
    <div className="callout-data">
      <div className="eyebrow">{eyebrow}</div>
      <div className="number">
        <ScaleNumber value={number} />
      </div>
      <div className="label">{label}</div>
      {comparison && comparison.length > 0 && (
        <div className="callout-comparison">
          {comparison.map((c) => (
            <span key={`${c.anchor}-${c.text}`} className="comparison-item">
              {c.text}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** NF-B-1: time-series line chart, simple SVG polyline with accent point. */
export function LineChart({ rows, accentIdx }: { rows: BarRow[]; accentIdx?: number }) {
  if (rows.length === 0) return null;
  const max = Math.max(...rows.map((r) => r.value));
  const min = Math.min(...rows.map((r) => r.value));
  const range = max - min || 1;
  const W = 280;
  const H = 80;
  const padX = 8;
  const points = rows.map((r, i) => {
    const x = padX + (i * (W - 2 * padX)) / Math.max(rows.length - 1, 1);
    const y = H - ((r.value - min) / range) * (H - 16) - 8;
    return { x, y, row: r, i };
  });
  const path = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(' ');
  const accent = accentIdx ?? rows.length - 1;
  return (
    <div className="line-chart">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        role="img"
        aria-label="Série temporal"
      >
        <path
          d={path}
          fill="none"
          stroke="var(--ink-900)"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {points.map((p) => (
          <circle
            key={`pt-${p.i}`}
            cx={p.x}
            cy={p.y}
            r={p.i === accent ? 4 : 2.5}
            fill={p.i === accent ? 'var(--amarelo-500)' : 'var(--ink-900)'}
          />
        ))}
      </svg>
      <div className="line-chart-axis">
        {rows.map((r, i) => (
          <span key={r.label} className={`tick ${i === accent ? 'tick-accent' : ''}`}>
            <span className="tick-label">{r.label}</span>
            <span className="tick-value">{r.formatted}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

export function BarChart({ rows, accentIdx = 0 }: { rows: BarRow[]; accentIdx?: number }) {
  // NF-B-3: include prev values when scaling so the ghost bar is comparable.
  const max = Math.max(...rows.map((r) => Math.max(r.value, r.prev ?? 0)));
  const hasPrev = rows.some((r) => typeof r.prev === 'number');
  return (
    <div className={`bar-chart ${hasPrev ? 'with-prev' : ''}`}>
      {rows.map((r, i) => (
        <div className="bar-row" key={r.label}>
          <div className="ministry">{r.label}</div>
          <div className={`bar ${i === accentIdx ? 'amber' : ''}`}>
            {typeof r.prev === 'number' && (
              <span
                className="bar-prev"
                style={{ width: `${(r.prev / max) * 100}%` }}
                title={
                  r.prevFormatted ? `${r.prevLabel ?? 'Anterior'}: ${r.prevFormatted}` : undefined
                }
              />
            )}
            <span style={{ width: `${(r.value / max) * 100}%` }} />
          </div>
          <div className="value">{r.formatted}</div>
        </div>
      ))}
    </div>
  );
}

export function DataTable({
  headers,
  rows,
}: {
  headers: TableHeader[];
  rows: ReadonlyArray<readonly string[]>;
}) {
  return (
    <table className="data-table">
      <thead>
        <tr>
          {headers.map((h) => (
            <th key={h.label} className={h.num ? 'num' : ''}>
              {h.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i}>
            {r.map((c, j) => (
              <td key={j} className={headers[j]?.num ? 'num' : ''}>
                {c}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function AnswerToolbar({
  sharePayload,
  cardData,
  onCopy,
  onRetry,
  onFeedback,
  feedback,
  onSimplify,
  simplified,
  simplifyBusy,
  speakable,
}: {
  sharePayload?: SharePayload;
  cardData?: AnswerCardData;
  onCopy?: () => void;
  onRetry?: () => void;
  onFeedback?: (kind: 'up' | 'down') => void;
  feedback?: 'up' | 'down' | null;
  onSimplify?: () => void;
  simplified?: boolean;
  simplifyBusy?: boolean;
  /** NF PWA-4: text the "Ouvir" button should read aloud, if any. */
  speakable?: string;
}) {
  // NF PWA-4: speech synthesis. Module-level state means only one answer
  // speaks at a time across the conversation; tapping a different "Ouvir"
  // cancels the previous via speak()'s built-in synth.cancel().
  const [speaking, setSpeaking] = useState(false);
  const speechAvailable = speakable && speechSynthesisAvailable();
  // Stop on unmount so navigation doesn't leave a synth running offscreen.
  useEffect(() => () => window.speechSynthesis?.cancel(), []);
  const onSpeakToggle = () => {
    if (speaking) {
      window.speechSynthesis?.cancel();
      setSpeaking(false);
      return;
    }
    if (!speakable) return;
    speak(speakable);
    setSpeaking(true);
    // Polling for the synth's `speaking` flag is the only cross-browser way
    // to flip our button back when the queue empties — `onend` on the
    // utterance fires unreliably on Chrome.
    const t = window.setInterval(() => {
      if (!window.speechSynthesis.speaking) {
        setSpeaking(false);
        window.clearInterval(t);
      }
    }, 250);
  };
  return (
    <div className="answer-toolbar">
      <button
        className="tool-btn"
        type="button"
        onClick={onCopy}
        disabled={!onCopy}
        aria-label="Copiar resposta"
      >
        <svg className="lu lu-sm" viewBox="0 0 24 24" aria-hidden="true">
          <rect x="9" y="9" width="13" height="13" rx="2" />
          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
        </svg>
        Copiar
      </button>
      <button
        className="tool-btn"
        type="button"
        onClick={onRetry}
        disabled={!onRetry}
        aria-label="Refazer pergunta"
      >
        <svg className="lu lu-sm" viewBox="0 0 24 24" aria-hidden="true">
          <polyline points="1 4 1 10 7 10" />
          <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
        </svg>
        Refazer
      </button>
      {sharePayload && <ShareButton payload={sharePayload} {...(cardData ? { cardData } : {})} />}
      {speechAvailable && (
        <button
          type="button"
          className={`tool-btn ${speaking ? 'on' : ''}`}
          onClick={onSpeakToggle}
          aria-pressed={speaking}
          aria-label={speaking ? 'Parar leitura' : 'Ouvir resposta'}
          title={speaking ? 'Parar leitura' : 'Ouvir resposta'}
        >
          <svg className="lu lu-sm" viewBox="0 0 24 24" aria-hidden="true">
            <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
            <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
            <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
          </svg>
          {speaking ? 'Parar' : 'Ouvir'}
        </button>
      )}
      {onSimplify && (
        <button
          className={`tool-btn ${simplified ? 'on' : ''}`}
          type="button"
          onClick={onSimplify}
          disabled={simplifyBusy}
          aria-pressed={!!simplified}
          aria-label={
            simplified ? 'Voltar à versão original' : 'Simplificar resposta (usa 1 pergunta do dia)'
          }
          title={
            simplified ? 'Versão original' : 'Explicar para um adolescente · usa 1 pergunta do dia'
          }
        >
          <svg className="lu lu-sm" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M3 12h18" />
            <path d="M3 6h12" />
            <path d="M3 18h8" />
          </svg>
          {simplifyBusy ? 'Simplificando…' : simplified ? 'Original' : 'Simplificar'}
        </button>
      )}
      <div style={{ flex: 1 }} />
      <button
        className={`tool-btn ${feedback === 'up' ? 'on' : ''}`}
        type="button"
        aria-label="Útil"
        aria-pressed={feedback === 'up'}
        onClick={() => onFeedback?.('up')}
        disabled={!onFeedback}
      >
        <svg
          className="lu lu-sm"
          viewBox="0 0 24 24"
          aria-hidden="true"
          fill={feedback === 'up' ? 'currentColor' : 'none'}
        >
          <path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3zM7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3" />
        </svg>
      </button>
      <button
        className={`tool-btn ${feedback === 'down' ? 'on' : ''}`}
        type="button"
        aria-label="Não útil"
        aria-pressed={feedback === 'down'}
        onClick={() => onFeedback?.('down')}
        disabled={!onFeedback}
      >
        <svg
          className="lu lu-sm"
          viewBox="0 0 24 24"
          aria-hidden="true"
          fill={feedback === 'down' ? 'currentColor' : 'none'}
        >
          <path d="M10 15v4a3 3 0 0 0 3 3l4-9V2H5.72a2 2 0 0 0-2 1.7l-1.38 9a2 2 0 0 0 2 2.3zM17 2h3a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-3" />
        </svg>
      </button>
    </div>
  );
}

const DISCLAIMER = (when: string) =>
  `Dados extraídos do Portal da Transparência em ${when}. Confira sempre na fonte original.`;

export function Answer({
  children,
  streaming,
  asOf = '06/05/2026',
  followUps,
  onFollowUp,
  sharePayload,
  cardData,
  onCopy,
  onRetry,
  onFeedback,
  feedback,
  lede,
  onSimplify,
  simplified,
  simplifyBusy,
  speakable,
}: {
  children: ReactNode;
  streaming?: boolean;
  asOf?: string;
  followUps?: string[];
  onFollowUp?: (q: string) => void;
  sharePayload?: SharePayload;
  cardData?: AnswerCardData;
  onCopy?: () => void;
  onRetry?: () => void;
  onFeedback?: (kind: 'up' | 'down') => void;
  feedback?: 'up' | 'down' | null;
  lede?: string;
  onSimplify?: () => void;
  simplified?: boolean;
  simplifyBusy?: boolean;
  speakable?: string;
}) {
  return (
    <div className="answer">
      {lede && (
        <div className="answer-lede">
          <span className="answer-lede-eyebrow">Por que isso importa</span>
          <span className="answer-lede-text">{lede}</span>
        </div>
      )}
      {children}
      {streaming && <span className="cursor" />}
      <div className="disclaimer">{DISCLAIMER(asOf)}</div>
      <AnswerToolbar
        {...(sharePayload ? { sharePayload } : {})}
        {...(cardData ? { cardData } : {})}
        {...(onCopy ? { onCopy } : {})}
        {...(onRetry ? { onRetry } : {})}
        {...(onFeedback ? { onFeedback } : {})}
        {...(feedback ? { feedback } : {})}
        {...(onSimplify ? { onSimplify } : {})}
        {...(simplified ? { simplified: true } : {})}
        {...(simplifyBusy ? { simplifyBusy: true } : {})}
        {...(speakable ? { speakable } : {})}
      />
      {followUps && followUps.length > 0 && onFollowUp && (
        <div className="follow-ups" aria-label="Sugestões de continuação">
          {followUps.map((q) => (
            <button key={q} type="button" className="suggest-chip" onClick={() => onFollowUp(q)}>
              {q}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function renderBlock(
  block: AnswerBlock,
  i: number,
  opts?: { topicSlug?: string; onUfPick?: (uf: string, name: string) => void },
) {
  const slug = opts?.topicSlug;
  switch (block.kind) {
    case 'lead':
      return (
        <div className="lead" key={i}>
          <GlossaryText>{block.text}</GlossaryText>
        </div>
      );
    case 'body':
      return (
        <div className="body" key={i}>
          <GlossaryText>{block.text}</GlossaryText>
        </div>
      );
    case 'callout':
      return (
        <BlockExport key={i} kind="callout" {...(slug ? { topicSlug: slug } : {})}>
          <CalloutData
            eyebrow={block.eyebrow}
            number={block.number}
            label={block.label}
            {...(block.comparison ? { comparison: block.comparison } : {})}
          />
        </BlockExport>
      );
    case 'bar-chart':
      return (
        <BlockExport key={i} kind="bar-chart" {...(slug ? { topicSlug: slug } : {})}>
          <BarChart
            rows={block.rows}
            {...(block.accentIdx !== undefined ? { accentIdx: block.accentIdx } : {})}
          />
        </BlockExport>
      );
    case 'line-chart':
      return (
        <BlockExport key={i} kind="line-chart" {...(slug ? { topicSlug: slug } : {})}>
          <LineChart
            rows={block.rows}
            {...(block.accentIdx !== undefined ? { accentIdx: block.accentIdx } : {})}
          />
        </BlockExport>
      );
    case 'map-br':
      return (
        <BlockExport key={i} kind="map-br" {...(slug ? { topicSlug: slug } : {})}>
          <MapBR rows={block.rows} {...(opts?.onUfPick ? { onPick: opts.onUfPick } : {})} />
        </BlockExport>
      );
    case 'data-table':
      return (
        <BlockExport key={i} kind="data-table" {...(slug ? { topicSlug: slug } : {})}>
          <DataTable headers={block.headers} rows={block.rows} />
        </BlockExport>
      );
  }
}
