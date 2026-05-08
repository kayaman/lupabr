/**
 * NF-E-2: PT-BR relative-time formatter for source freshness badges.
 *
 * Accepts ISO 8601 strings and DD/MM/YYYY (the format Claude returns).
 * Returns short PT-BR strings like "há 3 dias", "ontem", "há 2 meses".
 */
export function relativePtBr(input: string, now: Date = new Date()): string | null {
  const d = parseDate(input);
  if (!d) return null;
  const diffMs = now.getTime() - d.getTime();
  const sec = Math.max(0, Math.floor(diffMs / 1000));
  const min = Math.floor(sec / 60);
  const hour = Math.floor(min / 60);
  const day = Math.floor(hour / 24);
  if (sec < 60) return 'há instantes';
  if (min < 60) return `há ${min} min`;
  if (hour < 24) return `há ${hour} h`;
  if (day === 1) return 'ontem';
  if (day < 30) return `há ${day} dias`;
  const mo = Math.floor(day / 30);
  if (mo < 12) return `há ${mo} ${mo === 1 ? 'mês' : 'meses'}`;
  const yr = Math.floor(day / 365);
  return `há ${yr} ${yr === 1 ? 'ano' : 'anos'}`;
}

function parseDate(s: string): Date | null {
  const iso = new Date(s);
  if (!Number.isNaN(iso.getTime())) return iso;
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
  if (!m) return null;
  const [, dd, mm, yyyy] = m;
  const d = new Date(Number(yyyy), Number(mm) - 1, Number(dd));
  return Number.isNaN(d.getTime()) ? null : d;
}
