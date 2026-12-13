import { type FormEvent, useState } from 'react';
import { login } from '../lib/auth';

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? 'https://api.lupabr.magj.dev').replace(/\/$/, '');

type Status = 'idle' | 'submitting' | 'success' | 'rate_limited' | 'error';

const ROLES = ['Jornalista', 'Pesquisador(a)', 'Servidor(a) público(a)', 'Outro'];

type Props = {
  /** When set, render the "logged in but not admin yet" variant. */
  signedInEmail?: string;
  onLogout?: () => void;
};

export function WaitlistGate({ signedInEmail, onLogout }: Props = {}) {
  const [email, setEmail] = useState(signedInEmail ?? '');
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [status, setStatus] = useState<Status>('idle');

  const isSignedIn = Boolean(signedInEmail);

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (status === 'submitting') return;
    if (!email.trim()) return;
    setStatus('submitting');
    try {
      const res = await fetch(`${API_BASE}/waitlist`, {
        method: 'POST',
        credentials: 'omit',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim(),
          ...(name.trim() ? { name: name.trim() } : {}),
          ...(role ? { role } : {}),
        }),
      });
      if (res.ok) {
        setStatus('success');
        return;
      }
      if (res.status === 429) {
        setStatus('rate_limited');
        return;
      }
      setStatus('error');
    } catch {
      setStatus('error');
    }
  };

  return (
    <div className="waitlist-shell">
      <div className="waitlist-card">
        <div className="waitlist-eyebrow">Beta privado</div>
        {isSignedIn ? (
          <>
            <h1 className="waitlist-title">Sua conta ainda não tem acesso.</h1>
            <p className="waitlist-lead">
              Você está logado como <strong>{signedInEmail}</strong>. Lupa está em beta privado.
              Avisaremos quando seu acesso for liberado.
            </p>
            <div className="waitlist-foot">
              <button type="button" className="btn-ghost-sm" onClick={() => onLogout?.()}>
                Sair
              </button>
            </div>
          </>
        ) : (
          <>
            <h1 className="waitlist-title">Lupa está em desenvolvimento.</h1>
            <p className="waitlist-lead">
              Estamos abrindo o acesso aos poucos. Deixe seu email e te avisamos assim que
              liberarmos.
            </p>

            {status === 'success' ? (
              <output className="waitlist-success" aria-live="polite">
                <strong>Você está na lista.</strong>
                <p>Te avisamos por email quando o acesso abrir.</p>
              </output>
            ) : (
              <form className="waitlist-form" onSubmit={submit} noValidate>
                <label className="waitlist-label">
                  <span>Email</span>
                  <input
                    type="email"
                    inputMode="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="voce@exemplo.com"
                    disabled={status === 'submitting'}
                  />
                </label>
                <label className="waitlist-label">
                  <span>Nome (opcional)</span>
                  <input
                    type="text"
                    autoComplete="name"
                    maxLength={100}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    disabled={status === 'submitting'}
                  />
                </label>
                <label className="waitlist-label">
                  <span>Perfil (opcional)</span>
                  <select
                    value={role}
                    onChange={(e) => setRole(e.target.value)}
                    disabled={status === 'submitting'}
                  >
                    <option value="">—</option>
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </label>

                {status === 'rate_limited' && (
                  <div className="waitlist-error" role="alert">
                    Muitas tentativas. Tente novamente mais tarde.
                  </div>
                )}
                {status === 'error' && (
                  <div className="waitlist-error" role="alert">
                    Não foi possível enviar agora. Tente novamente em instantes.
                  </div>
                )}

                <button
                  type="submit"
                  className="btn-primary-sm waitlist-submit"
                  disabled={status === 'submitting' || !email.trim()}
                >
                  {status === 'submitting' ? 'Enviando…' : 'Entrar na lista de espera'}
                </button>
              </form>
            )}

            <div className="waitlist-foot">
              <button type="button" className="btn-ghost-sm" onClick={() => void login()}>
                Já tenho acesso · Entrar
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
