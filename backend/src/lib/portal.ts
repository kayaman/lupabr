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
import { getPortalApiKey, invalidateSecretsCache, portalSecretId } from './secrets';

const BASE = 'https://api.portaldatransparencia.gov.br/api-de-dados';
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_ATTEMPTS = 3; // 1 try + 2 retries
// /servidores answers in ~11s even with filters (measured live, 2026-12).
const SLOW_REQUEST_TIMEOUT_MS = 25_000;

export class PortalShapeError extends Error {
  constructor(
    readonly path: string,
    readonly issues: z.core.$ZodIssue[],
  ) {
    super(`Portal response shape mismatch on ${path}: ${issues.length} issue(s)`);
    this.name = 'PortalShapeError';
  }
}

export class PortalHttpError extends Error {
  constructor(
    readonly path: string,
    readonly status: number,
    detail: string,
  ) {
    super(`Portal ${status} on ${path}: ${detail.slice(0, 200)}`);
    this.name = 'PortalHttpError';
  }
}

/**
 * Retry policy for one failed Portal attempt.
 *
 * @param failure  `status` is the HTTP status, or `'timeout'` / `'network'`
 *                 when no response arrived. `retryAfter` is the parsed
 *                 Retry-After header in seconds, when the Portal sent one.
 * @param attempt  1-based number of the attempt that just failed.
 * @returns        milliseconds to wait before the next attempt, or `null`
 *                 to give up and surface the error to the tool loop.
 *
 * Constraints: the whole /ask run must finish inside the Lambda timeout, the
 * Portal key is shared by every concurrent /ask (so hammering on 429 hurts
 * everyone), and 401 is handled separately (cache invalidation) — don't
 * retry it here.
 */
export function retryDelayMs(
  failure: { status: number | 'timeout' | 'network'; retryAfter?: number },
  attempt: number,
): number | null {
  const { status, retryAfter } = failure;
  // A timeout already burned 10s of a ~30s budget; another try rarely fits.
  if (status === 'timeout') return null;
  const transient = status === 'network' || status === 429 || (status >= 500 && status <= 599);
  if (!transient) return null;
  if (retryAfter !== undefined) {
    // Honour the Portal's ask only when it fits the request budget.
    return retryAfter <= MAX_RETRY_DELAY_MS / 1000 ? retryAfter * 1000 : null;
  }
  // Exponential backoff (300ms, 600ms…) with full jitter so parallel
  // requests that failed together don't retry in lockstep.
  const base = Math.min(300 * 2 ** (attempt - 1), MAX_RETRY_DELAY_MS);
  return Math.round(base / 2 + Math.random() * (base / 2));
}

const MAX_RETRY_DELAY_MS = 2_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function request<T>(
  path: string,
  schema: z.ZodType<T>,
  query: Record<string, string | number | undefined>,
  opts: { timeoutMs?: number } = {},
): Promise<T> {
  const url = new URL(`${BASE}${path}`);
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null || v === '') continue;
    url.searchParams.set(k, String(v));
  }

  let refreshedKey = false;
  for (let attempt = 1; ; attempt++) {
    // Read through the TTL cache every call so a rotated key is picked up
    // without waiting for the container to recycle.
    const apiKey = await getPortalApiKey();
    let res: Response;
    try {
      res = await fetch(url, {
        headers: { 'chave-api-dados': apiKey, Accept: 'application/json' },
        signal: AbortSignal.timeout(opts.timeoutMs ?? REQUEST_TIMEOUT_MS),
      });
    } catch (e) {
      const status = e instanceof Error && e.name === 'TimeoutError' ? 'timeout' : 'network';
      const delay = attempt < MAX_ATTEMPTS ? retryDelayMs({ status }, attempt) : null;
      if (delay === null) {
        throw new PortalHttpError(path, 0, status === 'timeout' ? 'timed out' : String(e));
      }
      await sleep(delay);
      continue;
    }

    if (res.ok) {
      const json: unknown = await res.json();
      const parsed = schema.safeParse(json);
      if (!parsed.success) throw new PortalShapeError(path, parsed.error.issues);
      return parsed.data;
    }

    const text = await res.text().catch(() => '');
    if (res.status === 401 && !refreshedKey) {
      // Key was rotated or revoked: drop the cached value and try once more.
      invalidateSecretsCache(portalSecretId());
      refreshedKey = true;
      continue;
    }
    const retryAfterHeader = Number.parseInt(res.headers.get('retry-after') ?? '', 10);
    const delay =
      attempt < MAX_ATTEMPTS && res.status !== 401
        ? retryDelayMs(
            {
              status: res.status,
              ...(Number.isFinite(retryAfterHeader) ? { retryAfter: retryAfterHeader } : {}),
            },
            attempt,
          )
        : null;
    if (delay === null) throw new PortalHttpError(path, res.status, text);
    await sleep(delay);
  }
}

