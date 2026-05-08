import { useEffect } from 'react';
import type { Source, SourceKind } from '../types';

const KIND_LABEL: Record<SourceKind, string> = {
  empenho: 'Empenho',
  contrato: 'Contrato',
  orgao: 'Órgão',
  servidor: 'Servidor',
  documento: 'Documento',
};

export function SourceDrawer({ source, index, onClose }: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const href = source.url.startsWith('http') ? source.url : `https://${source.url}`;
  const kindLabel = source.kind ? KIND_LABEL[source.kind] : 'Fonte';

  return (
    <div
      className="modal-backdrop"
      onClick={onClose}
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
      role="presentation"
    >
      {/** biome-ignore lint/a11y/useKeyWithClickEvents: stopPropagation on drawer body shouldn't dismiss */}
      <dialog
        open
        className="source-drawer"
        aria-label={`Detalhe da fonte ${index + 1}`}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="source-drawer-head">
          <span className="source-drawer-num">{String(index + 1).padStart(2, '0')}</span>
          <span className="source-drawer-kind">{kindLabel}</span>
          <button
            type="button"
            className="source-drawer-close"
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            aria-label="Fechar"
          >
            <svg className="lu lu-sm" viewBox="0 0 24 24" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </header>

        <h3 className="source-drawer-title">{source.name}</h3>

        <dl className="source-drawer-meta">
          <div>
            <dt>Data</dt>
            <dd>{source.date}</dd>
          </div>
          {source.id && (
            <div>
              <dt>Identificador</dt>
              <dd className="mono">{source.id}</dd>
            </div>
          )}
          {source.orgao && (
            <div>
              <dt>Órgão</dt>
              <dd>{source.orgao}</dd>
            </div>
          )}
          {source.valor && (
            <div>
              <dt>Valor</dt>
              <dd className="num">{source.valor}</dd>
            </div>
          )}
        </dl>

        {source.notas && <p className="source-drawer-notes">{source.notas}</p>}

        <a className="source-drawer-cta" href={href} target="_blank" rel="noreferrer noopener">
          Abrir no Portal da Transparência
          <svg className="lu lu-sm" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M7 17 17 7" />
            <path d="M7 7h10v10" />
          </svg>
        </a>

        {source.related && source.related.length > 0 && (
          <section className="source-drawer-related">
            <h4 className="source-drawer-related-eyebrow">Relacionados</h4>
            {source.related.map((r) => {
              const rHref = r.url.startsWith('http') ? r.url : `https://${r.url}`;
              return (
                <a
                  key={`${r.url}-${r.id ?? r.name}`}
                  className="source-drawer-related-item"
                  href={rHref}
                  target="_blank"
                  rel="noreferrer noopener"
                >
                  <div className="related-row">
                    {r.kind && <span className="related-kind">{KIND_LABEL[r.kind]}</span>}
                    <span className="related-name">{r.name}</span>
                  </div>
                  <div className="related-meta">
                    {r.valor && <span className="related-valor num">{r.valor}</span>}
                    {r.notas && <span className="related-notas">{r.notas}</span>}
                  </div>
                </a>
              );
            })}
          </section>
        )}

        <div className="source-drawer-disclaimer">
          Os dados são extraídos do Portal da Transparência. Confira sempre na fonte original.
        </div>
      </dialog>
    </div>
  );
}

type Props = {
  source: Source;
  index: number;
  onClose: () => void;
};
