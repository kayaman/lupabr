/**
 * Thin client for portaldatransparencia.gov.br public API.
 * Auth: chave-api-dados header (registered at portaldatransparencia.gov.br/api-de-dados).
 *
 * IV-2: every response is parsed against a Zod schema. Shape mismatches are
 * surfaced to the tool-loop as graceful errors rather than silent crashes.
 *
 * Endpoints sourced from the official Swagger:
 *   https://api.portaldatransparencia.gov.br/swagger-ui/index.html
 */
import { z } from 'zod';

const BASE = 'https://api.portaldatransparencia.gov.br/api-de-dados';

let apiKey: string | null = null;

export function configurePortal(key: string) {
  apiKey = key;
}

export class PortalShapeError extends Error {
  constructor(
    readonly path: string,
    readonly issues: z.core.$ZodIssue[],
  ) {
    super(`Portal response shape mismatch on ${path}: ${issues.length} issue(s)`);
    this.name = 'PortalShapeError';
  }
}

async function request<T>(
  path: string,
  schema: z.ZodType<T>,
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
  const json: unknown = await res.json();
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw new PortalShapeError(path, parsed.error.issues);
  }
  return parsed.data;
}

// Schemas — `loose` so unexpected fields are kept (we just don't trust the model
// to consume them); `passthrough` would also work. We mark optional everything
// that isn't load-bearing for the agent's analysis.
const OrgaoSchema = z.looseObject({
  codigo: z.string(),
  descricao: z.string(),
  codigoSiafi: z.string().optional(),
});
export type Orgao = z.infer<typeof OrgaoSchema>;
const OrgaosSchema = z.array(OrgaoSchema);

export async function searchOrgaos(query: string, pagina = 1): Promise<Orgao[]> {
  return request('/orgaos-siafi', OrgaosSchema, { descricao: query, pagina });
}

const DespesaPorFuncaoSchema = z.looseObject({
  funcao: z.looseObject({ codigo: z.string(), descricao: z.string() }).optional(),
  empenhado: z.number().optional(),
  liquidado: z.number().optional(),
  pago: z.number().optional(),
});
export type DespesaPorFuncao = z.infer<typeof DespesaPorFuncaoSchema>;
const DespesasSchema = z.array(DespesaPorFuncaoSchema);

export async function getDespesasPorOrgao(args: {
  codigoOrgao: string;
  ano: number;
  pagina?: number;
}): Promise<DespesaPorFuncao[]> {
  return request('/despesas/por-orgao', DespesasSchema, {
    codigoOrgao: args.codigoOrgao,
    ano: args.ano,
    pagina: args.pagina ?? 1,
  });
}

const EmpenhoSchema = z.looseObject({
  id: z.string().optional(),
  numero: z.string().optional(),
  ug: z.looseObject({ codigo: z.string(), descricao: z.string() }).optional(),
  data: z.string().optional(),
  valor: z.number().optional(),
  favorecido: z
    .looseObject({ nome: z.string().optional(), cnpjCpf: z.string().optional() })
    .optional(),
  observacao: z.string().optional(),
});
export type Empenho = z.infer<typeof EmpenhoSchema>;
const EmpenhosSchema = z.array(EmpenhoSchema);

export async function getEmpenhos(args: {
  codigoOrgao: string;
  ano: number;
  pagina?: number;
}): Promise<Empenho[]> {
  return request('/empenhos', EmpenhosSchema, {
    codigoOrgao: args.codigoOrgao,
    ano: args.ano,
    pagina: args.pagina ?? 1,
  });
}

const ContratoSchema = z.looseObject({
  id: z.string().optional(),
  numero: z.string().optional(),
  objeto: z.string().optional(),
  valorInicialCompra: z.number().optional(),
  fornecedor: z
    .looseObject({ nome: z.string().optional(), cnpjCpf: z.string().optional() })
    .optional(),
  unidadeGestora: z.looseObject({ codigo: z.string(), descricao: z.string() }).optional(),
  dataAssinatura: z.string().optional(),
});
export type Contrato = z.infer<typeof ContratoSchema>;
const ContratosSchema = z.array(ContratoSchema);

export async function getContratos(args: {
  codigoOrgao: string;
  ano: number;
  valorInicialMin?: number;
  pagina?: number;
}): Promise<Contrato[]> {
  return request('/contratos', ContratosSchema, {
    codigoOrgao: args.codigoOrgao,
    ano: args.ano,
    valorInicialDe: args.valorInicialMin,
    pagina: args.pagina ?? 1,
  });
}

const ServidorSchema = z.looseObject({
  id: z.string().optional(),
  nome: z.string().optional(),
  cargo: z.looseObject({ descricao: z.string() }).optional(),
  orgaoExercicio: z
    .looseObject({ sigla: z.string().optional(), nome: z.string().optional() })
    .optional(),
  situacao: z.string().optional(),
});
export type Servidor = z.infer<typeof ServidorSchema>;
const ServidoresSchema = z.array(ServidorSchema);

export async function getServidores(args: {
  codigoOrgao: string;
  pagina?: number;
}): Promise<Servidor[]> {
  return request('/servidores', ServidoresSchema, {
    orgaoServidorExercicio: args.codigoOrgao,
    pagina: args.pagina ?? 1,
    situacao: 'Ativo',
  });
}
