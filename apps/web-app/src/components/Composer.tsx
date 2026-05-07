import { useEffect, useRef, useState } from 'react';

type ComposerProps = {
  onSend: (q: string) => void;
  disabled?: boolean;
};

const MAX_HEIGHT = 200;
const DRAFT_KEY = 'lupabr.composer.draft';

export function Composer({ onSend, disabled }: ComposerProps) {
  const [val, setVal] = useState(() => sessionStorage.getItem(DRAFT_KEY) ?? '');
  const ref = useRef<HTMLTextAreaElement>(null);

  // V-2: restore saved draft on mount (re-auth flow); clear once consumed.
  // biome-ignore lint/correctness/useExhaustiveDependencies: intentionally mount-only
  useEffect(() => {
    if (val) sessionStorage.removeItem(DRAFT_KEY);
  }, []);

  const send = () => {
    const trimmed = val.trim();
    if (!trimmed || disabled) return;
    onSend(trimmed);
    setVal('');
    if (ref.current) ref.current.style.height = 'auto';
  };

  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  };

  const autosize = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setVal(e.target.value);
    e.target.style.height = 'auto';
    e.target.style.height = `${Math.min(e.target.scrollHeight, MAX_HEIGHT)}px`;
  };

  return (
    <div className="composer-wrap">
      <div className="composer">
        <textarea
          ref={ref}
          rows={1}
          placeholder="Pergunte sobre o orçamento federal…"
          value={val}
          onChange={autosize}
          onKeyDown={onKey}
        />
        <button
          className="send"
          onClick={send}
          disabled={!val.trim() || disabled}
          type="button"
          aria-label="Enviar"
        >
          <svg className="lu lu-sm" viewBox="0 0 24 24" aria-hidden="true">
            <line x1="5" y1="12" x2="19" y2="12" />
            <polyline points="12,5 19,12 12,19" />
          </svg>
        </button>
      </div>
      <div className="composer-meta">
        <span>↵ enviar</span>
        <span>⇧↵ nova linha</span>
        <span style={{ marginLeft: 'auto' }}>Lupa pode errar. Confira nas fontes citadas.</span>
      </div>
    </div>
  );
}
