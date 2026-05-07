import { login } from '../lib/auth';
import type { CognitoCallbackError } from '../lib/auth-callback';

type AuthErrorCardProps = {
  error: CognitoCallbackError;
  onDismiss: () => void;
};

export function AuthErrorCard({ error, onDismiss }: AuthErrorCardProps) {
  return (
    <div role="alert" className="auth-error">
      <div className="auth-error-eyebrow">Login</div>
      <p className="auth-error-body">{error.ptBR}</p>
      <div className="auth-error-actions">
        <button type="button" className="btn-primary-sm" onClick={() => void login()}>
          Tentar novamente
        </button>
        <button type="button" className="btn-ghost-sm" onClick={onDismiss}>
          Voltar
        </button>
      </div>
    </div>
  );
}
