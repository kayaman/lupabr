import logoMarkUrl from '@design-system/assets/logo-mark.svg';

type HeaderProps = { initials?: string };

export function Header({ initials = 'MS' }: HeaderProps) {
  return (
    <header className="app-header">
      <div className="brand">
        <img className="brand-mark" src={logoMarkUrl} alt="" />
        Lupa<span className="dot">.</span>
        <span
          style={{
            fontFamily: 'var(--font-sans)',
            fontSize: 12,
            fontWeight: 600,
            letterSpacing: '0.18em',
            color: 'var(--ink-500)',
            marginLeft: 8,
          }}
        >
          BRASIL
        </span>
      </div>
      <div className="header-actions">
        <button className="icon-btn" title="Buscar" type="button">
          <svg className="lu" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <line x1="16.5" y1="16.5" x2="21" y2="21" />
          </svg>
        </button>
        <button className="icon-btn" title="Ajuda" type="button">
          <svg className="lu" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="10" />
            <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
            <line x1="12" y1="17" x2="12.01" y2="17" />
          </svg>
        </button>
        <div className="avatar" aria-label="Conta">
          {initials}
        </div>
      </div>
    </header>
  );
}
