import {
  type DespesaAnual,
  getCartoes,
  getCeis,
  getCnep,
  getContratos,
  getDespesasPorOrgao,
  getEmendas,
  getImoveis,
  getLicitacoes,
  getPep,
  getServidores,
  getViagens,
  searchOrgaos,
  searchOrgaosSiape,
} from '../lib/portal';

export type ComparisonAnchor = { anchor: string; text: string };

// NF-B-3: optional ghost-bar baseline.
export type BarRow = {
  label: string;
  value: number;
  formatted: string;
  prev?: number;
  prevFormatted?: string;
  prevLabel?: string;
};

export type AnswerBlock =
  | { kind: 'lead'; text: string }
  | { kind: 'body'; text: string }
  | {
      kind: 'callout';
      eyebrow: string;
      number: string;
      label: string;
      comparison?: ComparisonAnchor[];
    }
  | {
      kind: 'bar-chart';
      accentIdx?: number;
      rows: BarRow[];
    }
  | {
      kind: 'line-chart';
      accentIdx?: number;
      rows: BarRow[];
    }
  | {
      kind: 'map-br';
      rows: { uf: string; value: number; formatted: string }[];
    }
  | {
      kind: 'data-table';
      headers: { label: string; num?: boolean }[];
      rows: string[][];
    };

export type SourceKind = 'empenho' | 'contrato' | 'orgao' | 'servidor' | 'documento';

export type RelatedSource = {
  name: string;
  url: string;
  kind?: SourceKind;
  id?: string;
  valor?: string;
  notas?: string;
};

export type Source = {
  date: string;
  name: string;
  url: string;
  // NF-E-1: optional structured fields powering the citation drill-down drawer.
  kind?: SourceKind;
  id?: string;
  orgao?: string;
  valor?: string;
  notas?: string;
  // NF-E-3: similar contracts/empenhos surfaced inside the drawer.
  related?: RelatedSource[];
};

export type FinalAnswer = {
  blocks: AnswerBlock[];
  sources: Source[];
  follow_ups?: string[];
  // NF-A-3: 1-sentence "por que isso importa" framing (≤140 chars).
  lede?: string;
};

/**
 * Provider-neutral tool definition (JSON Schema input). claude.ts adapts
 * these to the Bedrock Converse `toolSpec` shape.
 */
export type ToolDef = {
  name: string;
  description: string;
  input_schema: { type: 'object'; properties: Record<string, unknown>; required?: string[] };
};

