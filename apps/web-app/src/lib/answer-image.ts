import html2canvas from 'html2canvas-pro';

/**
 * NF-F-1: capture a hidden DOM element into a 1080×1080 PNG Blob.
 *
 * Waits for fonts to be ready before capture so Fraunces / Inter render
 * correctly. Returns null if the browser can't satisfy the request.
 */
export async function captureAnswerImage(node: HTMLElement | null): Promise<Blob | null> {
  if (!node) return null;
  try {
    if (typeof document !== 'undefined' && 'fonts' in document) {
      // biome-ignore lint/suspicious/noExplicitAny: FontFaceSet typing is sparse
      await (document as any).fonts.ready;
    }
    const canvas = await html2canvas(node, {
      backgroundColor: '#F7F9FC', // paper-50
      scale: 2, // 2× = sharper for retina
      useCORS: true,
      logging: false,
    });
    return await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((blob) => resolve(blob), 'image/png', 1);
    });
  } catch {
    return null;
  }
}

/**
 * Trigger a browser download of the given Blob with the chosen filename.
 */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Try to share via the Web Share Files API; fall back to download.
 * Returns the method that ultimately succeeded.
 */
export async function shareOrDownloadImage(
  blob: Blob,
  filename: string,
  shareText?: { title: string; text: string },
): Promise<'shared' | 'downloaded'> {
  const file = new File([blob], filename, { type: 'image/png' });
  const nav = navigator as Navigator & {
    canShare?: (data: ShareData) => boolean;
    share?: (data: ShareData) => Promise<void>;
  };
  if (
    typeof nav.canShare === 'function' &&
    typeof nav.share === 'function' &&
    nav.canShare({ files: [file] })
  ) {
    try {
      await nav.share({ files: [file], ...shareText });
      return 'shared';
    } catch {
      // fall through to download
    }
  }
  downloadBlob(blob, filename);
  return 'downloaded';
}
