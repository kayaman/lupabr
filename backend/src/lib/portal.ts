/**
 * Thin client for portaldatransparencia.gov.br public API.
 * Auth: chave-api-dados header (registered at portaldatransparencia.gov.br/api-de-dados).
 *
 * Endpoints sourced from the official Swagger:
 *   https://api.portaldatransparencia.gov.br/swagger-ui/index.html
 */

const BASE = 'https://api.portaldatransparencia.gov.br/api-de-dados';

let apiKey: string | null = null;

export function configurePortal(key: string) {
  apiKey = key;
}

async function request<T>(
  path: string,
  query: Record<string, string | number | undefined>,
): Promise<T> {
  if (!apiKey) throw new Error('Portal API key not configured');
  const url = new URL(`${BASE}${path}`);
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null || v === '') continue;
    url.searchParams.set(k, String(v));
  }
  const res = await fetch(url, {
    headers: {
      'chave-api-dados': apiKey,
      Accept: 'application/json',
    },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Portal ${res.status} ${res.statusText} on ${path}: ${text.slice(0, 200)}`);
  }
  return (await res.json()) as T;
}

export type Orgao = {
  codigo: string;
  descricao: string;
  codigoSiafi?: string;
};

export async function searchOrgaos(query: string, pagina = 1): Promise<Orgao[]> {
  return request<Orgao[]>('/orgaos-siafi', { descricao: query, pagina });
}

export type DespesaPorFuncao = {
  funcao: { codigo: string; descricao: string };
  empenhado: number;
  liquidado: number;
  pago: number;
};

export async function getDespesasPorOrgao(args: {
  codigoOrgao: string;
  ano: number;
  pagina?: number;
}): Promise<DespesaPorFuncao[]> {
  return request<DespesaPorFuncao[]>('/despesas/por-orgao', {
    codigoOrgao: args.codigoOrgao,
    ano: args.ano,
    pagina: args.pagina ?? 1,
  });
}

export type Empenho = {
  id: string;
  numero: string;
  ug: { codigo: string; descricao: string };
  data: string;
  valor: number;
  favorecido?: { nome?: string; cnpjCpf?: string };
  observacao?: string;
};

export async function getEmpenhos(args: {
  codigoOrgao: string;
  ano: number;
  pagina?: number;
}): Promise<Empenho[]> {
  return request<Empenho[]>('/empenhos', {
    codigoOrgao: args.codigoOrgao,
    ano: args.ano,
    pagina: args.pagina ?? 1,
  });
}

export type Contrato = {
  id: string;
  numero: string;
  objeto: string;
  valorInicialCompra: number;
  fornecedor: { nome: string; cnpjCpf: string };
  unidadeGestora: { codigo: string; descricao: string };
  dataAssinatura: string;
};

export async function getContratos(args: {
  codigoOrgao: string;
  ano: number;
  valorInicialMin?: number;
  pagina?: number;
}): Promise<Contrato[]> {
  return request<Contrato[]>('/contratos', {
    codigoOrgao: args.codigoOrgao,
    ano: args.ano,
    valorInicialDe: args.valorInicialMin,
    pagina: args.pagina ?? 1,
  });
}

export type Servidor = {
  id: string;
  nome: string;
  cargo?: { descricao: string };
  orgaoExercicio?: { sigla: string; nome: string };
  situacao?: string;
};

export async function getServidores(args: {
  codigoOrgao: string;
  pagina?: number;
}): Promise<Servidor[]> {
  return request<Servidor[]>('/servidores', {
    orgaoServidorExercicio: args.codigoOrgao,
    pagina: args.pagina ?? 1,
    situacao: 'Ativo',
  });
}
