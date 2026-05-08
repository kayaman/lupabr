import { useState } from 'react';
import type { Source } from '../types';
import { SourceDrawer } from './SourceDrawer';

export function Sources({ sources }: { sources: Source[] }) {
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const open = openIndex !== null ? sources[openIndex] : null;

  return (
    <aside className="sources">
      <div className="sources-head">
        <span className="title">Fontes</span>
        <span className="count">{sources.length} documentos</span>
      </div>
      {sources.map((s, i) => (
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
            {s.kind && <span className="source-kind-pill">{s.kind}</span>}
          </div>
          <div className="name">{s.name}</div>
          <div className="url">{s.url}</div>
        </button>
      ))}
      {open && openIndex !== null && (
        <SourceDrawer source={open} index={openIndex} onClose={() => setOpenIndex(null)} />
      )}
    </aside>
  );
}
