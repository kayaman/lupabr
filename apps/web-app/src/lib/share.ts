/**
 * NF-F-3: one-tap share. Uses the Web Share API where supported (Android
 * Chrome, iOS Safari, Edge); falls back to writing the formatted text to
 * the clipboard for desktop browsers without share support.
 */

export type SharePayload = {
  title: string;
  text: string;
  url: string;
};

export type ShareResult = { ok: boolean; method: 'native' | 'clipboard' | 'unsupported' };

export async function shareAnswer(payload: SharePayload): Promise<ShareResult> {
  // Prefer the native share sheet — gives the user the full set of targets
  // (WhatsApp, X, Threads, copy, AirDrop, etc.) without us hard-coding any.
  if (typeof navigator !== 'undefined' && 'share' in navigator) {
    try {
      await navigator.share(payload);
      return { ok: true, method: 'native' };
    } catch (e) {
      // User cancellation throws AbortError — surface as a non-error.
      if (e instanceof Error && e.name === 'AbortError') {
        return { ok: false, method: 'native' };
      }
      // Fall through to clipboard.
    }
  }

  const formatted = `${payload.text}\n\n${payload.url}`;
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(formatted);
      return { ok: true, method: 'clipboard' };
    } catch {
      return { ok: false, method: 'clipboard' };
    }
  }
  return { ok: false, method: 'unsupported' };
}

/**
 * Build a shareable text payload from the assistant's answer blocks.
 * Truncates to 280 chars and ends with the brand footer.
 */
export function buildShareText(args: {
  question: string;
  lead?: string;
  callout?: { number: string; label: string };
}): SharePayload {
  const { question, lead, callout } = args;
  const headline = callout ? `${callout.number} — ${callout.label}` : '';
  const body = headline && lead ? `${headline}\n\n${lead}` : headline || lead || '';
  const truncated = body.length > 280 ? `${body.slice(0, 277).trim()}…` : body;
  const text = `${truncated}\n\nPelo Lupa Brasil — lupabr.magj.dev`;
  return {
    title: question.length > 80 ? `${question.slice(0, 77)}…` : question,
    text,
    url: 'https://lupabr.magj.dev',
  };
}
