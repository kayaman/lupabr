import logoMarkUrl from '@design-system/assets/logo-mark.svg';
import { type FormEvent, useState } from 'react';
import { OPEN_ACCESS } from '../lib/admin';
import { GOOGLE_SIGNIN_ENABLED, login, loginWithGoogle } from '../lib/auth';
import '../styles/landing.css';

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? 'https://api.lupabr.com').replace(/\/$/, '');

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
    <div className="landing">
      <header className="landing-header">
        <div className="landing-header-inner">
          <a className="landing-brand" href="/" aria-label="Lupa Brasil, início">
            <img src={logoMarkUrl} alt="" width="36" height="36" />
            <span className="landing-wordmark">
              Lupa<span>.</span>
            </span>
            <span className="landing-brand-country">Brasil</span>
          </a>
          {!isSignedIn && (
            <button className="landing-login" type="button" onClick={() => void login()}>
              Entrar <span aria-hidden="true">↗</span>
            </button>
          )}
        </div>
      </header>

      <main className="landing-main">
        <section className="landing-hero" aria-labelledby="landing-title">
          <div className="landing-hero-copy">
            <div className="landing-kicker">
              <span /> Pesquisa pública
            </div>
            <h1 id="landing-title">
              Uma nova visão sobre o <em>gasto público.</em>
            </h1>
            <p>
              Faça perguntas sobre os dados do governo federal e explore respostas com fontes
              verificáveis do Portal da Transparência.
            </p>
            {isSignedIn ? (
              <div className="landing-account">
                <strong>Acesso em beta privado</strong>
                <span>Você está conectado como {signedInEmail}.</span>
                <button type="button" className="landing-text-button" onClick={() => onLogout?.()}>
                  Sair da conta
                </button>
              </div>
            ) : OPEN_ACCESS ? (
              <div className="landing-actions">
                {GOOGLE_SIGNIN_ENABLED ? (
                  <button
                    className="landing-primary"
                    type="button"
                    onClick={() => void loginWithGoogle()}
                  >
                    Continuar com o Google <span aria-hidden="true">→</span>
                  </button>
                ) : (
                  <button className="landing-primary" type="button" onClick={() => void login()}>
                    Começar agora <span aria-hidden="true">→</span>
                  </button>
                )}
                <button className="landing-text-button" type="button" onClick={() => void login()}>
                  {GOOGLE_SIGNIN_ENABLED ? 'Entrar com email' : 'Já tenho conta'}
                </button>
              </div>
            ) : (
              <div className="landing-actions">
                <a className="landing-primary" href="#lista-de-espera">
                  Entrar na lista de espera <span aria-hidden="true">→</span>
                </a>
                <button className="landing-text-button" type="button" onClick={() => void login()}>
                  Já tenho acesso
                </button>
              </div>
            )}
          </div>

          <div className="landing-visual" aria-label="Exemplo ilustrativo de uma resposta da Lupa">
            <div className="landing-visual-top">
              <span>
                <span className="landing-live-dot" /> Exemplo de análise
              </span>
              <span className="landing-visual-index">LUPA / 01</span>
            </div>
            <div className="landing-question">
              <span className="landing-question-icon" aria-hidden="true">
                ?
              </span>
              <span>Como evoluíram os gastos com diárias da Saúde?</span>
            </div>
            <div className="landing-chart-card">
              <div className="landing-chart-label">Saúde · Diárias</div>
              <div className="landing-chart-title">Evolução dos gastos</div>
              <svg
                className="landing-chart"
                viewBox="0 0 360 145"
                role="img"
                aria-label="Gráfico ilustrativo de evolução ao longo de cinco anos"
              >
                <defs>
                  <linearGradient id="landing-chart-fill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#f4c400" stopOpacity=".38" />
                    <stop offset="100%" stopColor="#f4c400" stopOpacity="0" />
                  </linearGradient>
                </defs>
                {[22, 55, 88, 121].map((y) => (
                  <line
                    key={y}
                    x1="4"
                    x2="356"
                    y1={y}
                    y2={y}
                    stroke="#dce4ed"
                    strokeDasharray="3 4"
                  />
                ))}
                <path
                  d="M5 111 L86 89 L170 99 L255 51 L355 23 L355 139 L5 139 Z"
                  fill="url(#landing-chart-fill)"
                />
                <path
                  d="M5 111 L86 89 L170 99 L255 51 L355 23"
                  fill="none"
                  stroke="#176b3f"
                  strokeWidth="3.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                {[
                  [5, 111],
                  [86, 89],
                  [170, 99],
                  [255, 51],
                  [355, 23],
                ].map(([x, y]) => (
                  <circle
                    key={x}
                    cx={x}
                    cy={y}
                    r="4.5"
                    fill="#fff"
                    stroke="#176b3f"
                    strokeWidth="2.5"
                  />
                ))}
              </svg>
              <div className="landing-chart-years" aria-hidden="true">
                <span>2020</span>
                <span>2021</span>
                <span>2022</span>
                <span>2023</span>
                <span>2024</span>
              </div>
              <div className="landing-source">
                <span aria-hidden="true">↗</span> Fonte · Portal da Transparência
              </div>
            </div>
            <div className="landing-visual-caption">Visualização ilustrativa</div>
          </div>
        </section>

        <section className="landing-features" aria-label="Como a Lupa ajuda">
          <article>
            <span className="landing-feature-number">01</span>
            <div>
              <h2>Pergunte</h2>
              <p>Explore contratos, despesas e órgãos em linguagem natural.</p>
            </div>
          </article>
          <article>
            <span className="landing-feature-number">02</span>
            <div>
              <h2>Compare</h2>
              <p>Veja séries históricas e diferenças em gráficos claros.</p>
            </div>
          </article>
          <article>
            <span className="landing-feature-number">03</span>
            <div>
              <h2>Confira</h2>
              <p>Acesse as fontes e acompanhe a origem de cada resposta.</p>
            </div>
          </article>
        </section>

        {!isSignedIn && !OPEN_ACCESS && (
          <section
            className="landing-waitlist"
            id="lista-de-espera"
            aria-labelledby="waitlist-title"
          >
            <div>
              <div className="landing-kicker">
                <span /> Beta privado
              </div>
              <h2 id="waitlist-title">Receba acesso à Lupa.</h2>
              <p>
                Estamos liberando o acesso aos poucos. Deixe seu email para receber uma notificação.
              </p>
            </div>
            <div className="landing-form-panel">
              {status === 'success' ? (
                <output className="waitlist-success" aria-live="polite">
                  <strong>Você está na lista.</strong>
                  <p>Te avisamos por email quando o acesso abrir.</p>
                </output>
              ) : (
                <form className="waitlist-form" onSubmit={submit}>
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
            </div>
          </section>
        )}
      </main>
      <footer className="landing-footer">Lupa Brasil · Pesquisa com dados públicos federais</footer>
    </div>
  );
}