export const TOOLS: ToolDef[] = [
  {
    name: 'search_orgaos',
    description:
      'Find ministry/agency SIAFI codes by name. Use this first when the user mentions a ministry by name to obtain the codigo_orgao needed by despesas, contratos, licitações, viagens, cartões and imóveis. Returns ministries ("Ministério da Saúde - Unidades com vínculo direto") and vinculadas.',
    input_schema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Name in PT-BR, e.g. "Saúde", "Defesa", "Educação".',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'search_orgaos_siape',
    description:
      'Find ministry/agency SIAPE codes by name. SIAPE is a DIFFERENT numbering from SIAFI, used only by get_servidores (e.g. Ministério da Saúde is SIAFI 36000 but SIAPE 25000).',
    input_schema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Name in PT-BR, e.g. "Ministério da Saúde".' },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_despesas_por_orgao',
    description:
      'Annual federal spending totals (empenhado, liquidado, pago, in BRL) for a ministry and each of its vinculadas, for one year. Not broken down by function or by item.',
    input_schema: {
      type: 'object',
      properties: {
        codigo_orgao: { type: 'string', description: 'SIAFI code from search_orgaos.' },
        ano: { type: 'integer' },
      },
      required: ['codigo_orgao', 'ano'],
    },
  },
  {
    name: 'get_despesas_por_orgao_anos',
    description:
      'Convenience for the time-series autopilot — fetches annual spending totals (empenhado/liquidado/pago) for one ministry/agency across up to 6 years in a single call. Use this when emitting a line-chart that needs N consecutive years.',
    input_schema: {
      type: 'object',
      properties: {
        codigo_orgao: { type: 'string' },
        anos: {
          type: 'array',
          items: { type: 'integer' },
          minItems: 2,
          maxItems: 6,
          description: 'List of years (max 6).',
        },
      },
      required: ['codigo_orgao', 'anos'],
    },
  },
  {
    name: 'get_contratos',
    description:
      'List contracts of a ministry/agency in force during a year (15 per page), optionally keeping only those with initial value >= valor_inicial_min (BRL). Each row has número, objeto, fornecedor (nome + cnpjFormatado), modalidadeCompra, vigência and valores.',
    input_schema: {
      type: 'object',
      properties: {
        codigo_orgao: { type: 'string', description: 'SIAFI code from search_orgaos.' },
        ano: { type: 'integer' },
        valor_inicial_min: { type: 'number' },
        pagina: { type: 'integer' },
      },
      required: ['codigo_orgao', 'ano'],
    },
  },
  {
    name: 'get_servidores',
    description:
      'List active federal servers (servidores ativos) of an agency by SIAPE code, or look one up by CPF. 15 per page; each row has nome, situação and órgão de exercício/lotação.',
    input_schema: {
      type: 'object',
      properties: {
        codigo_orgao_siape: {
          type: 'string',
          description: 'SIAPE code from search_orgaos_siape (NOT the SIAFI code).',
        },
        cpf: { type: 'string', description: 'CPF of a specific server.' },
        pagina: { type: 'integer' },
      },
    },
  },
  {
    name: 'get_pep',
    description:
      'Look up Pessoas Expostas Politicamente (PEP) — the Portal roster of people currently in (or recently held, 5-year carência) politically-sensitive public office. Provide cpf (preferred — exact match) or nome (partial). Use to answer "essa pessoa é PEP?" or to enrich findings about a favorecido / portador / ocupante. A hit does NOT imply wrongdoing — it means enhanced due diligence is owed; report the function + organ but stay factual.',
    input_schema: {
      type: 'object',
      properties: {
        cpf: {
          type: 'string',
          description:
            'CPF a verificar. Preferido quando o usuário já forneceu (ou outra tool retornou) o CPF.',
        },
        nome: {
          type: 'string',
          description: 'Busca parcial pelo nome. Use somente se o CPF não estiver disponível.',
        },
        pagina: { type: 'integer' },
      },
    },
  },
  {
    name: 'get_imoveis_funcionais',
    description:
      'List federal functional properties (imóveis funcionais) managed by a ministry/agency: endereço, CEP, situação (e.g. ocupado/vago) and região. The API does NOT identify occupants, so it cannot answer "who lives where".',
    input_schema: {
      type: 'object',
      properties: {
        codigo_orgao: {
          type: 'string',
          description: 'Optional. SIAFI code of the responsible órgão (from search_orgaos).',
        },
        pagina: { type: 'integer' },
      },
    },
  },
  {
    name: 'get_cartoes',
    description:
      'List federal corporate-card (CPGF) transactions by statement month: portador (nome), estabelecimento (nome + CNPJ), tipo de cartão, data and valor. 15 per page.',
    input_schema: {
      type: 'object',
      properties: {
        ano: { type: 'integer' },
        mes: {
          type: 'integer',
          description: 'Optional statement month 1-12. Omit for the whole year.',
        },
        codigo_orgao: {
          type: 'string',
          description: 'Optional. SIAFI code to restrict to one órgão.',
        },
        cpf_portador: { type: 'string', description: 'Optional. Cardholder CPF.' },
        pagina: { type: 'integer' },
      },
      required: ['ano'],
    },
  },
  {
    name: 'get_licitacoes',
    description:
      'List procurement biddings (licitações) of a ministry/agency opened in ONE month (the API rejects longer periods). Each row has licitacao.objeto, modalidadeLicitacao (e.g. "Pregão", "Dispensa de Licitação", "Inexigibilidade", "Concorrência"), situacaoCompra, datas and valor. 15 per page.',
    input_schema: {
      type: 'object',
      properties: {
        codigo_orgao: { type: 'string', description: 'SIAFI code from search_orgaos. Required.' },
        ano: { type: 'integer' },
        mes: { type: 'integer', description: 'Month 1-12 of the opening date. Required.' },
        modalidade: {
          type: 'string',
          description:
            'Optional. Keep only rows whose modalidade contains this text, e.g. "Dispensa", "Inexigibilidade", "Pregão".',
        },
        pagina: { type: 'integer' },
      },
      required: ['codigo_orgao', 'ano', 'mes'],
    },
  },
  {
    name: 'get_viagens',
    description:
      'List federal trips of a ministry/agency departing and returning within ONE month (API limit): beneficiário, cargo, motivo, datas, valorTotalDiarias, valorTotalPassagem and valorTotalViagem. 15 per page.',
    input_schema: {
      type: 'object',
      properties: {
        codigo_orgao: { type: 'string', description: 'SIAFI code from search_orgaos. Required.' },
        ano: { type: 'integer' },
        mes: { type: 'integer', description: 'Month 1-12. Required.' },
        pagina: { type: 'integer' },
      },
      required: ['codigo_orgao', 'ano', 'mes'],
    },
  },
  {
    name: 'get_ceis',
    description:
      'Look up the CEIS (Cadastro de Empresas Inidôneas e Suspensas, "lista suja") — companies and people barred from contracting with the federal government. Use this to cross-reference a supplier from contratos / empenhos against the federal blacklist. Provide either cpf_cnpj (preferred — exact match) or nome (partial match). An empty array means the entity is NOT currently on the list.',
    input_schema: {
      type: 'object',
      properties: {
        cpf_cnpj: {
          type: 'string',
          description:
            'CPF ou CNPJ do fornecedor a verificar. Aceita com ou sem formatação. Use este filtro sempre que tiver o documento (vem de contrato.fornecedor.cnpjFormatado ou cartão.estabelecimento.cnpjFormatado).',
        },
        nome: {
          type: 'string',
          description:
            'Busca parcial pelo nome / razão social. Use somente quando o CNPJ não estiver disponível.',
        },
        pagina: { type: 'integer' },
      },
    },
  },
  {
    name: 'get_cnep',
    description:
      'Look up the CNEP (Cadastro Nacional de Empresas Punidas) — sanctions under the Lei Anticorrupção (Lei 12.846). Each row carries valorMulta (the monetary fine), tipoSancao, orgaoSancionador, and dates. Use ALONGSIDE get_ceis for a full "está sancionada?" check — CEIS catches barred-from-contracting cases, CNEP catches corruption-act fines. Provide cpf_cnpj (preferred) or nome.',
    input_schema: {
      type: 'object',
      properties: {
        cpf_cnpj: {
          type: 'string',
          description:
            'CPF ou CNPJ a verificar. Vem normalmente de contrato.fornecedor.cnpjFormatado.',
        },
        nome: {
          type: 'string',
          description: 'Busca parcial pelo nome / razão social.',
        },
        pagina: { type: 'integer' },
      },
    },
  },
  {
    name: 'get_emendas',
    description:
      'List parliamentary amendments (emendas parlamentares) for a year, 15 per page. Each row has autor, tipoAutor (e.g. "Deputado Federal", "Senador", "Bancada", "Comissão"), ufAutor, tipoEmenda, localidadeDoGasto, funcao (area name, e.g. "Saúde") and valorEmpenhado / valorLiquidado / valorPago. The API does not say which ministry executed an amendment; use funcao as the area.',
    input_schema: {
      type: 'object',
      properties: {
        ano: { type: 'integer' },
        nome_autor: {
          type: 'string',
          description:
            'Opcional. Busca parcial pelo nome do parlamentar. Não invente nomes — omita se o usuário não informou.',
        },
        tipo_autor: {
          type: 'string',
          description:
            'Opcional. Mantém só autores cujo tipo contém este texto: "Deputado", "Senador", "Bancada", "Comiss", "Relator".',
        },
        codigo_funcao: {
          type: 'string',
          description: 'Opcional. Código da função orçamentária, ex.: "10" Saúde, "12" Educação.',
        },
        pagina: { type: 'integer' },
      },
      required: ['ano'],
    },
  },
  {
    name: 'finalize_answer',
    description:
      'Emit the final structured answer. Call this exactly once after you have the data you need. The blocks become the rendered answer; sources become the right-rail citations. Use PT-BR throughout.',
    input_schema: {
      type: 'object',
      properties: {
        blocks: {
          type: 'array',
          description:
            'Ordered list of rendered blocks. Use lead first (a 1-2 sentence plain-language summary), then a callout for the headline number, then body paragraphs / charts / tables as needed.',
          // One flat item schema (no anyOf): some models only support a
          // JSON Schema subset. Zod in claude.ts enforces the exact fields
          // per kind; each description says which kinds use the field.
          items: {
            type: 'object',
            properties: {
              kind: {
                type: 'string',
                enum: [
                  'lead',
                  'body',
                  'callout',
                  'bar-chart',
                  'line-chart',
                  'map-br',
                  'data-table',
                ],
                description:
                  'Block type. lead/body: text. callout: eyebrow+number+label (+comparison). bar-chart/line-chart: rows of {label,value,formatted}. map-br: rows of {uf,value,formatted}. data-table: headers+rows of string cells.',
              },
              text: { type: 'string', description: 'lead, body: the paragraph text.' },
              eyebrow: {
                type: 'string',
                description: 'callout: short context label, e.g. "Saúde · 2024".',
              },
              number: {
                type: 'string',
                description: 'callout: the headline figure, formatted, e.g. "R$ 487 mi".',
              },
              label: { type: 'string', description: 'callout: what the number measures.' },
              comparison: {
                type: 'array',
                description: 'callout (optional): up to 4 comparison anchors.',
                items: {
                  type: 'object',
                  properties: { anchor: { type: 'string' }, text: { type: 'string' } },
                  required: ['anchor', 'text'],
                },
              },
              accentIdx: {
                type: 'integer',
                description: 'bar-chart, line-chart (optional): index of the highlighted row.',
              },
              headers: {
                type: 'array',
                description: 'data-table: column headers; num=true for numeric columns.',
                items: {
                  type: 'object',
                  properties: { label: { type: 'string' }, num: { type: 'boolean' } },
                  required: ['label'],
                },
              },
              rows: {
                type: 'array',
                description:
                  'bar-chart/line-chart: [{label, value (number), formatted}]. map-br: [{uf (2-letter UF, uppercase), value, formatted}]. data-table: array of rows, each an array of strings (one per header).',
                items: {},
              },
            },
            required: ['kind'],
          },
        },
        sources: {
          type: 'array',
          description:
            'Citations referenced in the answer; minimum 1. Populate optional structured fields (kind/id/orgao/valor/notas) whenever the data comes from a known tool — they power the citation drill-down drawer.',
          items: {
            type: 'object',
            properties: {
              date: { type: 'string', description: 'DD/MM/YYYY' },
              name: { type: 'string' },
              url: { type: 'string' },
              kind: {
                type: 'string',
                enum: ['empenho', 'contrato', 'orgao', 'servidor', 'documento'],
                description: 'Tipo do documento; usado para o ícone e o rótulo no drawer.',
              },
              id: {
                type: 'string',
                description:
                  'Identificador estável (nº empenho, nº contrato, código SIAFI do órgão, etc).',
              },
              orgao: {
                type: 'string',
                description: 'Órgão / unidade gestora responsável, quando aplicável.',
              },
              valor: {
                type: 'string',
                description:
                  'Valor formatado em PT-BR (R$ 4.218.770,00) — só para itens monetários.',
              },
              notas: {
                type: 'string',
                description: 'Contexto adicional curto (até 280 chars). Não opinar.',
              },
              related: {
                type: 'array',
                description:
                  'NF-E-3: até 3 itens semelhantes (mesmo CNPJ ou objeto similar) vindos das tool results desta resposta. Não inventar.',
                items: {
                  type: 'object',
                  properties: {
                    name: { type: 'string' },
                    url: { type: 'string' },
                    kind: {
                      type: 'string',
                      enum: ['empenho', 'contrato', 'orgao', 'servidor', 'documento'],
                    },
                    id: { type: 'string' },
                    valor: { type: 'string' },
                    notas: {
                      type: 'string',
                      description:
                        'Por que é relacionado (até 80 chars): "mesmo fornecedor", "mesmo objeto", etc.',
                    },
                  },
                  required: ['name', 'url'],
                },
              },
            },
            required: ['date', 'name', 'url'],
          },
        },
        lede: {
          type: 'string',
          description:
            'NF-A-3: 1 frase factual em PT-BR (≤140 chars) enquadrando por que o número importa para um cidadão comum. Sem opinião, sem adjetivos. Omita quando não houver enquadramento neutro.',
        },
        follow_ups: {
          type: 'array',
          description: 'NF-C-1: até 3 perguntas-sugestão de continuação, cada uma ≤80 chars.',
          items: { type: 'string' },
        },
      },
      required: ['blocks', 'sources'],
    },
  },
];

