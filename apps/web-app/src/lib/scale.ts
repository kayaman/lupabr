/**
 * NF-D-3: number-scale explainer.
 *
 * Parses the PT-BR strings Claude returns in callout blocks ("R$ 487 mi",
 * "R$ 162,3 bi", "21.402", "R$ 4.218.770") and emits 2–3 citizen-grade
 * comparison strings — salários mínimos, hospitais municipais, prefeituras
 * de pequeno porte, per habitante BR.
 *
 * Constants are deliberately defined here as named values so we can bump
 * them annually without hunting through the codebase.
 */

// Anchors — bump annually. Salário mínimo nacional 2025: Lei 14.663/2024.
const SALARIO_MINIMO_BRL = 1518;
// Brazilian population — IBGE Censo 2022. Bump on next census release.
const POP_BR = 203_000_000;
// Approximate annual budget of a small-city prefeitura (~30k habitantes).
// IBGE/Tesouro 2023 averages cluster around R$ 30 mi; refine if a better
// reference is available.
const PREFEITURA_PEQUENA_BRL = 30_000_000;
// Approximate annual operating cost of a small municipal hospital (~50 leitos).
const HOSPITAL_PEQUENO_BRL = 12_000_000;

export type ScaleParse = { value: number; isMonetary: boolean };

/**
 * Parse a PT-BR number string. Accepts:
 *   "R$ 487 mi", "R$ 162,3 bi", "R$ 1,2 tri", "R$ 1.412", "R$ 4.218.770,00",
 *   "21.402", "1.234"
 * Returns null when the string can't be confidently parsed.
 */
export function parsePtBrNumber(input: string): ScaleParse | null {
  if (!input) return null;
  const isMonetary = /R\$/i.test(input);
  // Strip currency, NBSP, regular space — keep digits, separators, and suffix.
  const cleaned = input.replace(/R\$/gi, '').replace(/ /g, ' ').trim();

  const m = /^(-?[\d.,]+)\s*(mil|mi|bi|bilh[õo]es|tri|trilh[õo]es)?$/i.exec(cleaned);
  if (!m) return null;
  const num = m[1] ?? '';
  const suffix = (m[2] ?? '').toLowerCase();

  // PT-BR: commas are decimal, dots are thousand separators.
  // To avoid ambiguity, only treat the LAST dot/comma as decimal if it
  // appears with 1–2 trailing digits AND the rest of the string has no other
  // commas/dots in conflicting positions. Easier heuristic: if a comma is
  // present, it's the decimal separator and dots are thousands. Otherwise
  // dots are thousands.
  let normalized: string;
  if (num.includes(',')) {
    normalized = num.replace(/\./g, '').replace(',', '.');
  } else {
    normalized = num.replace(/\./g, '');
  }
  const base = Number.parseFloat(normalized);
  if (!Number.isFinite(base)) return null;

  let mult = 1;
  if (suffix.startsWith('mil')) mult = 1_000;
  else if (suffix === 'mi') mult = 1_000_000;
  else if (suffix === 'bi' || suffix.startsWith('bilh')) mult = 1_000_000_000;
  else if (suffix.startsWith('tri') || suffix.startsWith('trilh')) mult = 1_000_000_000_000;

  return { value: base * mult, isMonetary };
}

const fmtIntPtBr = (n: number) =>
  new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 }).format(n);

const fmtDec1PtBr = (n: number) =>
  new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1, minimumFractionDigits: 0 }).format(n);

const fmtBrl = (n: number, fractionDigits = 0) =>
  new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(n);

/**
 * Build up to 3 citizen-grade comparison strings for an amount.
 * Each entry includes a label for context tagging in the UI.
 */
export type Comparison = {
  kind: 'per-capita' | 'salarios' | 'hospitais' | 'prefeituras';
  text: string;
};

export function buildScaleComparisons(parsed: ScaleParse): Comparison[] {
  const out: Comparison[] = [];
  const { value, isMonetary } = parsed;

  if (!isMonetary) {
    // Pure counts — give a "1 a cada N habitantes" anchor when meaningful.
    if (value > 0 && value < POP_BR / 50) {
      const oneEvery = Math.round(POP_BR / value);
      out.push({
        kind: 'per-capita',
        text: `≈ 1 a cada ${fmtIntPtBr(oneEvery)} habitantes do Brasil`,
      });
    }
    return out;
  }

  // Monetary anchors — order matters; we keep the first 3 that fire.
  const perCapita = value / POP_BR;
  if (perCapita >= 1) {
    out.push({
      kind: 'per-capita',
      text: `≈ ${fmtBrl(perCapita)} por habitante do Brasil`,
    });
  } else if (perCapita >= 0.01) {
    out.push({
      kind: 'per-capita',
      text: `≈ ${fmtBrl(perCapita, 2)} por habitante do Brasil`,
    });
  }

  const salarios = value / SALARIO_MINIMO_BRL;
  if (salarios >= 2) {
    out.push({
      kind: 'salarios',
      text: `≈ ${fmtIntPtBr(salarios)} salários mínimos`,
    });
  }

  if (value >= PREFEITURA_PEQUENA_BRL) {
    const prefs = value / PREFEITURA_PEQUENA_BRL;
    out.push({
      kind: 'prefeituras',
      text: `≈ ${prefs >= 100 ? fmtIntPtBr(prefs) : fmtDec1PtBr(prefs)} prefeituras de pequeno porte (orçamento anual)`,
    });
  } else if (value >= HOSPITAL_PEQUENO_BRL / 2) {
    const hospitais = value / HOSPITAL_PEQUENO_BRL;
    out.push({
      kind: 'hospitais',
      text: `≈ ${hospitais >= 100 ? fmtIntPtBr(hospitais) : fmtDec1PtBr(hospitais)} hospitais municipais (custeio anual)`,
    });
  }

  return out.slice(0, 3);
}
