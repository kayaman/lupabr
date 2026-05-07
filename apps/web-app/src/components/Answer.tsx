import type { ReactNode } from 'react';
import type { AnswerBlock, BarRow, TableHeader } from '../types';

export function CalloutData({
  eyebrow,
  number,
  label,
}: {
  eyebrow: string;
  number: string;
  label: string;
}) {
  return (
    <div className="callout-data">
      <div className="eyebrow">{eyebrow}</div>
      <div className="number">{number}</div>
      <div className="label">{label}</div>
    </div>
  );
}

export function BarChart({ rows, accentIdx = 0 }: { rows: BarRow[]; accentIdx?: number }) {
  const max = Math.max(...rows.map((r) => r.value));
  return (
    <div className="bar-chart">
      {rows.map((r, i) => (
        <div className="bar-row" key={r.label}>
          <div className="ministry">{r.label}</div>
          <div className={`bar ${i === accentIdx ? 'amber' : ''}`}>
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

export function AnswerToolbar() {
  return (
    <div className="answer-toolbar">
      <button className="tool-btn" type="button">
        <svg className="lu lu-sm" viewBox="0 0 24 24" aria-hidden="true">
          <rect x="9" y="9" width="13" height="13" rx="2" />
          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
        </svg>
        Copiar
      </button>
      <button className="tool-btn" type="button">
        <svg className="lu lu-sm" viewBox="0 0 24 24" aria-hidden="true">
          <polyline points="1 4 1 10 7 10" />
          <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
        </svg>
        Refazer
      </button>
      <button className="tool-btn" type="button">
        <svg className="lu lu-sm" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="18" cy="5" r="3" />
          <circle cx="6" cy="12" r="3" />
          <circle cx="18" cy="19" r="3" />
          <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
          <line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
        </svg>
        Compartilhar
      </button>
      <div style={{ flex: 1 }} />
      <button className="tool-btn" type="button" aria-label="Útil">
        <svg className="lu lu-sm" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3zM7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3" />
        </svg>
      </button>
      <button className="tool-btn" type="button" aria-label="Não útil">
        <svg className="lu lu-sm" viewBox="0 0 24 24" aria-hidden="true">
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
}: {
  children: ReactNode;
  streaming?: boolean;
  asOf?: string;
}) {
  return (
    <div className="answer">
      {children}
      {streaming && <span className="cursor" />}
      <div className="disclaimer">{DISCLAIMER(asOf)}</div>
      <AnswerToolbar />
    </div>
  );
}

export function renderBlock(block: AnswerBlock, i: number) {
  switch (block.kind) {
    case 'lead':
      return (
        <div className="lead" key={i}>
          {block.text}
        </div>
      );
    case 'body':
      return (
        <div className="body" key={i}>
          {block.text}
        </div>
      );
    case 'callout':
      return (
        <CalloutData key={i} eyebrow={block.eyebrow} number={block.number} label={block.label} />
      );
    case 'bar-chart':
      return (
        <BarChart
          key={i}
          rows={block.rows}
          {...(block.accentIdx !== undefined ? { accentIdx: block.accentIdx } : {})}
        />
      );
    case 'data-table':
      return <DataTable key={i} headers={block.headers} rows={block.rows} />;
  }
}
