/**
 * NF PWA-4: Speech Recognition + Speech Synthesis helpers.
 *
 * Speech APIs aren't first-class on iOS Safari (recognition specifically),
 * so every entry point gracefully degrades to "feature unavailable" instead
 * of throwing. The composer mic button hides itself when recognition is
 * absent; the "Ouvir" button hides when synthesis is absent.
 */

import { useEffect, useRef, useState } from 'react';

// biome-ignore lint/suspicious/noExplicitAny: Web Speech API types vary across UA prefixes
type SpeechRecognitionCtor = new () => any;

function getRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  // biome-ignore lint/suspicious/noExplicitAny: same vendor-prefix juggling
  const w = window as any;
  return (w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null) as SpeechRecognitionCtor | null;
}

export const speechRecognitionAvailable = (): boolean => getRecognitionCtor() !== null;

export const speechSynthesisAvailable = (): boolean =>
  typeof window !== 'undefined' && 'speechSynthesis' in window;

/**
 * React hook for one-shot dictation. Tap → starts; tap again or `stop()` →
 * stops. Final transcript is appended via `onTranscript`. Interim partials
 * are passed to `onInterim` so the composer can show a live preview.
 */
export function useSpeechRecognition({
  onTranscript,
  onInterim,
  lang = 'pt-BR',
}: {
  onTranscript: (text: string) => void;
  onInterim?: (text: string) => void;
  lang?: string;
}) {
  const [listening, setListening] = useState(false);
  // biome-ignore lint/suspicious/noExplicitAny: same
  const ref = useRef<any>(null);

  const stop = () => {
    if (ref.current) {
      try {
        ref.current.stop();
      } catch {
        /* already stopped */
      }
    }
  };

  const start = () => {
    const Ctor = getRecognitionCtor();
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = lang;
    rec.continuous = false;
    rec.interimResults = !!onInterim;
    // biome-ignore lint/suspicious/noExplicitAny: SpeechRecognitionEvent
    rec.onresult = (e: any) => {
      let finalText = '';
      let interimText = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) finalText += r[0].transcript;
        else interimText += r[0].transcript;
      }
      if (interimText && onInterim) onInterim(interimText);
      if (finalText) onTranscript(finalText.trim());
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    ref.current = rec;
    try {
      rec.start();
      setListening(true);
    } catch {
      setListening(false);
    }
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: mount-only cleanup
  useEffect(() => () => stop(), []);

  return { listening, start, stop, available: speechRecognitionAvailable() };
}

/**
 * Speak `text` aloud in PT-BR. Safe to call repeatedly — cancels the
 * previous utterance first so a re-tap doesn't queue duplicates.
 *
 * Returns a `cancel()` function the caller can invoke to stop playback.
 */
export function speak(text: string, lang = 'pt-BR'): () => void {
  if (!speechSynthesisAvailable() || !text) return () => {};
  const synth = window.speechSynthesis;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = lang;
  u.rate = 1;
  u.pitch = 1;
  synth.speak(u);
  return () => synth.cancel();
}
