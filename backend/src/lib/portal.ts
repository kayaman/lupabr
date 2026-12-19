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
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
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

/**
 * /ceis — Cadastro de Empresas Inidôneas e Suspensas (the federal "lista
 * suja"). Companies and people that have been sanctioned and are
 * provisionally barred from contracting with the União. Read this to
 * answer "is the supplier of contract X on the blacklist?" — one of the
 * single most story-worthy joins in the Portal.
 *
 * The Portal exposes /ceis with cpfCnpj or nome filters; both optional, but
 * at least one is generally needed to keep the payload sane. The agent
 * should pass the CNPJ from a previously-fetched contrato.fornecedor /
 * empenho.favorecido row whenever it wants to cross-reference.
 */
const CeisEntrySchema = z.looseObject({
  // Note: the API mixes CPF / CNPJ depending on the entry. Both are
  // formatted strings.
  cpfFormatado: z.string().optional(),
  cnpjFormatado: z.string().optional(),
  nomeInformado: z.string().optional(),
  razaoSocial: z.string().optional(),
  nomeFantasia: z.string().optional(),
  dataInicioSancao: z.string().optional(),
  dataFinalSancao: z.string().optional(),
  orgaoSancionador: z
    .looseObject({
      nome: z.string().optional(),
      siglaUf: z.string().optional(),
      poder: z.string().optional(),
    })
    .optional(),
  tipoSancao: z.looseObject({ descricao: z.string().optional() }).optional(),
  fundamentacao: z.string().optional(),
  detalhamento: z.string().optional(),
});
export type CeisEntry = z.infer<typeof CeisEntrySchema>;
const CeisSchema = z.array(CeisEntrySchema);

export async function getCeis(args: {
  cpfCnpj?: string;
  nome?: string;
  pagina?: number;
}): Promise<CeisEntry[]> {
  return request('/ceis', CeisSchema, {
    ...(args.cpfCnpj ? { cpfCnpj: args.cpfCnpj } : {}),
    ...(args.nome ? { nome: args.nome } : {}),
    pagina: args.pagina ?? 1,
  });
}

/**
 * /cnep — Cadastro Nacional de Empresas Punidas, the companion list to CEIS
 * but specifically for sanctions under the Lei Anticorrupção (Lei 12.846).
 * Differs from CEIS in two ways worth knowing:
 *   1. Adds `valorMulta` — the monetary fine attached to each sanction.
 *   2. Tends to cover companies caught in corruption / harm-to-public-admin
 *      cases (CEIS is broader — also bidder fraud, contract default, etc.).
 * Combined with CEIS, the two cover the full federal sanction picture.
 */
const CnepEntrySchema = z.looseObject({
  cpfFormatado: z.string().optional(),
  cnpjFormatado: z.string().optional(),
  nomeInformado: z.string().optional(),
  razaoSocial: z.string().optional(),
  nomeFantasia: z.string().optional(),
  dataInicioSancao: z.string().optional(),
  dataFinalSancao: z.string().optional(),
  valorMulta: z.number().optional(),
  orgaoSancionador: z
    .looseObject({
      nome: z.string().optional(),
      siglaUf: z.string().optional(),
      poder: z.string().optional(),
    })
    .optional(),
  tipoSancao: z.looseObject({ descricao: z.string().optional() }).optional(),
  fundamentacao: z.string().optional(),
  detalhamento: z.string().optional(),
});
export type CnepEntry = z.infer<typeof CnepEntrySchema>;
const CnepSchema = z.array(CnepEntrySchema);

export async function getCnep(args: {
  cpfCnpj?: string;
  nome?: string;
  pagina?: number;
}): Promise<CnepEntry[]> {
  return request('/cnep', CnepSchema, {
    ...(args.cpfCnpj ? { cpfCnpj: args.cpfCnpj } : {}),
    ...(args.nome ? { nome: args.nome } : {}),
    pagina: args.pagina ?? 1,
  });
}

/**
 * /emendas — parliamentary amendments (earmarks) authored by deputies,
 * senators, and commissions. Each row pins a chunk of the federal budget to
 * a named author + function + locality, then exposes how much of it has been
 * empenhado / liquidado / pago. Politically hot data — the canonical "follow
 * the money" trail from a politician's name to a real disbursement.
 */
const EmendaSchema = z.looseObject({
  codigoEmenda: z.string().optional(),
  ano: z.union([z.string(), z.number()]).optional(),
  numeroEmenda: z.string().optional(),
  nomeAutor: z.string().optional(),
  // DEPUTADO / SENADOR / COMISSAO / BANCADA / RELATOR, etc.
  tipoAutor: z.string().optional(),
  localidadeDoGasto: z.string().optional(),
  funcao: z
    .looseObject({ codigo: z.string().optional(), descricao: z.string().optional() })
    .optional(),
  subfuncao: z
    .looseObject({ codigo: z.string().optional(), descricao: z.string().optional() })
    .optional(),
  valorEmpenhado: z.number().optional(),
  valorLiquidado: z.number().optional(),
  valorPago: z.number().optional(),
  valorRestoInscrito: z.number().optional(),
});
export type Emenda = z.infer<typeof EmendaSchema>;
const EmendasSchema = z.array(EmendaSchema);