// Schemas follow the official OpenAPI spec
// (https://api.portaldatransparencia.gov.br/v3/api-docs) checked against live
// responses. They are `loose` (unknown fields kept) and declare only the
// fields we rely on, all optional, so a Portal change degrades gracefully.
// Money: most endpoints send BR-formatted strings ("209.665.968.602,07");
// contratos/licitacoes/viagens send numbers. `money` accepts both.

/** Parse "1.234.567,89" (or a number) into a number; blank → undefined. */
export function parseBrMoney(v: unknown): number | undefined {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v !== 'string' || v.trim() === '') return undefined;
  const n = Number(v.trim().replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : undefined;
}
const money = z.preprocess(parseBrMoney, z.number().optional());
const str = z.string().nullish();
const named = z.looseObject({ nome: str }).nullish();

/** Format a 1-12 month and year as the Portal's DD/MM/AAAA month bounds. */
function monthBounds(ano: number, mes: number): { de: string; ate: string } {
  const mm = String(mes).padStart(2, '0');
  const last = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
  return { de: `01/${mm}/${ano}`, ate: `${last}/${mm}/${ano}` };
}

/**
 * The orgão search endpoints do a case- AND accent-sensitive substring match
 * ("Saúde" finds the ministry; "saude", "SAÚDE" find nothing). Query a few
 * spellings and merge the results.
 */
