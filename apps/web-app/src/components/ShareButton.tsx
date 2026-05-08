import { useState } from 'react';
import { type SharePayload, shareAnswer } from '../lib/share';

type Props = {
  payload: SharePayload;
};

export function ShareButton({ payload }: Props) {
  const [toast, setToast] = useState<string | null>(null);

  const onClick = async () => {
    const res = await shareAnswer(payload);
    if (res.ok && res.method === 'clipboard') {
      setToast('Copiado.');
      window.setTimeout(() => setToast(null), 2000);
    }
  };

  return (
    <>
      <button className="tool-btn" type="button" onClick={onClick}>
        <svg className="lu lu-sm" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="18" cy="5" r="3" />
          <circle cx="6" cy="12" r="3" />
          <circle cx="18" cy="19" r="3" />
          <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
          <line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
        </svg>
        Compartilhar
      </button>
      {toast && (
        <output aria-live="polite" className="toast">
          {toast}
        </output>
      )}
    </>
  );
}
