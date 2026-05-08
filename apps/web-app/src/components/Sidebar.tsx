import type { ConversationSummary } from '../types';

type SidebarProps = {
  active: string | null;
  conversations: ConversationSummary[];
  onSelect: (id: string) => void;
  onNew: () => void;
  onStar: (id: string, starred: boolean) => void;
  onCollection: (id: string, collection: string | null) => void;
};

const TODAY_CUTOFF_HOURS = 24;

type Buckets = {
  starred: ConversationSummary[];
  collections: { name: string; items: ConversationSummary[] }[];
  today: ConversationSummary[];
  past: ConversationSummary[];
};

function partition(conversations: ConversationSummary[]): Buckets {
  const starred: ConversationSummary[] = [];
  const today: ConversationSummary[] = [];
  const past: ConversationSummary[] = [];
  // Insertion-ordered map so older collection names stay together at the top.
  const colls = new Map<string, ConversationSummary[]>();
  for (const c of conversations) {
    if (c.starred) {
      starred.push(c);
      continue;
    }
    if (c.collection) {
      const arr = colls.get(c.collection) ?? [];
      arr.push(c);
      colls.set(c.collection, arr);
      continue;
    }
    const recent = /^(agora|\d+\s*(min|h))$/i.test(c.meta);
    (recent ? today : past).push(c);
  }
  void TODAY_CUTOFF_HOURS;
  return {
    starred,
    collections: Array.from(colls.entries())
      .sort(([a], [b]) => a.localeCompare(b, 'pt-BR'))
      .map(([name, items]) => ({ name, items })),
    today,
    past,
  };
}

const ChatIcon = () => (
  <svg className="lu lu-sm" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
  </svg>
);

const StarIcon = ({ filled }: { filled: boolean }) => (
  <svg
    className="lu lu-sm"
    viewBox="0 0 24 24"
    aria-hidden="true"
    fill={filled ? 'currentColor' : 'none'}
  >
    <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
  </svg>
);

const FolderIcon = ({ filled }: { filled: boolean }) => (
  <svg
    className="lu lu-sm"
    viewBox="0 0 24 24"
    aria-hidden="true"
    fill={filled ? 'currentColor' : 'none'}
  >
    <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
  </svg>
);

function Row({
  c,
  active,
  onSelect,
  onStar,
  onCollection,
}: {
  c: ConversationSummary;
  active: boolean;
  onSelect: (id: string) => void;
  onStar: (id: string, starred: boolean) => void;
  onCollection: (id: string, collection: string | null) => void;
}) {
  // NF-G-1 phase 2: window.prompt() keeps the v2 UX simple. Empty/cancel
  // removes the conversation from any collection. Real popover picker
  // can replace this once we see real usage.
  const promptCollection = (e: React.MouseEvent) => {
    e.stopPropagation();
    const next = window.prompt(
      c.collection
        ? `Mover "${c.label}" para qual coleção? (deixe em branco para remover)`
        : `Salvar "${c.label}" em qual coleção?`,
      c.collection ?? '',
    );
    if (next === null) return; // user cancelled
    const trimmed = next.trim();
    onCollection(c.id, trimmed.length > 0 ? trimmed : null);
  };

  return (
    <div className={`side-item-row ${active ? 'active' : ''}`}>
      <button
        className={`side-item ${active ? 'active' : ''}`}
        onClick={() => onSelect(c.id)}
        type="button"
      >
        <ChatIcon />
        <span className="label">{c.label}</span>
        <span className="meta">{c.meta}</span>
      </button>
      <button
        className={`side-folder ${c.collection ? 'on' : ''}`}
        onClick={promptCollection}
        type="button"
        aria-label={c.collection ? `Em coleção "${c.collection}"` : 'Salvar em coleção'}
        aria-pressed={!!c.collection}
        title={c.collection ? `Coleção: ${c.collection}` : 'Salvar em coleção'}
      >
        <FolderIcon filled={!!c.collection} />
      </button>
      <button
        className={`side-star ${c.starred ? 'on' : ''}`}
        onClick={(e) => {
          e.stopPropagation();
          onStar(c.id, !c.starred);
        }}
        type="button"
        aria-label={c.starred ? 'Remover dos estrelados' : 'Estrelar'}
        aria-pressed={!!c.starred}
        title={c.starred ? 'Remover dos estrelados' : 'Estrelar'}
      >
        <StarIcon filled={!!c.starred} />
      </button>
    </div>
  );
}

export function Sidebar({
  active,
  conversations,
  onSelect,
  onNew,
  onStar,
  onCollection,
}: SidebarProps) {
  const { starred, collections, today, past } = partition(conversations);

  return (
    <aside className="sidebar">
      <button className="btn-new" onClick={onNew} type="button">
        <svg className="lu lu-sm" viewBox="0 0 24 24" aria-hidden="true">
          <line x1="12" y1="5" x2="12" y2="19" />
          <line x1="5" y1="12" x2="19" y2="12" />
        </svg>
        Nova conversa
      </button>

      {starred.length > 0 && (
        <div className="side-section">
          <div className="side-eyebrow">Estrelados</div>
          {starred.map((c) => (
            <Row
              key={c.id}
              c={c}
              active={active === c.id}
              onSelect={onSelect}
              onStar={onStar}
              onCollection={onCollection}
            />
          ))}
        </div>
      )}

      {collections.map((bucket) => (
        <div className="side-section" key={`coll-${bucket.name}`}>
          <div className="side-eyebrow">{bucket.name}</div>
          {bucket.items.map((c) => (
            <Row
              key={c.id}
              c={c}
              active={active === c.id}
              onSelect={onSelect}
              onStar={onStar}
              onCollection={onCollection}
            />
          ))}
        </div>
      ))}

      {today.length > 0 && (
        <div className="side-section">
          <div className="side-eyebrow">Hoje</div>
          {today.map((c) => (
            <Row
              key={c.id}
              c={c}
              active={active === c.id}
              onSelect={onSelect}
              onStar={onStar}
              onCollection={onCollection}
            />
          ))}
        </div>
      )}

      {past.length > 0 && (
        <div className="side-section">
          <div className="side-eyebrow">Anteriores</div>
          {past.map((c) => (
            <Row
              key={c.id}
              c={c}
              active={active === c.id}
              onSelect={onSelect}
              onStar={onStar}
              onCollection={onCollection}
            />
          ))}
        </div>
      )}

      <div style={{ flex: 1 }} />

      <div
        className="side-section"
        style={{ borderTop: '1px solid var(--ink-200)', paddingTop: 8 }}
      >
        <button className="side-item" type="button">
          <svg className="lu lu-sm" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
          <span className="label">Configurações</span>
        </button>
      </div>
    </aside>
  );
}
