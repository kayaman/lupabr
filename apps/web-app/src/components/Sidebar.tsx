import { NavLink } from 'react-router-dom';
import type { OwnerShareItem } from '../lib/api';
import type { ConversationSummary } from '../types';

type SidebarProps = {
  conversations: ConversationSummary[];
  onNew: () => void;
  onStar: (id: string, starred: boolean) => void;
  onCollection: (id: string, collection: string | null) => void;
  // NF-F-4 phase 2: active public-share tokens for the owner. Empty array
  // (the default) hides the section.
  shares?: OwnerShareItem[];
  onRevokeShare?: (conversationId: string, token: string) => void;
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
  onStar,
  onCollection,
}: {
  c: ConversationSummary;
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
    if (next === null) return;
    const trimmed = next.trim();
    onCollection(c.id, trimmed.length > 0 ? trimmed : null);
  };

  return (
    <div className="side-item-row">
      <NavLink
        to={`/c/${c.id}`}
        className={({ isActive }) => `side-item ${isActive ? 'active' : ''}`}
      >
        <ChatIcon />
        <span className="label">{c.label}</span>
        <span className="meta">{c.meta}</span>
      </NavLink>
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

const LinkIcon = () => (
  <svg className="lu lu-sm" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
    <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
  </svg>
);

function ShareRow({
  item,
  onRevoke,
}: {
  item: OwnerShareItem;
  onRevoke: (conversationId: string, token: string) => void;
}) {
  const expires = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short' }).format(
    new Date(item.expiresAt * 1000),
  );
  return (
    <div className="side-item-row side-share-row">
      <a
        className="side-item"
        href={item.url}
        target="_blank"
        rel="noopener noreferrer"
        title={item.url}
      >
        <LinkIcon />
        <span className="label">{item.conversationLabel || 'Conversa compartilhada'}</span>
        <span className="meta">até {expires}</span>
      </a>
      <button
        className="side-revoke"
        type="button"
        onClick={() => onRevoke(item.conversationId, item.token)}
        aria-label="Revogar link público"
        title="Revogar link"
      >
        <svg className="lu lu-sm" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M3 6h18" />
          <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
          <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
        </svg>
      </button>
    </div>
  );
}

export function Sidebar({
  conversations,
  onNew,
  onStar,
  onCollection,
  shares,
  onRevokeShare,
}: SidebarProps) {
  const { starred, collections, today, past } = partition(conversations);
  const activeShares = shares ?? [];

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
            <Row key={c.id} c={c} onStar={onStar} onCollection={onCollection} />
          ))}
        </div>
      )}

      {collections.map((bucket) => (
        <div className="side-section" key={`coll-${bucket.name}`}>
          <div className="side-eyebrow">{bucket.name}</div>
          {bucket.items.map((c) => (
            <Row key={c.id} c={c} onStar={onStar} onCollection={onCollection} />
          ))}
        </div>
      ))}

      {today.length > 0 && (
        <div className="side-section">
          <div className="side-eyebrow">Hoje</div>
          {today.map((c) => (
            <Row key={c.id} c={c} onStar={onStar} onCollection={onCollection} />
          ))}
        </div>
      )}

      {past.length > 0 && (
        <div className="side-section">
          <div className="side-eyebrow">Anteriores</div>
          {past.map((c) => (
            <Row key={c.id} c={c} onStar={onStar} onCollection={onCollection} />
          ))}
        </div>
      )}

      {activeShares.length > 0 && onRevokeShare && (
        <div className="side-section">
          <div className="side-eyebrow">Compartilhados</div>
          {activeShares.map((s) => (
            <ShareRow key={s.token} item={s} onRevoke={onRevokeShare} />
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
