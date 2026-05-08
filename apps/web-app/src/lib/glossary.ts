/**
 * NF wave 4: in-line glossary tooltips for citizen-grade depth.
 *
 * Maps Portal-da-Transparência jargon to plain-language PT-BR definitions.
 * Renderers wrap matched terms in <abbr title> elements; CSS styles them with
 * a dotted underline so a citizen can read the full sentence and disambiguate
 * acronyms by hover or tap.
 *
 * Definitions are intentionally short (one sentence) and avoid further jargon.
 */

export type GlossaryTerm = {
  /** Display form. Match is case-insensitive on word boundaries. */
  term: string;
  /** Plain-language definition, PT-BR. */
  definition: string;
  /** When true, allow matching as a stand-alone acronym only (case-sensitive). */
  acronymOnly?: boolean;
};

export const GLOSSARY: GlossaryTerm[] = [
  {
    term: 'SIAFI',
    definition:
      'Sistema Integrado de Administração Financeira do Governo Federal — o sistema oficial onde todos os gastos federais são registrados.',
    acronymOnly: true,
  },
  {
    term: 'SIASG',
    definition:
      'Sistema Integrado de Administração de Serviços Gerais — registra contratos e compras do governo federal.',
    acronymOnly: true,
  },
  {
    term: 'CGU',
    definition: 'Controladoria-Geral da União — órgão federal de fiscalização e transparência.',
    acronymOnly: true,
  },
  {
    term: 'TCU',
    definition: 'Tribunal de Contas da União — fiscaliza a aplicação de recursos federais.',
    acronymOnly: true,
  },
  {
    term: 'UG',
    definition:
      'Unidade Gestora — cada repartição que executa o orçamento dentro de um ministério.',
    acronymOnly: true,
  },
  {
    term: 'CNPJ',
    definition:
      'Cadastro Nacional de Pessoa Jurídica — identifica empresas e órgãos públicos no Brasil.',
    acronymOnly: true,
  },
  {
    term: 'CPF',
    definition: 'Cadastro de Pessoas Físicas — identifica cidadãos brasileiros.',
    acronymOnly: true,
  },
  {
    term: 'FUNDEB',
    definition:
      'Fundo de Manutenção e Desenvolvimento da Educação Básica — principal fundo da educação pública brasileira.',
    acronymOnly: true,
  },
  {
    term: 'SUS',
    definition: 'Sistema Único de Saúde — serviço público de saúde do Brasil.',
    acronymOnly: true,
  },
  {
    term: 'FNS',
    definition: 'Fundo Nacional de Saúde — principal fundo de financiamento do SUS.',
    acronymOnly: true,
  },
  {
    term: 'INCA',
    definition: 'Instituto Nacional de Câncer — referência federal em oncologia no Brasil.',
    acronymOnly: true,
  },
  {
    term: 'FIOCRUZ',
    definition:
      'Fundação Oswaldo Cruz — instituição pública de pesquisa em saúde, vinculada ao Ministério da Saúde.',
    acronymOnly: true,
  },
  {
    term: 'ANVISA',
    definition: 'Agência Nacional de Vigilância Sanitária — regula medicamentos e alimentos.',
    acronymOnly: true,
  },
  {
    term: 'IBGE',
    definition:
      'Instituto Brasileiro de Geografia e Estatística — órgão oficial de estatísticas do Brasil.',
    acronymOnly: true,
  },
  {
    term: 'INEP',
    definition:
      'Instituto Nacional de Estudos e Pesquisas Educacionais — produz estatísticas educacionais.',
    acronymOnly: true,
  },
  {
    term: 'INSS',
    definition: 'Instituto Nacional do Seguro Social — pagamentos previdenciários federais.',
    acronymOnly: true,
  },
  {
    term: 'PNAD',
    definition: 'Pesquisa Nacional por Amostra de Domicílios — pesquisa social do IBGE.',
    acronymOnly: true,
  },
  {
    term: 'NE',
    definition:
      'Nota de Empenho — documento que reserva recursos do orçamento para um gasto específico.',
    acronymOnly: true,
  },
  {
    term: 'PIB',
    definition: 'Produto Interno Bruto — soma de todos os bens e serviços produzidos no país.',
    acronymOnly: true,
  },
  // Lowercase domain words (matched on word boundary, case-insensitive)
  {
    term: 'empenho',
    definition: 'Reserva formal de dinheiro do orçamento para uma despesa que ainda vai ser paga.',
  },
  {
    term: 'liquidação',
    definition:
      'Etapa do gasto público em que o serviço é confirmado como entregue antes do pagamento.',
  },
  {
    term: 'diárias',
    definition:
      'Valores pagos a servidores por dia em viagens a serviço (alimentação, transporte e hospedagem).',
  },
  {
    term: 'favorecido',
    definition: 'Pessoa ou empresa que recebe um pagamento do governo.',
  },
  {
    term: 'orçamento',
    definition:
      'Planejamento anual de receitas e despesas do governo, aprovado pelo Congresso (LOA).',
  },
];

/**
 * Linearize the glossary into a single regex that catches the longest match
 * first. Acronym-only terms match case-sensitively as a whole word; lowercase
 * domain words match case-insensitively on word boundaries.
 */
function buildPattern(): { re: RegExp; lookup: Map<string, GlossaryTerm> } {
  const lookup = new Map<string, GlossaryTerm>();
  // Sort longest first so "FUNDEB" beats "NE".
  const sorted = [...GLOSSARY].sort((a, b) => b.term.length - a.term.length);
  const parts = sorted.map((g) => {
    lookup.set(g.term.toLowerCase(), g);
    // Escape regex meta if any (none today, but defensive).
    return g.term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  });
  // Word-boundary anchors. JS doesn't have Unicode word boundaries, so use
  // ASCII (\b) — that's fine for our ASCII terms.
  const re = new RegExp(`\\b(${parts.join('|')})\\b`, 'g');
  return { re, lookup };
}

const PATTERN = buildPattern();

export type GlossarySegment =
  | { kind: 'text'; text: string }
  | { kind: 'term'; text: string; definition: string };

/** Split a paragraph of text into segments, marking glossary hits. */
export function highlightGlossary(text: string): GlossarySegment[] {
  if (!text) return [];
  const segments: GlossarySegment[] = [];
  PATTERN.re.lastIndex = 0;
  let cursor = 0;
  let match: RegExpExecArray | null = PATTERN.re.exec(text);
  while (match !== null) {
    const matched = match[0];
    const start = match.index;
    const term = PATTERN.lookup.get(matched.toLowerCase());
    if (term) {
      // Acronym-only entries must match exactly as written (uppercase).
      if (term.acronymOnly && matched !== term.term) {
        match = PATTERN.re.exec(text);
        continue;
      }
      if (start > cursor) {
        segments.push({ kind: 'text', text: text.slice(cursor, start) });
      }
      segments.push({ kind: 'term', text: matched, definition: term.definition });
      cursor = start + matched.length;
    }
    match = PATTERN.re.exec(text);
  }
  if (cursor < text.length) segments.push({ kind: 'text', text: text.slice(cursor) });
  return segments;
}
