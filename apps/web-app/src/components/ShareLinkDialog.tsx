import { useEffect, useState } from 'react';
import { mintShare, revokeShare } from '../lib/api';

/**
 * NF-F-4 phase 2 (spec §8): the owner-facing "Compartilhar como link público"
 * dialog. Two states:
 *
 * 1. **Pre-mint** — warning copy + a required confirm checkbox before the
 *    mint button activates. Friction is intentional; the spec calls it out
 *    so users don't paste a screenshot-habit one-tap public link.
 * 2. **Post-mint** — the freshly-minted URL, a copy button, and an inline
 *    "Revogar agora" affordance that flips back to pre-mint.
 *
 * When opened on a conversation that already has an active share token,
 * the parent supplies `existing` so we skip the confirmation step and
 * just show the URL + revoke. That keeps the dialog as the single
 * source of truth for "share status of this conversation".
 */

type MintedShare = {
  token: string;
  url: string;
  expiresAt: number;
};

type Props = {
  conversationId: string;
  conversationLabel: string;
  existing?: MintedShare | null;
  onClose: () => void;
  onMinted: (share: MintedShare) => void;
  onRevoked: (token: string) => void;
};

export function ShareLinkDialog({
  conversationId,
  conversationLabel,
  existing,
  onClose,
  onMinted,
  onRevoked,
}: Props) {
  const [share, setShare] = useState<MintedShare | null>(existing ?? null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState<'minting' | 'revoking' | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleMint = async () => {
    if (!confirmed) return;
    setBusy('minting');
    setError(null);
    try {
      const res = await mintShare(conversationId);
      setShare(res);
      onMinted(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível criar o link.');
    } finally {
      setBusy(null);
    }
  };

  const handleRevoke = async () => {
    if (!share) return;
    setBusy('revoking');
    setError(null);
    try {
      await revokeShare(conversationId, share.token);
      onRevoked(share.token);
      setShare(null);
      setConfirmed(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível revogar o link.');
    } finally {
      setBusy(null);
    }
  };

  const handleCopy = async () => {
    if (!share) return;
    try {
      await navigator.clipboard.writeText(share.url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Older browsers — fall back to selecting the input so the user can
      // ctrl-C.
    }
  };

  const expiresPretty = share
    ? new Intl.DateTimeFormat('pt-BR', { dateStyle: 'long' }).format(
        new Date(share.expiresAt * 1000),
      )
    : '';

  return (
    <div className="share-dialog-backdrop">
      <dialog open aria-modal="true" className="share-dialog">
        <header className="share-dialog-head">
          <div className="share-dialog-title">Compartilhar como link público</div>
          <button
            type="button"
            className="share-dialog-close"
            aria-label="Fechar"
            onClick={onClose}
          >
            ×
          </button>
        </header>

        <div className="share-dialog-conv">
          <span className="share-dialog-conv-eyebrow">Conversa</span>
          <span className="share-dialog-conv-label">{conversationLabel}</span>
        </div>

        {share ? (
          <div className="share-dialog-body">
            <p className="share-dialog-help">
              Qualquer pessoa com este link verá a pergunta e a resposta — sem precisar fazer login.
              Vale até {expiresPretty}.
            </p>
            <div className="share-dialog-url">
              <input
                type="text"
                readOnly
                value={share.url}
                onFocus={(e) => e.currentTarget.select()}
                aria-label="URL pública"
              />
              <button
                type="button"
                className="tool-btn"
                onClick={handleCopy}
                aria-label="Copiar URL"
              >
                {copied ? 'Copiado' : 'Copiar'}
              </button>
            </div>
            <div className="share-dialog-actions">
              <a href={share.url} target="_blank" rel="noopener noreferrer" className="tool-btn">
                Abrir
              </a>
              <button
                type="button"
                className="tool-btn share-dialog-revoke"
                onClick={handleRevoke}
                disabled={busy === 'revoking'}
              >
                {busy === 'revoking' ? 'Revogando…' : 'Revogar agora'}
              </button>
            </div>
          </div>
        ) : (
          <div className="share-dialog-body">
            <p className="share-dialog-warning">
              Qualquer pessoa com este link verá a sua pergunta e a resposta completa, sem precisar
              fazer login. Por 30 dias. <strong>Não inclua dados sensíveis</strong> (CPF, dados
              médicos, contas pessoais) na pergunta.
            </p>
            <label className="share-dialog-confirm">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
              />
              <span>Entendo que esta conversa ficará pública por 30 dias.</span>
            </label>
            <div className="share-dialog-actions">
              <button type="button" className="tool-btn" onClick={onClose}>
                Cancelar
              </button>
              <button
                type="button"
                className="tool-btn share-dialog-primary"
                disabled={!confirmed || busy === 'minting'}
                onClick={handleMint}
              >
                {busy === 'minting' ? 'Criando…' : 'Criar link público'}
              </button>
            </div>
          </div>
        )}

        {error && (
          <div className="share-dialog-error" role="alert">
            {error}
          </div>
        )}
      </dialog>
    </div>
  );
}
