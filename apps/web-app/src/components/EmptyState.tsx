import logoMarkUrl from '@design-system/assets/logo-mark.svg';
import { useEffect, useState } from 'react';
import { type TrendingItem, getTrending } from '../lib/api';

const SUGGESTIONS = [
  'Quanto a Saúde gastou em diárias em 2024?',
  'Quais ministérios mais executaram emendas parlamentares?',
  'Contratos acima de R$ 10 mi do Min. da Defesa em 2024',
  'Servidores ativos por órgão',
];

export function EmptyState({ onPick }: { onPick: (q: string) => void }) {
  const [trending, setTrending] = useState<TrendingItem[]>([]);

  useEffect(() => {
    let cancelled = false;
    void getTrending().then((items: TrendingItem[]) => {
      if (!cancelled) setTrending(items);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="empty">
      <img className="mark" src={logoMarkUrl} alt="" />
      <h2>Comece com uma pergunta sobre o orçamento federal.</h2>
      <p>Lupa conversa com os dados do Portal da Transparência e responde com fontes auditáveis.</p>

      {trending.length > 0 && (
        <div className="empty-trending">
          <div className="empty-eyebrow">Em alta esta semana</div>
          <div className="suggestions">
            {trending.map((t) => (
              <button
                key={t.slug}
                className="suggest-chip"
                onClick={() => onPick(`Quero saber sobre ${t.label.toLowerCase()}`)}
                type="button"
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="suggestions">
        {SUGGESTIONS.map((s) => (
          <button key={s} className="suggest-chip" onClick={() => onPick(s)} type="button">
            {s}
          </button>
        ))}
      </div>
    </div>
  );
}
