import {
  type DespesaPorFuncao,
  getCartoes,
  getCeis,
  getCnep,
  getContratos,
  getDespesasPorOrgao,
  getEmendas,
  getEmpenhos,
  getImoveisFuncionais,
  getLicitacoes,
  getPep,
  getServidores,
  getViagens,
  searchOrgaos,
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
      'Find ministry/agency codes in SIAFI by description. Use this first when the user mentions a ministry by name to obtain the codigoOrgao needed by other tools.',
    input_schema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Partial name in PT-BR, e.g. "saúde" or "defesa".' },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_despesas_por_orgao',
    description: 'Federal spending breakdown by function for a given ministry/agency and year.',
    input_schema: {
      type: 'object',
      properties: {
        codigo_orgao: { type: 'string' },
        ano: { type: 'integer' },
      },
      required: ['codigo_orgao', 'ano'],
    },
  },
  {
    name: 'get_despesas_por_orgao_anos',
    description:
      'Convenience for the time-series autopilot — fetches federal spending by function for one ministry/agency across up to 6 years in a single call. Use this when emitting a line-chart that needs N consecutive years.',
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
    name: 'get_empenhos',
    description: 'List expense commitments (empenhos) for a ministry in a year.',
    input_schema: {
      type: 'object',
      properties: {
        codigo_orgao: { type: 'string' },
        ano: { type: 'integer' },
        pagina: { type: 'integer', default: 1 },
      },
      required: ['codigo_orgao', 'ano'],
    },
  },
  {
    name: 'get_contratos',
    description:
      'List contracts for a ministry in a year, optionally filtered by minimum initial value (BRL).',
    input_schema: {
      type: 'object',
      properties: {
        codigo_orgao: { type: 'string' },
        ano: { type: 'integer' },
        valor_inicial_min: { type: 'number' },
        pagina: { type: 'integer', default: 1 },
      },
      required: ['codigo_orgao', 'ano'],
    },
  },
  {
    name: 'get_servidores',
    description: 'List active federal servers (servidores ativos) in a ministry/agency.',
    input_schema: {
      type: 'object',
      properties: {
        codigo_orgao: { type: 'string' },
        pagina: { type: 'integer', default: 1 },
      },
      required: ['codigo_orgao'],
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
        pagina: { type: 'integer', default: 1 },
      },
    },
  },
  {
    name: 'get_imoveis_funcionais',
    description:
      'List federal apartamentos funcionais — public-housing assignments to specific occupants (parlamentares, magistrados, ministros). Each row pins one occupant + endereço + datas de ocupação. Use for "quem mora em apartamento funcional?", "X ainda ocupa após sair do cargo?". Provide cpf (preferred) or nome.',
    input_schema: {
      type: 'object',
      properties: {
        cpf: { type: 'string', description: 'CPF do ocupante a verificar.' },
        nome: { type: 'string', description: 'Busca parcial pelo nome do ocupante.' },
        pagina: { type: 'integer', default: 1 },
      },
    },
  },
  {
    name: 'get_cartoes',
    description:
      'List transactions on federal corporate cards (Cartão de Pagamento do Governo Federal — CPGF, CPCC) for a year. Each row carries the portador (cardholder name + CPF), the establishment (with CNPJ + municipality), tipo de cartão, tipo de transação (saque ou compra), data e valor. Use for "gastos com cartão corporativo", "saques do CPGF", "o que o ministro X comprou no cartão", or to follow a specific establishment via its CNPJ.',
    input_schema: {
      type: 'object',
      properties: {
        ano: { type: 'integer' },
        codigo_orgao: {
          type: 'string',
          description:
            'Opcional. Código SIAFI para restringir a busca a um órgão. Sem ele, retorna gastos com cartão de todo o Executivo federal.',
        },
        cpf_portador: {
          type: 'string',
          description:
            'Opcional. CPF do portador (pode vir formatado ou não). Use quando o usuário pergunta sobre um cardholder específico que já apareceu numa busca anterior.',
        },
        pagina: { type: 'integer', default: 1 },
      },
      required: ['ano'],
    },
  },
  {
    name: 'get_licitacoes',
    description:
      'List federal procurement biddings (licitações) for a year, optionally narrowed by ministry/agency and/or modality code. Each row carries dataAbertura, modalidade (Pregão / Concorrência / Dispensa / etc.), situacaoCompra, valorLicitacao, objeto, and unidade gestora. Use this to answer "como foi licitado?" or "houve dispensa de licitação?" questions, and to chain forward into get_contratos when the user asks about the eventual winner.',
    input_schema: {
      type: 'object',
      properties: {
        ano: { type: 'integer' },
        codigo_orgao: {
          type: 'string',
          description:
            'Opcional. Código SIAFI do órgão para restringir a busca. Sem ele, retorna licitações de todo o Executivo federal.',
        },
        modalidade: {
          type: 'integer',
          description:
            'Opcional. Código da modalidade. 1=Convite, 2=Tomada de preços, 3=Concorrência, 5=Leilão, 20=Pregão, 22=Dispensa, 33=Inexigibilidade. Use 22 quando o usuário perguntar por dispensa de licitação.',
        },
        pagina: { type: 'integer', default: 1 },
      },
      required: ['ano'],
    },
  },
  {
    name: 'get_viagens',
    description:
      'List federal travel reimbursements (viagens com diárias e passagens) for a year, optionally narrowed by ministry/agency. Each item carries the favorecido, destino, motivo, datas, valor de diárias, valor de passagens, and total valor. Use this for questions about ministerial travel, cost of trips, top destinations, or top spenders on travel.',
    input_schema: {
      type: 'object',
      properties: {
        codigo_orgao: {
          type: 'string',
          description:
            'Opcional. Código SIAFI do órgão para restringir a busca. Sem ele, retorna todas as viagens federais do ano.',
        },
        ano: { type: 'integer' },
        pagina: { type: 'integer', default: 1 },
      },
      required: ['ano'],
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
            'CPF ou CNPJ do fornecedor a verificar. Aceita com ou sem formatação. Use este filtro sempre que tiver o documento (vem de contrato.fornecedor.cnpjCpf ou empenho.favorecido.cnpjCpf).',
        },
        nome: {
          type: 'string',
          description:
            'Busca parcial pelo nome / razão social. Use somente quando o CNPJ não estiver disponível.',
        },
        pagina: { type: 'integer', default: 1 },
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
            'CPF ou CNPJ a verificar. Vem normalmente de contrato.fornecedor.cnpjCpf ou empenho.favorecido.cnpjCpf.',
        },
        nome: {
          type: 'string',
          description: 'Busca parcial pelo nome / razão social.',
        },
        pagina: { type: 'integer', default: 1 },
      },
    },
  },
  {
    name: 'get_emendas',
    description:
      'List parliamentary amendments (emendas parlamentares) for a year, optionally narrowed by author name or author type. Each row carries the autor (deputado/senador/comissão/bancada), localidade, função orçamentária, and how much was empenhado / liquidado / pago. Use this for questions about parliamentary earmarks, what a specific politician has authored, top authors, or where amendment money was directed.',
    input_schema: {
      type: 'object',
      properties: {
        ano: { type: 'integer' },
        nome_autor: {
          type: 'string',
          description:
            'Opcional. Busca parcial pelo nome do parlamentar (ex.: "Marcelo" combina vários). Não invente nomes — peça ao usuário se ele não informou.',
        },
        tipo_autor: {
          type: 'string',
          enum: ['DEPUTADO', 'SENADOR', 'COMISSAO', 'BANCADA', 'RELATOR'],
          description:
            'Opcional. Restringe ao tipo do autor da emenda. Use "BANCADA" para emendas de bancada estadual e "COMISSAO" para emendas de comissão.',
        },
        pagina: { type: 'integer', default: 1 },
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

export async function dispatchTool(name: string, input: Record<string, unknown>): Promise<unknown> {
  switch (name) {
    case 'search_orgaos':
      return await searchOrgaos(String(input.query));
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
      const results: { ano: number; despesas: DespesaPorFuncao[] }[] = [];
      for (let i = 0; i < anos.length; i += 3) {
        const batch = await Promise.all(
          anos.slice(i, i + 3).map(async (ano) => ({
            ano,
            despesas: (await getDespesasPorOrgao({ codigoOrgao, ano })) as DespesaPorFuncao[],
          })),
        );
        results.push(...batch);
      }
      return results;
    }
    case 'get_empenhos':
      return await getEmpenhos({
        codigoOrgao: String(input.codigo_orgao),
        ano: Number(input.ano),
        pagina: input.pagina ? Number(input.pagina) : 1,
      });
    case 'get_contratos':
      return await getContratos({
        codigoOrgao: String(input.codigo_orgao),
        ano: Number(input.ano),
        ...(input.valor_inicial_min !== undefined
          ? { valorInicialMin: Number(input.valor_inicial_min) }
          : {}),
        pagina: input.pagina ? Number(input.pagina) : 1,
      });
    case 'get_servidores':
      return await getServidores({
        codigoOrgao: String(input.codigo_orgao),
        pagina: input.pagina ? Number(input.pagina) : 1,
      });
    case 'get_viagens':
      return await getViagens({
        ano: Number(input.ano),
        ...(input.codigo_orgao ? { codigoOrgao: String(input.codigo_orgao) } : {}),
        pagina: input.pagina ? Number(input.pagina) : 1,
      });
    case 'get_licitacoes':
      return await getLicitacoes({
        ano: Number(input.ano),
        ...(input.codigo_orgao ? { codigoOrgao: String(input.codigo_orgao) } : {}),
        ...(input.modalidade !== undefined ? { modalidade: Number(input.modalidade) } : {}),
        pagina: input.pagina ? Number(input.pagina) : 1,
      });
    case 'get_cartoes':
      return await getCartoes({
        ano: Number(input.ano),
        ...(input.codigo_orgao ? { codigoOrgao: String(input.codigo_orgao) } : {}),
        ...(input.cpf_portador ? { cpfPortador: String(input.cpf_portador) } : {}),
        pagina: input.pagina ? Number(input.pagina) : 1,
      });
    case 'get_pep':
      return await getPep({
        ...(input.cpf ? { cpf: String(input.cpf) } : {}),
        ...(input.nome ? { nome: String(input.nome) } : {}),
        pagina: input.pagina ? Number(input.pagina) : 1,
      });
    case 'get_imoveis_funcionais':
      return await getImoveisFuncionais({
        ...(input.cpf ? { cpf: String(input.cpf) } : {}),
        ...(input.nome ? { nome: String(input.nome) } : {}),
        pagina: input.pagina ? Number(input.pagina) : 1,
      });
    case 'get_emendas':
      return await getEmendas({
        ano: Number(input.ano),
        ...(input.nome_autor ? { nomeAutor: String(input.nome_autor) } : {}),
        ...(input.tipo_autor ? { tipoAutor: String(input.tipo_autor) } : {}),
        pagina: input.pagina ? Number(input.pagina) : 1,
      });
    case 'get_ceis':
      return await getCeis({
        ...(input.cpf_cnpj ? { cpfCnpj: String(input.cpf_cnpj) } : {}),
        ...(input.nome ? { nome: String(input.nome) } : {}),
        pagina: input.pagina ? Number(input.pagina) : 1,
      });
    case 'get_cnep':
      return await getCnep({
        ...(input.cpf_cnpj ? { cpfCnpj: String(input.cpf_cnpj) } : {}),
        ...(input.nome ? { nome: String(input.nome) } : {}),
        pagina: input.pagina ? Number(input.pagina) : 1,
      });
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}
