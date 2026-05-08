import { type ReactNode, useRef, useState } from 'react';
import { captureAnswerImage, shareOrDownloadImage } from '../lib/answer-image';

/**
 * NF-F-2: wrap a single answer block (callout / chart / table) and overlay
 * a hover-revealed "Imagem" button that downloads just that block as a PNG
 * via html2canvas-pro. Reuses the same plumbing from the F-1 visual cards.
 *
 * The capture target is the wrapper div itself, so the resulting PNG is
 * exactly what the user sees (paper background, brand fonts, current data).
 */
type Props = {
  kind: 'callout' | 'bar-chart' | 'line-chart' | 'data-table' | 'map-br';
  topicSlug?: string;
  children: ReactNode;
};

const KIND_LABEL: Record<Props['kind'], string> = {
  callout: 'destaque',
  'bar-chart': 'comparativo',
  'line-chart': 'serie-temporal',
  'data-table': 'tabela',
  'map-br': 'mapa',
};

export function BlockExport({ kind, topicSlug, children }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [capturing, setCapturing] = useState(false);

  const onExport = async () => {
    if (busy) return;
    setBusy(true);
    // Hide the export button itself during capture so it doesn't end up
    // in the screenshot. The .capturing class drives display:none on the btn.
    setCapturing(true);
    try {
      // Yield a frame so the style update lands before html2canvas reads it.
      await new Promise((r) => requestAnimationFrame(() => r(undefined)));
      const blob = await captureAnswerImage(wrapRef.current);
      if (!blob) return;
      const slug = topicSlug ? `${topicSlug}-` : '';
      const filename = `lupa-${slug}${KIND_LABEL[kind]}.png`;
      await shareOrDownloadImage(blob, filename);
    } finally {
      setCapturing(false);
      setBusy(false);
    }
  };

  return (
    <div ref={wrapRef} className={`block-export-wrap ${capturing ? 'capturing' : ''}`}>
      {children}
      <button
        type="button"
        className="block-export-btn"
        onClick={onExport}
        disabled={busy}
        aria-label="Salvar este bloco como imagem"
        title="Salvar como imagem"
      >
        {busy ? (
          <svg className="lu lu-sm" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="9" />
          </svg>
        ) : (
          <svg className="lu lu-sm" viewBox="0 0 24 24" aria-hidden="true">
            <rect x="3" y="3" width="18" height="18" rx="2" />
            <circle cx="8.5" cy="8.5" r="1.5" />
            <polyline points="21,15 16,10 5,21" />
          </svg>
        )}
      </button>
    </div>
  );
}
