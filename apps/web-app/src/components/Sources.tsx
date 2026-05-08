import { useState } from 'react';
import { relativePtBr } from '../lib/time';
import type { Source } from '../types';
import { SourceDrawer } from './SourceDrawer';

const STALE_DAYS = 30;

function isStale(rel: string): boolean {
  if (/meses|ano/.test(rel)) return true;
  const m = /^há\s+(\d+)\s+dias$/.exec(rel);
  return !!(m && Number(m[1]) > STALE_DAYS);
}

export function Sources({
  sources,
  onRefresh,
  refreshing,
}: {
  sources: Source[];
  onRefresh?: () => void;
  refreshing?: boolean;
}) {
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const open = openIndex !== null ? sources[openIndex] : null;
  const anyStale = sources.some((s) => {
    const rel = relativePtBr(s.date);
    return rel ? isStale(rel) : false;
  });

  return (
    <aside className="sources">
      <div className="sources-head">
        <span className="title">Fontes</span>
        <span className="count">{sources.length} documentos</span>
      </div>
      {anyStale && onRefresh && (
        <button
          type="button"
          className="sources-refresh"
          onClick={onRefresh}
          disabled={refreshing}
          aria-label="Atualizar com dados mais recentes do Portal"
        >
          <svg className="lu lu-sm" viewBox="0 0 24 24" aria-hidden="true">
            <polyline points="1 4 1 10 7 10" />
            <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
          </svg>
          {refreshing ? 'Atualizando…' : 'Atualizar com dados mais recentes'}
        </button>
      )}
      {sources.map((s, i) => {
        const rel = relativePtBr(s.date);
        const ageBadgeClass = rel && isStale(rel) ? 'age stale' : 'age';
        return (
          <button
            type="button"
            className="source source-button"
            key={`${s.url}-${i}`}
            onClick={() => setOpenIndex(i)}
            aria-label={`Ver detalhe da fonte ${i + 1}: ${s.name}`}
          >
            <div className="head">
              <span className="num">{String(i + 1).padStart(2, '0')}</span>
              <span className="date">{s.date}</span>
              {rel && <span className={ageBadgeClass}>· {rel}</span>}
              {s.kind && <span className="source-kind-pill">{s.kind}</span>}
            </div>
            <div className="name">{s.name}</div>
            <div className="url">{s.url}</div>
          </button>
        );
      })}
      {open && openIndex !== null && (
        <SourceDrawer source={open} index={openIndex} onClose={() => setOpenIndex(null)} />
      )}
    </aside>
  );
}
