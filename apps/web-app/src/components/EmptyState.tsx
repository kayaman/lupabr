import logoMarkUrl from '@design-system/assets/logo-mark.svg';

const SUGGESTIONS = [
  'Quanto a Saúde gastou em diárias em 2024?',
  'Quais ministérios mais executaram emendas parlamentares?',
  'Contratos acima de R$ 10 mi do Min. da Defesa em 2024',
  'Servidores ativos por órgão',
];

export function EmptyState({ onPick }: { onPick: (q: string) => void }) {
  return (
    <div className="empty">
      <img className="mark" src={logoMarkUrl} alt="" />
      <h2>Comece com uma pergunta sobre o orçamento federal.</h2>
      <p>Lupa conversa com os dados do Portal da Transparência e responde com fontes auditáveis.</p>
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
