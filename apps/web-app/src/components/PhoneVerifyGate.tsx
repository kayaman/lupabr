import { type ReactNode, useCallback, useEffect, useState } from 'react';
import {
  getPhoneVerified,
  requestPhoneVerificationCode,
  submitPhoneVerificationCode,
} from '../lib/auth';

type Status = 'checking' | 'verified' | 'awaiting_send' | 'awaiting_code' | 'error';

type Props = {
  children: ReactNode;
};

/**
 * Closed-beta: blocks the chat UI until the signed-in user has verified the
 * phone number on their Cognito profile. Email is verified at sign-up by
 * Cognito's hosted UI; phone is verified post-sign-in here.
 */
export function PhoneVerifyGate({ children }: Props) {
  const [status, setStatus] = useState<Status>('checking');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async (forceRefresh = false) => {
    const verified = await getPhoneVerified({ forceRefresh });
    if (verified === null) {
      // Not signed in — let the rest of the app handle the auth state.
      setStatus('verified');
      return;
    }
    setStatus(verified ? 'verified' : 'awaiting_send');
  }, []);

  useEffect(() => {
    void refresh(false);
  }, [refresh]);

  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      await requestPhoneVerificationCode();
      setStatus('awaiting_code');
    } catch (e) {
      setError(
        e instanceof Error
          ? `Não foi possível enviar o código: ${e.message}`
          : 'Não foi possível enviar o código.',
      );
    } finally {
      setBusy(false);
    }
  };

  const verify = async () => {
    if (!code.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await submitPhoneVerificationCode(code.trim());
      await refresh(true);
    } catch (e) {
      setError(
        e instanceof Error ? `Código inválido: ${e.message}` : 'Código inválido. Tente novamente.',
      );
    } finally {
      setBusy(false);
    }
  };

  if (status === 'verified') {
    return <>{children}</>;
  }

  if (status === 'checking') {
    return (
      <div className="phone-gate phone-gate-loading">
        <p className="phone-gate-body">Carregando…</p>
      </div>
    );
  }

  return (
    <div className="phone-gate">
      <div className="phone-gate-card">
        <div className="phone-gate-eyebrow">Verificação de telefone</div>
        <h2 className="phone-gate-title">Confirme seu número antes de continuar</h2>
        <p className="phone-gate-body">
          Enviaremos um código por SMS para o telefone do seu cadastro. Esta etapa só acontece uma
          vez.
        </p>

        {status === 'awaiting_send' && (
          <div className="phone-gate-actions">
            <button type="button" className="btn-primary-sm" onClick={send} disabled={busy}>
              {busy ? 'Enviando…' : 'Enviar código por SMS'}
            </button>
          </div>
        )}

        {status === 'awaiting_code' && (
          <div className="phone-gate-form">
            <label htmlFor="phone-code" className="phone-gate-label">
              Código recebido
            </label>
            <input
              id="phone-code"
              className="phone-gate-input"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="123456"
              maxLength={10}
            />
            <div className="phone-gate-actions">
              <button
                type="button"
                className="btn-primary-sm"
                onClick={verify}
                disabled={busy || !code.trim()}
              >
                {busy ? 'Verificando…' : 'Verificar'}
              </button>
              <button type="button" className="btn-ghost-sm" onClick={send} disabled={busy}>
                Reenviar código
              </button>
            </div>
          </div>
        )}

        {error && (
          <p className="phone-gate-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
