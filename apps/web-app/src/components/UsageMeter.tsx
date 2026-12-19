import type { UsageSnapshot } from '../lib/api';

/** Hours and minutes until `iso`, e.g. "3h 20min" or "45min". */
function untilLabel(iso: string): string {
  const mins = Math.max(0, Math.round((new Date(iso).getTime() - Date.now()) / 60_000));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h}h ${String(m).padStart(2, '0')}min` : `${m}min`;
}

/**
 * Compact daily-budget indicator for the composer footer. Shows the share of
 * today's budget used (token units are an implementation detail, so no raw
 * numbers), turns amber at 80% and red when spent.
 */
export function UsageMeter({ usage }: { usage: UsageSnapshot | null }) {
  if (!usage) return null;
  if (usage.limit === null) {
    return <span className="usage-meter">Uso ilimitado</span>;
  }
  const pct = Math.min(100, Math.round((usage.used / usage.limit) * 100));
  const level = pct >= 100 ? 'spent' : pct >= 80 ? 'high' : 'ok';
  const label =
    pct >= 100
      ? `Limite de hoje atingido · renova em ${untilLabel(usage.resetsAt)}`
      : `${pct}% do uso de hoje`;
  return (
    <span
      className={`usage-meter usage-${level}`}
      title={`Renova em ${untilLabel(usage.resetsAt)} (meia-noite, horário de Brasília)`}
    >
      <span
        className="usage-bar"
        role="meter"
        aria-label="Uso diário"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
      >
        <span className="usage-fill" style={{ width: `${pct}%` }} />
      </span>
      {label}
    </span>
  );
}
