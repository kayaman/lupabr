import { useState } from 'react';
import { relativePtBr } from '../lib/time';
import type { Source } from '../types';
import { SourceDrawer } from './SourceDrawer';

const STALE_DAYS = 30;

export function Sources({ sources }: { sources: Source[] }) {
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const open = openIndex !== null ? sources[openIndex] : null;

  return (
    <aside className="sources">
      <div className="sources-head">
        <span className="title">Fontes</span>
        <span className="count">{sources.length} documentos</span>
      </div>
      {sources.map((s, i) => {
        const rel = relativePtBr(s.date);
        const stale = rel
          ? /^há\s+(\d+)\s+dias$/.test(rel) && Number(rel.match(/\d+/)?.[0]) > STALE_DAYS
          : false;
        const ageBadgeClass = stale || /meses|ano/.test(rel ?? '') ? 'age stale' : 'age';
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