function searchVariants(q: string): string[] {
  const t = q.trim();
  const stripped = t.normalize('NFD').replace(/\p{Diacritic}/gu, '');
  // Title Case, but PT connectives stay lowercase: "Ministério da Saúde".
  const small = new Set(['da', 'de', 'do', 'das', 'dos', 'e']);
  const title = t
    .toLowerCase()
    .split(/\s+/)
    .map((w, i) => (i > 0 && small.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ');
  return [...new Set([t, title, stripped.toUpperCase()])].filter(Boolean);
}

async function searchByVariants<T extends { codigo?: string }>(
  path: string,
  schema: z.ZodType<T[]>,
  query: string,
): Promise<T[]> {
  const results = await Promise.all(
    searchVariants(query).map((descricao) => request(path, schema, { descricao, pagina: 1 })),
  );
  const seen = new Set<string>();
  return results.flat().filter((o) => {
    const k = o.codigo ?? JSON.stringify(o);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

const OrgaoSchema = z.looseObject({ codigo: z.string(), descricao: z.string() });
export type Orgao = z.infer<typeof OrgaoSchema>;
const OrgaosSchema = z.array(OrgaoSchema);

/** SIAFI órgão codes — used by despesas, contratos, licitações, viagens, cartões, imóveis. */
export async function searchOrgaos(query: string): Promise<Orgao[]> {
  return searchByVariants('/orgaos-siafi', OrgaosSchema, query);
}

/** SIAPE órgão codes — a different numbering, used only by /servidores. */
export async function searchOrgaosSiape(query: string): Promise<Orgao[]> {
  return searchByVariants('/orgaos-siape', OrgaosSchema, query);
}

const DespesaAnualSchema = z.looseObject({
  ano: z.number().nullish(),
  orgao: str,
  codigoOrgao: str,
  orgaoSuperior: str,
  codigoOrgaoSuperior: str,
  empenhado: money,
  liquidado: money,
  pago: money,
});
export type DespesaAnual = z.infer<typeof DespesaAnualSchema>;
const DespesasAnuaisSchema = z.array(DespesaAnualSchema);

/**
 * Annual spending (empenhado/liquidado/pago) for an órgão and its vinculadas.
 * The code may be a ministry (órgão superior) or a vinculada; try the former
 * first, then the latter.
 */
export async function getDespesasPorOrgao(args: {
  codigoOrgao: string;
  ano: number;
}): Promise<DespesaAnual[]> {
  const asSuperior = await request('/despesas/por-orgao', DespesasAnuaisSchema, {
    ano: args.ano,
    orgaoSuperior: args.codigoOrgao,
    pagina: 1,
  });
  if (asSuperior.length > 0) return asSuperior;
  return request('/despesas/por-orgao', DespesasAnuaisSchema, {
    ano: args.ano,
    orgao: args.codigoOrgao,
    pagina: 1,
  });
}

const ContratoSchema = z.looseObject({
  id: z.number().nullish(),
  numero: str,
  objeto: str,
  situacaoContrato: str,
  modalidadeCompra: str,
  unidadeGestora: z.looseObject({ codigo: str, nome: str }).nullish(),
  dataAssinatura: str,
  dataInicioVigencia: str,
  dataFimVigencia: str,
  fornecedor: z
    .looseObject({ nome: str, cnpjFormatado: str, cpfFormatado: str, tipo: str })
    .nullish(),
  valorInicialCompra: money,
  valorFinalCompra: money,
});
export type Contrato = z.infer<typeof ContratoSchema>;
const ContratosSchema = z.array(ContratoSchema);

/** Contracts in force during `ano` (vigência window), optional min value. */
export async function getContratos(args: {
  codigoOrgao: string;
  ano: number;
  valorInicialMin?: number;
  pagina?: number;
}): Promise<Contrato[]> {
  const rows = await request('/contratos', ContratosSchema, {
    codigoOrgao: args.codigoOrgao,
    dataInicial: `01/01/${args.ano}`,
    dataFinal: `31/12/${args.ano}`,
    pagina: args.pagina ?? 1,
  });
  // The API has no value filter: apply it to the page we got.
  const min = args.valorInicialMin;
  return min === undefined ? rows : rows.filter((c) => (c.valorInicialCompra ?? 0) >= min);
}

const SancaoBase = {
  id: z.number().nullish(),
  dataInicioSancao: str,
  dataFimSancao: str,
  dataPublicacaoSancao: str,
  tipoSancao: z.looseObject({ descricaoResumida: str }).nullish(),
  orgaoSancionador: z.looseObject({ nome: str, siglaUf: str, poder: str, esfera: str }).nullish(),
  sancionado: z.looseObject({ nome: str, codigoFormatado: str }).nullish(),
  fundamentacao: z.array(z.looseObject({ codigo: str, descricao: str })).nullish(),
  detalhamentoPublicacao: str,
  linkPublicacao: str,
  numeroProcesso: str,
};
const CeisEntrySchema = z.looseObject(SancaoBase);
export type CeisEntry = z.infer<typeof CeisEntrySchema>;
const CnepEntrySchema = z.looseObject({ ...SancaoBase, valorMulta: money });
export type CnepEntry = z.infer<typeof CnepEntrySchema>;

/** Sanction lookups match CPF/CNPJ digits, and names only in UPPERCASE. */
function sancaoQuery(args: { cpfCnpj?: string; nome?: string; pagina?: number }) {
  return {
    ...(args.cpfCnpj ? { codigoSancionado: args.cpfCnpj.replace(/\D/g, '') } : {}),
    ...(args.nome ? { nomeSancionado: args.nome.toUpperCase() } : {}),
    pagina: args.pagina ?? 1,
  };
}

/** /ceis — Cadastro de Empresas Inidôneas e Suspensas (the "lista suja"). */
export async function getCeis(args: {
  cpfCnpj?: string;
  nome?: string;
  pagina?: number;
}): Promise<CeisEntry[]> {
  return request('/ceis', z.array(CeisEntrySchema), sancaoQuery(args));
}

/** /cnep — sanctions under the Lei Anticorrupção (adds valorMulta). */
export async function getCnep(args: {
  cpfCnpj?: string;
  nome?: string;
  pagina?: number;
}): Promise<CnepEntry[]> {
  return request('/cnep', z.array(CnepEntrySchema), sancaoQuery(args));
}

/**
 * /emendas — parliamentary amendments. `funcao`/`subfuncao` are names (not
 * objects) and values are BR-formatted strings. The API can't filter by
 * author type, so `tipoAutor` filters the returned page.
 */
const EmendaSchema = z.looseObject({
  codigoEmenda: str,
  ano: z.number().nullish(),
  tipoEmenda: str,
  autor: str,
  nomeAutor: str,
  tipoAutor: str,
  ufAutor: str,
  numeroEmenda: str,
  localidadeDoGasto: str,
  funcao: str,
  subfuncao: str,
  valorEmpenhado: money,
  valorLiquidado: money,
  valorPago: money,
  valorRestoInscrito: money,
  valorRestoPago: money,
});
export type Emenda = z.infer<typeof EmendaSchema>;

export async function getEmendas(args: {
  ano: number;
  nomeAutor?: string;
  tipoAutor?: string;
  codigoFuncao?: string;
  pagina?: number;
}): Promise<Emenda[]> {
  const rows = await request('/emendas', z.array(EmendaSchema), {
    ano: args.ano,
    ...(args.nomeAutor ? { nomeAutor: args.nomeAutor } : {}),
    ...(args.codigoFuncao ? { codigoFuncao: args.codigoFuncao } : {}),
    pagina: args.pagina ?? 1,
  });
  const tipo = args.tipoAutor?.toLowerCase();
  return tipo ? rows.filter((e) => (e.tipoAutor ?? '').toLowerCase().includes(tipo)) : rows;
}

/** /peps — Pessoas Expostas Politicamente (snake_case fields). */
const PepEntrySchema = z.looseObject({
  cpf: str,
  nome: str,
  sigla_funcao: str,
  descricao_funcao: str,
  nivel_funcao: str,
  cod_orgao: str,
  nome_orgao: str,
  dt_inicio_exercicio: str,
  dt_fim_exercicio: str,
  dt_fim_carencia: str,
});
export type PepEntry = z.infer<typeof PepEntrySchema>;

export async function getPep(args: {
  cpf?: string;
  nome?: string;
  pagina?: number;
}): Promise<PepEntry[]> {
  return request('/peps', z.array(PepEntrySchema), {
    ...(args.cpf ? { cpf: args.cpf } : {}),
    ...(args.nome ? { nome: args.nome } : {}),
    pagina: args.pagina ?? 1,
  });
}

/**
 * /imoveis — federal functional real estate, by responsible órgão. The API
 * lists properties (address, status, region); it has no occupant filter.
 */
const ImovelSchema = z.looseObject({
  id: z.number().nullish(),
  dataReferencia: str,
  orgaoResponsavel: z.looseObject({ nome: str, codigoSIAFI: str }).nullish(),
  situacao: z.looseObject({ descricao: str }).nullish(),
  regiao: z.looseObject({ descricao: str }).nullish(),
  endereco: str,
  cep: str,
});
export type Imovel = z.infer<typeof ImovelSchema>;

export async function getImoveis(args: {
  codigoOrgao?: string;
  pagina?: number;
}): Promise<Imovel[]> {
  return request('/imoveis', z.array(ImovelSchema), {
    ...(args.codigoOrgao ? { codigoOrgaoSiafiResponsavelGestao: args.codigoOrgao } : {}),
    pagina: args.pagina ?? 1,
  });
}

/** /cartoes — federal corporate-card transactions, by statement month. */
const CartaoTransacaoSchema = z.looseObject({
  id: z.number().nullish(),
  mesExtrato: str,
  dataTransacao: str,
  valorTransacao: money,
  tipoCartao: z.looseObject({ descricao: str }).nullish(),
  estabelecimento: z.looseObject({ nome: str, cnpjFormatado: str, tipo: str }).nullish(),
  unidadeGestora: z.looseObject({ codigo: str, nome: str }).nullish(),
  portador: named,
});
export type CartaoTransacao = z.infer<typeof CartaoTransacaoSchema>;

export async function getCartoes(args: {
  ano: number;
  mes?: number;
  codigoOrgao?: string;
  cpfPortador?: string;
  pagina?: number;
}): Promise<CartaoTransacao[]> {
  const [ini, fim] = args.mes ? [args.mes, args.mes] : [1, 12];
  const mm = (m: number) => `${String(m).padStart(2, '0')}/${args.ano}`;
  return request('/cartoes', z.array(CartaoTransacaoSchema), {
    mesExtratoInicio: mm(ini),
    mesExtratoFim: mm(fim),
    ...(args.codigoOrgao ? { codigoOrgao: args.codigoOrgao } : {}),
    ...(args.cpfPortador ? { cpfPortador: args.cpfPortador.replace(/\D/g, '') } : {}),
    pagina: args.pagina ?? 1,
  });
}

/**
 * /licitacoes — biddings opened in ONE month (the API rejects longer
 * windows) for a required órgão. `modalidade` filters the page by name.
 */
const LicitacaoSchema = z.looseObject({
  id: z.number().nullish(),
  licitacao: z.looseObject({ numero: str, objeto: str, numeroProcesso: str }).nullish(),
  dataAbertura: str,
  dataResultadoCompra: str,
  dataPublicacao: str,
  situacaoCompra: str,
  modalidadeLicitacao: str,
  valor: money,
  municipio: z.looseObject({ nomeIBGE: str }).nullish(),
  unidadeGestora: z.looseObject({ codigo: str, nome: str }).nullish(),
});
export type Licitacao = z.infer<typeof LicitacaoSchema>;

export async function getLicitacoes(args: {
  codigoOrgao: string;
  ano: number;
  mes: number;
  modalidade?: string;
  pagina?: number;
}): Promise<Licitacao[]> {
  const { de, ate } = monthBounds(args.ano, args.mes);
  const rows = await request('/licitacoes', z.array(LicitacaoSchema), {
    codigoOrgao: args.codigoOrgao,
    dataInicial: de,
    dataFinal: ate,
    pagina: args.pagina ?? 1,
  });
  const mod = args.modalidade?.toLowerCase();
  return mod ? rows.filter((l) => (l.modalidadeLicitacao ?? '').toLowerCase().includes(mod)) : rows;
}

/**
 * /viagens — federal travel for an órgão, trips departing (and returning)
 * within ONE month: the API requires both windows and caps each at a month.
 */
const ViagemSchema = z.looseObject({
  id: z.number().nullish(),
  viagem: z.looseObject({ motivo: str, pcdp: str }).nullish(),
  situacao: str,
  tipoViagem: str,
  beneficiario: named,
  cargo: z.looseObject({ descricao: str }).nullish(),
  orgao: z.looseObject({ nome: str, sigla: str }).nullish(),
  dataInicioAfastamento: str,
  dataFimAfastamento: str,
  valorTotalDiarias: money,
  valorTotalPassagem: money,
  valorTotalViagem: money,
});
export type Viagem = z.infer<typeof ViagemSchema>;

export async function getViagens(args: {
  codigoOrgao: string;
  ano: number;
  mes: number;
  pagina?: number;
}): Promise<Viagem[]> {
  const { de, ate } = monthBounds(args.ano, args.mes);
  return request('/viagens', z.array(ViagemSchema), {
    dataIdaDe: de,
    dataIdaAte: ate,
    dataRetornoDe: de,
    dataRetornoAte: ate,
    codigoOrgao: args.codigoOrgao,
    pagina: args.pagina ?? 1,
  });
}

/**
 * /servidores — needs a SIAPE órgão code (see searchOrgaosSiape) or a CPF.
 * Rows are nested under `servidor`.
 */
const ServidorSchema = z.looseObject({
  servidor: z
    .looseObject({
      pessoa: named,
      situacao: str,
      tipoServidor: str,
      orgaoServidorExercicio: z.looseObject({ nome: str, sigla: str }).nullish(),
      orgaoServidorLotacao: z.looseObject({ nome: str, sigla: str }).nullish(),
    })
    .nullish(),
});
export type Servidor = z.infer<typeof ServidorSchema>;

export async function getServidores(args: {
  codigoOrgaoSiape?: string;
  cpf?: string;
  pagina?: number;
}): Promise<Servidor[]> {
  return request(
    '/servidores',
    z.array(ServidorSchema),
    {
      ...(args.codigoOrgaoSiape ? { orgaoServidorExercicio: args.codigoOrgaoSiape } : {}),
      ...(args.cpf ? { cpf: args.cpf.replace(/\D/g, '') } : {}),
      situacaoServidor: 1, // ativos (without it the query took ~50s live)
      pagina: args.pagina ?? 1,
    },
    { timeoutMs: SLOW_REQUEST_TIMEOUT_MS },
  );
}
