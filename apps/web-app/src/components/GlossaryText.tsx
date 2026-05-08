import { highlightGlossary } from '../lib/glossary';

/**
 * NF wave 4: render a paragraph with glossary terms wrapped in <abbr> so
 * citizens can hover/tap to read a plain-language definition. Pure function;
 * the abbr `title` is the accessible tooltip and works on touch via long-press.
 */
export function GlossaryText({ children }: { children: string }) {
  const segments = highlightGlossary(children);
  return (
    <>
      {segments.map((s, i) =>
        s.kind === 'term' ? (
          <abbr key={i} className="gloss" title={s.definition}>
            {s.text}
          </abbr>
        ) : (
          <span key={i}>{s.text}</span>
        ),
      )}
    </>
  );
}
