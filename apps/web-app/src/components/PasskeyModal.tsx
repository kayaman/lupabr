import { useCallback, useEffect, useState } from 'react';
import { type PasskeyEntry, addPasskey, listPasskeys, removePasskey } from '../lib/passkey';

/**
 * NF PWA-6 phase 2: the owner-facing passkey management surface.
 *
 * One dialog handles all three operations the spec calls for (§4.1):
 *   - list existing credentials for this account
 *   - add a new credential on the current device
 *   - revoke a credential by id
 *
 * Errors are surfaced literally — Amplify's WebAuthn errors are already
 * user-comprehensible (cancellation, no authenticator, conflict). We just
 * preface them in PT-BR.
 */

type Props = { onClose: () => void };

export function PasskeyModal({ onClose }: Props) {
  const [entries, setEntries] = useState<PasskeyEntry[] | null>(null);
  const [busy, setBusy] = useState<'load' | 'add' | string | null>('load');
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setBusy('load');
    setError(null);
    try {
      setEntries(await listPasskeys());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível listar as passkeys.');
      setEntries([]);
    } finally {
      setBusy(null);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleAdd = async () => {
    setBusy('add');
    setError(null);
    try {
      await addPasskey();
      setToast('Passkey configurada para este dispositivo.');
      window.setTimeout(() => setToast(null), 2400);
      await refresh();
    } catch (e) {
      // Cancellation by the user is the most common case — keep the copy
      // mild instead of treating it as a hard error.
      const msg = e instanceof Error ? e.message : '';
      if (/cancel|aborted|NotAllowedError/i.test(msg)) {
        setError('Cadastro de passkey cancelado.');
      } else if (/InvalidStateError|already/i.test(msg)) {
        setError('Já existe uma passkey neste dispositivo para esta conta.');
      } else if (/not supported|no.*authenticator/i.test(msg)) {
        setError(
          'Este dispositivo não tem um autenticador compatível (Face ID, Touch ID, Windows Hello, chave USB).',
        );
      } else {
        setError(msg || 'Não foi possível configurar a passkey.');
      }
    } finally {
      setBusy(null);
    }
  };

  const handleRemove = async (credentialId: string) => {
    setBusy(credentialId);
    setError(null);
    try {
      await removePasskey(credentialId);
      setEntries((prev) => (prev ?? []).filter((p) => p.credentialId !== credentialId));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível remover a passkey.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="share-dialog-backdrop">
      <dialog open aria-modal="true" className="share-dialog">
        <header className="share-dialog-head">
          <div className="share-dialog-title">Passkeys</div>
          <button
            type="button"
            className="share-dialog-close"
            aria-label="Fechar"
            onClick={onClose}
          >
            ×
          </button>
        </header>

        <div className="share-dialog-body">
          <p className="share-dialog-help">
            Use Face ID, Touch ID, Windows Hello ou uma chave de segurança em vez de senha. Cada
            passkey fica vinculada a um dispositivo; configure uma em cada aparelho que você usar.
          </p>

          {entries === null && busy === 'load' && <div className="passkey-empty">Carregando…</div>}

          {entries !== null && entries.length === 0 && (
            <div className="passkey-empty">Nenhuma passkey configurada ainda.</div>
          )}

          {entries !== null && entries.length > 0 && (
            <ul className="passkey-list">
              {entries.map((p) => (
                <li key={p.credentialId} className="passkey-row">
                  <div>
                    <div className="passkey-row-name">{p.name}</div>
                    <div className="passkey-row-meta">
                      {p.attachment === 'platform' ? 'Dispositivo' : 'Chave de segurança'} ·{' '}
                      {new Intl.DateTimeFormat('pt-BR', { dateStyle: 'medium' }).format(
                        new Date(p.createdAt),
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="tool-btn"
                    onClick={() => handleRemove(p.credentialId)}
                    disabled={busy === p.credentialId}
                  >
                    {busy === p.credentialId ? 'Removendo…' : 'Remover'}
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="share-dialog-actions">
            <button type="button" className="tool-btn" onClick={onClose}>
              Fechar
            </button>
            <button
              type="button"
              className="tool-btn share-dialog-primary"
              onClick={handleAdd}
              disabled={busy === 'add'}
            >
              {busy === 'add' ? 'Configurando…' : 'Adicionar passkey'}
            </button>
          </div>
        </div>

        {error && (
          <div className="share-dialog-error" role="alert">
            {error}
          </div>
        )}
        {toast && (
          <output
            aria-live="polite"
            className="toast"
            style={{ position: 'static', margin: '0 22px 16px' }}
          >
            {toast}
          </output>
        )}
      </dialog>
    </div>
  );
}