const page = (input: Record<string, unknown>) => (input.pagina ? Number(input.pagina) : 1);
const opt = (v: unknown) => (v === undefined || v === null || v === '' ? undefined : String(v));

export async function dispatchTool(name: string, input: Record<string, unknown>): Promise<unknown> {
  switch (name) {
    case 'search_orgaos':
      return await searchOrgaos(String(input.query));
    case 'search_orgaos_siape':
      return await searchOrgaosSiape(String(input.query));
    case 'get_despesas_por_orgao':
      return await getDespesasPorOrgao({
        codigoOrgao: String(input.codigo_orgao),
        ano: Number(input.ano),
      });
    case 'get_despesas_por_orgao_anos': {
      const codigoOrgao = String(input.codigo_orgao);
      const anos = (Array.isArray(input.anos) ? input.anos : [])
        .map((a) => Number(a))
        .filter((a) => Number.isFinite(a))
        .slice(0, 6);
      // At most 3 Portal calls in flight: the key is shared by every
      // concurrent /ask, and the Portal rate-limits per key.
      const results: { ano: number; despesas: DespesaAnual[] }[] = [];
      for (let i = 0; i < anos.length; i += 3) {
        const batch = await Promise.all(
          anos.slice(i, i + 3).map(async (ano) => ({
            ano,
            despesas: await getDespesasPorOrgao({ codigoOrgao, ano }),
          })),
        );
        results.push(...batch);
      }
      return results;
    }
    case 'get_contratos': {
      const min = input.valor_inicial_min;
      return await getContratos({
        codigoOrgao: String(input.codigo_orgao),
        ano: Number(input.ano),
        ...(min !== undefined && min !== null ? { valorInicialMin: Number(min) } : {}),
        pagina: page(input),
      });
    }
    case 'get_servidores': {
      const siape = opt(input.codigo_orgao_siape);
      const cpf = opt(input.cpf);
      if (!siape && !cpf) throw new Error('get_servidores precisa de codigo_orgao_siape ou cpf');
      return await getServidores({
        ...(siape ? { codigoOrgaoSiape: siape } : {}),
        ...(cpf ? { cpf } : {}),
        pagina: page(input),
      });
    }
    case 'get_viagens':
      return await getViagens({
        codigoOrgao: String(input.codigo_orgao),
        ano: Number(input.ano),
        mes: Number(input.mes),
        pagina: page(input),
      });
    case 'get_licitacoes': {
      const modalidade = opt(input.modalidade);
      return await getLicitacoes({
        codigoOrgao: String(input.codigo_orgao),
        ano: Number(input.ano),
        mes: Number(input.mes),
        ...(modalidade ? { modalidade } : {}),
        pagina: page(input),
      });
    }
    case 'get_cartoes': {
      const orgao = opt(input.codigo_orgao);
      const cpf = opt(input.cpf_portador);
      return await getCartoes({
        ano: Number(input.ano),
        ...(input.mes ? { mes: Number(input.mes) } : {}),
        ...(orgao ? { codigoOrgao: orgao } : {}),
        ...(cpf ? { cpfPortador: cpf } : {}),
        pagina: page(input),
      });
    }
    case 'get_pep': {
      const cpf = opt(input.cpf);
      const nome = opt(input.nome);
      return await getPep({
        ...(cpf ? { cpf } : {}),
        ...(nome ? { nome } : {}),
        pagina: page(input),
      });
    }
    case 'get_imoveis_funcionais': {
      const orgao = opt(input.codigo_orgao);
      return await getImoveis({ ...(orgao ? { codigoOrgao: orgao } : {}), pagina: page(input) });
    }
    case 'get_emendas': {
      const nomeAutor = opt(input.nome_autor);
      const tipoAutor = opt(input.tipo_autor);
      const codigoFuncao = opt(input.codigo_funcao);
      return await getEmendas({
        ano: Number(input.ano),
        ...(nomeAutor ? { nomeAutor } : {}),
        ...(tipoAutor ? { tipoAutor } : {}),
        ...(codigoFuncao ? { codigoFuncao } : {}),
        pagina: page(input),
      });
    }
    case 'get_ceis':
    case 'get_cnep': {
      const cpfCnpj = opt(input.cpf_cnpj);
      const nome = opt(input.nome);
      const q = { ...(cpfCnpj ? { cpfCnpj } : {}), ...(nome ? { nome } : {}), pagina: page(input) };
      return name === 'get_ceis' ? await getCeis(q) : await getCnep(q);
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}
