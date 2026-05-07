/**
 * PT-BR currency abbreviations: `R$ 1,2 bi`, `R$ 850 mi`, `R$ 12,4 mil`.
 * Always show the abbreviation in compact UI; never spell "bilhões".
 */
export function formatCurrencyAbbrev(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1e12) return `${sign}R$ ${formatDecimal(abs / 1e12)} tri`;
  if (abs >= 1e9) return `${sign}R$ ${formatDecimal(abs / 1e9)} bi`;
  if (abs >= 1e6) return `${sign}R$ ${formatDecimal(abs / 1e6)} mi`;
  if (abs >= 1e3) return `${sign}R$ ${formatDecimal(abs / 1e3)} mil`;
  return `${sign}R$ ${formatDecimal(abs)}`;
}

function formatDecimal(n: number, fractionDigits = 1): string {
  return new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: fractionDigits,
  }).format(n);
}

export function formatDateLong(iso: string): string {
  return new Intl.DateTimeFormat('pt-BR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(iso));
}

export function formatDateShort(iso: string): string {
  return new Intl.DateTimeFormat('pt-BR').format(new Date(iso));
}

export function formatRelative(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  const diffMs = now.getTime() - date.getTime();
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return 'agora';
  if (minutes < 60) return `${minutes}min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'ontem';
  if (days < 7) return `${days} dias`;
  if (days < 30) return `${Math.floor(days / 7)} sem`;
  return `${Math.floor(days / 30)} mês`;
}
