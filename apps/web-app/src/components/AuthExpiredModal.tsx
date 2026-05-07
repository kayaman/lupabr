import { login } from '../lib/auth';

type AuthExpiredModalProps = {
  onDismiss: () => void;
};

export function AuthExpiredModal({ onDismiss }: AuthExpiredModalProps) {
  const handleLogin = () => {
    void login();
  };

  return (
    // biome-ignore lint/a11y/useSemanticElements: backdrop is a dismiss-trap, not a button or section
    <div
      className="modal-backdrop"
      onClick={onDismiss}
      onKeyDown={(e) => e.key === 'Escape' && onDismiss()}
      role="presentation"
    >
      {/** biome-ignore lint/a11y/useKeyWithClickEvents: stopPropagation on dialog body shouldn't dismiss */}
      <dialog
        className="modal"
        open
        aria-labelledby="auth-expired-title"
        aria-describedby="auth-expired-desc"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="auth-expired-title" className="modal-title">
          Sessão expirada
        </h2>
        <p id="auth-expired-desc" className="modal-body">
          Faça login novamente para continuar. Sua pergunta em andamento foi guardada e estará lá
          quando você voltar.
        </p>
        <div className="modal-actions">
          <button type="button" className="btn-primary-sm" onClick={handleLogin}>
            Fazer login
          </button>
          <button type="button" className="btn-ghost-sm" onClick={onDismiss}>
            Continuar sem logar
          </button>
        </div>
      </dialog>
    </div>
  );
}
