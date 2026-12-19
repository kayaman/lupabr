import { useEffect, useRef, useState } from 'react';
import type { UsageSnapshot } from '../lib/api';
import { useSpeechRecognition } from '../lib/speech';
import { UsageMeter } from './UsageMeter';

type ComposerProps = {
  onSend: (q: string) => void;
  disabled?: boolean;
  /** Today's budget, shown in the footer. */
  usage?: UsageSnapshot | null;
};

const MAX_HEIGHT = 200;
const DRAFT_KEY = 'lupabr.composer.draft';

export function Composer({ onSend, disabled, usage }: ComposerProps) {
  const [val, setVal] = useState(() => sessionStorage.getItem(DRAFT_KEY) ?? '');
  const ref = useRef<HTMLTextAreaElement>(null);

  // NF PWA-4: voice input. Final transcript is appended (so a user can dictate
  // multiple chunks). Interim partials are NOT mirrored to the textarea —
  // they jitter as the recognizer revises; we'd rather only show stable text.
  const {
    listening,
    start,
    stop,
    available: micAvailable,
  } = useSpeechRecognition({
    onTranscript: (text) => {
      setVal((prev) => (prev.trim() ? `${prev.trim()} ${text}` : text));
    },
  });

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
        {micAvailable && (
          <button
            type="button"
            className={`composer-mic ${listening ? 'on' : ''}`}
            onClick={listening ? stop : start}
            disabled={disabled}
            aria-pressed={listening}
            aria-label={listening ? 'Parar gravação' : 'Ditar pergunta'}
            title={listening ? 'Parar gravação' : 'Ditar pergunta'}
          >
            <svg className="lu lu-sm" viewBox="0 0 24 24" aria-hidden="true">
              <rect x="9" y="2" width="6" height="12" rx="3" />
              <path d="M5 10v2a7 7 0 0 0 14 0v-2" />
              <line x1="12" y1="19" x2="12" y2="22" />
            </svg>
          </button>
        )}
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
        <UsageMeter usage={usage ?? null} />
        <span style={{ marginLeft: 'auto' }}>Lupa pode errar. Confira nas fontes citadas.</span>
      </div>
    </div>
  );
}
