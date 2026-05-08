import { useRef, useState } from 'react';
import { captureAnswerImage, shareOrDownloadImage } from '../lib/answer-image';
import { type SharePayload, shareAnswer } from '../lib/share';
import { type AnswerCardData, AnswerCardTemplate } from './AnswerCardTemplate';

type Props = {
  payload: SharePayload;
  cardData?: AnswerCardData;
};

export function ShareButton({ payload, cardData }: Props) {
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState<'text' | 'image' | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2000);
  };

  const onShareText = async () => {
    setBusy('text');
    try {
      const res = await shareAnswer(payload);
      if (res.ok && res.method === 'clipboard') showToast('Copiado.');
    } finally {
      setBusy(null);
    }
  };

  const onShareImage = async () => {
    if (!cardData) return;
    setBusy('image');
    try {
      const blob = await captureAnswerImage(cardRef.current);
      if (!blob) {
        showToast('Não foi possível gerar a imagem.');
        return;
      }
      const result = await shareOrDownloadImage(blob, 'lupa-resposta.png', {
        title: payload.title,
        text: payload.text,
      });
      if (result === 'downloaded') showToast('Imagem baixada.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <button className="tool-btn" type="button" onClick={onShareText} disabled={!!busy}>
        <svg className="lu lu-sm" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="18" cy="5" r="3" />
          <circle cx="6" cy="12" r="3" />
          <circle cx="18" cy="19" r="3" />
          <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
          <line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
        </svg>
        Compartilhar
      </button>
      {cardData && (
        <button
          className="tool-btn"
          type="button"
          onClick={onShareImage}
          disabled={!!busy}
          title="Salvar como imagem"
        >
          <svg className="lu lu-sm" viewBox="0 0 24 24" aria-hidden="true">
            <rect x="3" y="3" width="18" height="18" rx="2" />
            <circle cx="8.5" cy="8.5" r="1.5" />
            <polyline points="21,15 16,10 5,21" />
          </svg>
          {busy === 'image' ? 'Gerando…' : 'Imagem'}
        </button>
      )}
      {cardData && <AnswerCardTemplate ref={cardRef} data={cardData} />}
      {toast && (
        <output aria-live="polite" className="toast">
          {toast}
        </output>
      )}
    </>
  );
}
