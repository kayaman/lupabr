import logoMarkUrl from '@design-system/assets/logo-mark.svg';
import { useEffect, useRef, useState } from 'react';
import { logout } from '../lib/auth';
import { passkeysSupported } from '../lib/passkey';
import { PasskeyModal } from './PasskeyModal';

type HeaderProps = {
  initials?: string;
  /** When falsy the avatar is decorative; otherwise it opens a per-account
   *  dropdown (passkeys + logout). NF PWA-6 phase 2: passkey management
   *  lives here so a signed-in admin can enroll Face ID / Touch ID without
   *  a Settings page. */
  email?: string | null;
};

export function Header({ initials = 'MS', email }: HeaderProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [passkeyOpen, setPasskeyOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  // Click-outside to close. Bound only while open.
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [menuOpen]);

  const canManagePasskeys = !!email && passkeysSupported();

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
        <div className="account-menu" ref={menuRef}>
          <button
            type="button"
            className="avatar"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label={email ? `Conta · ${email}` : 'Conta'}
            onClick={() => email && setMenuOpen((v) => !v)}
            disabled={!email}
          >
            {initials}
          </button>
          {menuOpen && email && (
            <div className="account-dropdown" role="menu">
              <div className="account-dropdown-email" title={email}>
                {email}
              </div>
              {canManagePasskeys && (
                <button
                  type="button"
                  role="menuitem"
                  className="account-dropdown-item"
                  onClick={() => {
                    setMenuOpen(false);
                    setPasskeyOpen(true);
                  }}
                >
                  <svg className="lu lu-sm" viewBox="0 0 24 24" aria-hidden="true">
                    <rect x="3" y="11" width="18" height="11" rx="2" />
                    <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                  </svg>
                  Passkeys
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                className="account-dropdown-item"
                onClick={() => {
                  setMenuOpen(false);
                  void logout();
                }}
              >
                <svg className="lu lu-sm" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                  <polyline points="16 17 21 12 16 7" />
                  <line x1="21" y1="12" x2="9" y2="12" />
                </svg>
                Sair
              </button>
            </div>
          )}
        </div>
      </div>
      {passkeyOpen && <PasskeyModal onClose={() => setPasskeyOpen(false)} />}
    </header>
  );
}
