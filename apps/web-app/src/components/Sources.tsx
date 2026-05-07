import type { Source } from '../types';

export function Sources({ sources }: { sources: Source[] }) {
  return (
    <aside className="sources">
      <div className="sources-head">
        <span className="title">Fontes</span>
        <span className="count">{sources.length} documentos</span>
      </div>
      {sources.map((s, i) => (
        <div className="source" key={`${s.url}-${i}`}>
          <div className="head">
            <span className="num">{String(i + 1).padStart(2, '0')}</span>
            <span className="date">{s.date}</span>
          </div>
          <div className="name">{s.name}</div>
          <a
            className="url"
            href={s.url.startsWith('http') ? s.url : `https://${s.url}`}
            target="_blank"
            rel="noreferrer noopener"
          >
            {s.url}
          </a>
        </div>
      ))}
    </aside>
  );
}