export async function getEmendas(args: {
  ano: number;
  nomeAutor?: string;
  tipoAutor?: string;
  pagina?: number;
}): Promise<Emenda[]> {
  return request('/emendas', EmendasSchema, {
    ano: args.ano,
    ...(args.nomeAutor ? { nomeAutor: args.nomeAutor } : {}),
    ...(args.tipoAutor ? { tipoAutor: args.tipoAutor } : {}),
    pagina: args.pagina ?? 1,
  });
}

/**
 * /pessoas-fisicas-pep — Pessoas Expostas Politicamente. The Portal's
 * roster of people who currently hold (or recently held — there's a 5-year
 * carência window) a politically-sensitive public office. Complements
 * CEIS/CNEP on the integrity side: CEIS+CNEP answer "is this entity
 * sanctioned?", PEP answers "is this person politically exposed?". A hit
 * doesn't imply wrongdoing — it implies enhanced-due-diligence is owed.
 */
const PepEntrySchema = z.looseObject({
  cpfFormatado: z.string().optional(),
  nome: z.string().optional(),
  siglaFuncao: z.string().optional(),
  descricaoFuncao: z.string().optional(),
  nivelFuncao: z.string().optional(),
  nomeOrgao: z.string().optional(),
  dataInicioExercicio: z.string().optional(),
  dataFimExercicio: z.string().optional(),
  dataInicioCarencia: z.string().optional(),
  dataFimCarencia: z.string().optional(),
});
export type PepEntry = z.infer<typeof PepEntrySchema>;
const PepSchema = z.array(PepEntrySchema);

export async function getPep(args: {
  cpf?: string;
  nome?: string;
  pagina?: number;
}): Promise<PepEntry[]> {
  return request('/pessoas-fisicas-pep', PepSchema, {
    ...(args.cpf ? { cpf: args.cpf } : {}),
    ...(args.nome ? { nome: args.nome } : {}),
    pagina: args.pagina ?? 1,
  });
}

/**
 * /imoveis-funcionais — federal real estate assigned to public officials
 * (apartamentos funcionais for parliamentarians, judges, ministers, etc.).
 * Each row pins one occupant to one address with start/end dates. The
 * politically interesting question is always "quem mora no quê" — and the
 * occasional "still occupying after leaving office?". Loose schema because
 * the Portal returns fields with slight variance between subsystems.
 */
const ImovelFuncionalSchema = z.looseObject({
  id: z.string().optional(),
  nomeOcupante: z.string().optional(),
  cpfFormatado: z.string().optional(),
  cargoOcupante: z.string().optional(),
  endereco: z.string().optional(),
  municipio: z.looseObject({ nome: z.string().optional(), uf: z.string().optional() }).optional(),
  dataInicialOcupacao: z.string().optional(),
  dataFinalOcupacao: z.string().optional(),
  orgaoOcupante: z
    .looseObject({ codigoSiafi: z.string().optional(), descricao: z.string().optional() })
    .optional(),
});
export type ImovelFuncional = z.infer<typeof ImovelFuncionalSchema>;
const ImoveisFuncionaisSchema = z.array(ImovelFuncionalSchema);

export async function getImoveisFuncionais(args: {
  cpf?: string;
  nome?: string;
  pagina?: number;
}): Promise<ImovelFuncional[]> {
  return request('/imoveis-funcionais', ImoveisFuncionaisSchema, {
    ...(args.cpf ? { cpf: args.cpf } : {}),
    ...(args.nome ? { nome: args.nome } : {}),
    pagina: args.pagina ?? 1,
  });
}

/**
 * /cartoes — federal corporate-card transactions (Cartão de Pagamento do
 * Governo Federal — CPGF, CPCC). Each row is one purchase on a federal
 * card: portador (cardholder CPF + name), establishment, transaction
 * date, value, type. Always-on journalism interest — "what did the
 * minister buy on the federal card last quarter?" — and tied to the
 * favorecido surface via estabelecimento.cnpjFormatado.
 *
 * Same single-year bracketing as get_viagens / get_licitacoes. Optional
 * codigoOrgao narrows by ministry; optional cpfPortador (with the format
 * the Portal accepts — masked or unmasked) narrows to one cardholder.
 */
const CartaoTransacaoSchema = z.looseObject({
  id: z.string().optional(),
  dataTransacao: z.string().optional(),
  valorTransacao: z.number().optional(),
  portador: z
    .looseObject({ nome: z.string().optional(), cpfFormatado: z.string().optional() })
    .optional(),
  orgao: z
    .looseObject({ codigoSiafi: z.string().optional(), descricao: z.string().optional() })
    .optional(),
  tipoCartao: z.looseObject({ descricao: z.string().optional() }).optional(),
  tipoTransacao: z.looseObject({ descricao: z.string().optional() }).optional(),
  estabelecimento: z
    .looseObject({
      nome: z.string().optional(),
      cnpjFormatado: z.string().optional(),
      municipio: z.string().optional(),
      estado: z.string().optional(),
    })
    .optional(),
});
export type CartaoTransacao = z.infer<typeof CartaoTransacaoSchema>;
const CartoesSchema = z.array(CartaoTransacaoSchema);

