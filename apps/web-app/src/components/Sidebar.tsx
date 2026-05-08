import type { ConversationSummary } from '../types';

type SidebarProps = {
  active: string | null;
  conversations: ConversationSummary[];
  onSelect: (id: string) => void;
  onNew: () => void;
  onStar: (id: string, starred: boolean) => void;
};

const TODAY_CUTOFF_HOURS = 24;

function partition(conversations: ConversationSummary[]) {
  const starred: ConversationSummary[] = [];
  const today: ConversationSummary[] = [];
  const past: ConversationSummary[] = [];
  for (const c of conversations) {
    if (c.starred) {
      starred.push(c);
      continue;
    }
    const recent = /^(agora|\d+\s*(min|h))$/i.test(c.meta);
    (recent ? today : past).push(c);
  }
  void TODAY_CUTOFF_HOURS;
  return { starred, today, past };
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

function Row({
  c,
  active,
  onSelect,
  onStar,
}: {
  c: ConversationSummary;
  active: boolean;
  onSelect: (id: string) => void;
  onStar: (id: string, starred: boolean) => void;
}) {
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

export function Sidebar({ active, conversations, onSelect, onNew, onStar }: SidebarProps) {
  const { starred, today, past } = partition(conversations);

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
            <Row key={c.id} c={c} active={active === c.id} onSelect={onSelect} onStar={onStar} />
          ))}
        </div>
      )}

      {today.length > 0 && (
        <div className="side-section">
          <div className="side-eyebrow">Hoje</div>
          {today.map((c) => (
            <Row key={c.id} c={c} active={active === c.id} onSelect={onSelect} onStar={onStar} />
          ))}
        </div>
      )}

      {past.length > 0 && (
        <div className="side-section">
          <div className="side-eyebrow">Anteriores</div>
          {past.map((c) => (
            <Row key={c.id} c={c} active={active === c.id} onSelect={onSelect} onStar={onStar} />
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
