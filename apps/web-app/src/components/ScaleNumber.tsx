import { useState } from 'react';
import { buildScaleComparisons, parsePtBrNumber } from '../lib/scale';

/**
 * NF-D-3: wraps a callout's headline number with a hover/tap popover that
 * translates large amounts into citizen-grade scales (salários mínimos,
 * hospitais, prefeituras, per habitante BR).
 *
 * No-op when the number can't be parsed or no comparisons fire — the raw
 * text is rendered exactly as before.
 */
export function ScaleNumber({ value }: { value: string }) {
  const parsed = parsePtBrNumber(value);
  const comparisons = parsed ? buildScaleComparisons(parsed) : [];
  const [open, setOpen] = useState(false);

  if (comparisons.length === 0) {
    return <span>{value}</span>;
  }

  return (
    <span className="scale-number-wrap">
      <button
        type="button"
        className="scale-number-trigger"
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={() => setOpen((o) => !o)}
        aria-label={`${value}. Toque para ver equivalências.`}
        aria-expanded={open}
      >
        {value}
      </button>
      {open && (
        <span className="scale-popover" role="tooltip">
          <span className="scale-popover-eyebrow">Equivale a</span>
          {comparisons.map((c) => (
            <span key={c.kind} className="scale-popover-item">
              {c.text}
            </span>
          ))}
        </span>
      )}
    </span>
  );
}