export async function getCartoes(args: {
  ano: number;
  codigoOrgao?: string;
  cpfPortador?: string;
  pagina?: number;
}): Promise<CartaoTransacao[]> {
  const ano = args.ano;
  return request('/cartoes', CartoesSchema, {
    dataExtratoInicio: `${ano}-01-01`,
    dataExtratoFim: `${ano}-12-31`,
    ...(args.codigoOrgao ? { codigoOrgao: args.codigoOrgao } : {}),
    ...(args.cpfPortador ? { cpfPortador: args.cpfPortador } : {}),
    pagina: args.pagina ?? 1,
  });
}

/**
 * /licitacoes — procurement bidding records. Each row is one licitação
 * (auction / dispensa / pregão / convite / etc.) — the pre-contract step
 * that determines who wins a federal contract. Reading this alongside
 * /contratos completes the procurement chain: licitação → contrato →
 * empenho → favorecido → CEIS/CNEP. The Portal requires a date range; we
 * bracket a single `ano` to Jan 1 → Dec 31 the same way get_viagens does.
 *
 * `modalidade` filters on the Portal's modality code (1 = Convite, 2 =
 * Tomada de preços, 3 = Concorrência, 4 = Concurso, 5 = Leilão, 20 =
 * Pregão, 22 = Dispensa, etc.) — supplied as a free-form number so the
 * agent can pass through whatever the user asks for.
 */
const LicitacaoSchema = z.looseObject({
  id: z.string().optional(),
  numero: z.string().optional(),
  dataAbertura: z.string().optional(),
  dataPublicacao: z.string().optional(),
  dataResultadoCompra: z.string().optional(),
  modalidade: z
    .looseObject({ codigo: z.string().optional(), descricao: z.string().optional() })
    .optional(),
  situacaoCompra: z.looseObject({ descricao: z.string().optional() }).optional(),
  valorLicitacao: z.number().optional(),
  objeto: z.string().optional(),
  unidadeGestora: z
    .looseObject({ codigo: z.string().optional(), descricao: z.string().optional() })
    .optional(),
  orgao: z
    .looseObject({
      codigoSiafi: z.string().optional(),
      descricao: z.string().optional(),
    })
    .optional(),
});
export type Licitacao = z.infer<typeof LicitacaoSchema>;
const LicitacoesSchema = z.array(LicitacaoSchema);

export async function getLicitacoes(args: {
  ano: number;
  codigoOrgao?: string;
  modalidade?: number;
  pagina?: number;
}): Promise<Licitacao[]> {
  const ano = args.ano;
  return request('/licitacoes', LicitacoesSchema, {
    dataInicial: `${ano}-01-01`,
    dataFinal: `${ano}-12-31`,
    ...(args.codigoOrgao ? { codigoOrgao: args.codigoOrgao } : {}),
    ...(args.modalidade !== undefined ? { codigoModalidade: args.modalidade } : {}),
    pagina: args.pagina ?? 1,
  });
}

/**
 * /viagens — federal travel reimbursements (diárias + passagens). Cidadãos
 * read this to spot expensive ministerial trips. The Portal endpoint requires
 * a date range; we accept a single `ano` and bracket it to Jan 1 → Dec 31.
 * `codigoOrgao` narrows by ministry/agency; without it the endpoint pages
 * across all federal travels for the year.
 */
const ViagemSchema = z.looseObject({
  id: z.string().optional(),
  numeroProposta: z.string().optional(),
  pcdp: z.looseObject({ codigo: z.string().optional(), numero: z.string().optional() }).optional(),
  nome: z.string().optional(),
  cargo: z.string().optional(),
  orgao: z
    .looseObject({
      codigoSiafi: z.string().optional(),
      descricao: z.string().optional(),
      sigla: z.string().optional(),
    })
    .optional(),
  // Some payloads return destinos as a delimited string, others as an array
  // of {cidade, uf}; tolerate both via passthrough.
  destinos: z.union([z.string(), z.array(z.unknown())]).optional(),
  dataIdaTrecho1: z.string().optional(),
  dataRetornoUltimoTrecho: z.string().optional(),
  valor: z.number().optional(),
  valorPassagens: z.number().optional(),
  valorDiarias: z.number().optional(),
  valorOutros: z.number().optional(),
  motivo: z.string().optional(),
});
export type Viagem = z.infer<typeof ViagemSchema>;
const ViagensSchema = z.array(ViagemSchema);

export async function getViagens(args: {
  codigoOrgao?: string;
  ano: number;
  pagina?: number;
}): Promise<Viagem[]> {
  const ano = args.ano;
  return request('/viagens', ViagensSchema, {
    dataIdaDe: `${ano}-01-01`,
    dataIdaAte: `${ano}-12-31`,
    ...(args.codigoOrgao ? { codigoOrgao: args.codigoOrgao } : {}),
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
