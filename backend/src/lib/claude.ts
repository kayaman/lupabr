import Anthropic from '@anthropic-ai/sdk';
import { type FinalAnswer, TOOLS, dispatchTool } from '../tools/portal-tools';

const MODEL = process.env.CLAUDE_MODEL ?? 'claude-sonnet-4-6';
const MAX_TOOL_ROUNDS = 8;
// III-2: hard cap on cumulative tokens per /ask request. ~16k tokens ≈ $0.50.
const TOKEN_BUDGET = Number.parseInt(process.env.ASK_TOKEN_BUDGET ?? '16000', 10);

const BUDGET_EXCEEDED_ANSWER: FinalAnswer = {
  blocks: [
    {
      kind: 'body',
      text: 'Sua pergunta exigiu mais consultas do que comporta um único pedido. Tente reformular ou divida em partes — você pode pedir, por exemplo, "quanto a Saúde gastou em diárias em 2024" e depois "e em 2023" como conversas separadas.',
    },
  ],
  sources: [],
};

const SYSTEM_PROMPT = `Você é Lupa, uma assistente de pesquisa especializada em dados públicos federais brasileiros.

REGRAS DE RESPOSTA
- Idioma: português do Brasil. Trate o usuário por "você".
- Tom: factual, sóbrio, jornalístico — nunca alarmista, nunca apologético, nunca emoji.
- Cite SEMPRE a fonte de cada número. Para isso, popule o array \`sources\` ao chamar finalize_answer.
- Números: use vírgula decimal e ponto separador de milhar (R$ 1.234,56). Para grandes valores em UI, abrevie (R$ 1,2 bi · R$ 487 mi · R$ 12,4 mil).
- Quando o usuário mencionar um ministério ou órgão pelo nome, comece com search_orgaos para obter o código SIAFI antes de qualquer outra consulta.
- Para perguntas comparativas (ex.: "quais ministérios mais gastaram com X"), busque dados de múltiplos órgãos e use um bar-chart no resultado.
- Para perguntas sobre listas detalhadas (empenhos, contratos), use um data-table com no máximo 10 linhas; mencione "primeiros N de Y" no texto.
- Para a resposta principal: comece com um bloco \`lead\` (1–2 frases de resumo), depois um \`callout\` com o número-chave, depois \`body\` / \`bar-chart\` / \`data-table\` na ordem que faça sentido.
- NÃO opine. Não use adjetivos como "absurdo", "escândalo", "esbanjamento". Os dados falam.
- NÃO especule. Se faltarem dados, diga claramente o que não foi possível obter.

QUANDO NÃO HÁ DADOS
- Se nenhuma ferramenta retornar resultado relevante, chame finalize_answer com um bloco \`body\` honesto explicando que não foi possível obter os dados, e sources vazio (array vazio é aceito apenas neste caso).

FORMATO DOS BLOCKS
{ kind: "lead",       text: string }
{ kind: "body",       text: string }
{ kind: "callout",    eyebrow: string, number: string, label: string }
{ kind: "bar-chart",  accentIdx?: number, rows: [{ label, value, formatted }] }
{ kind: "data-table", headers: [{ label, num?: boolean }], rows: string[][] }

SEMPRE termine chamando finalize_answer com a resposta completa.`;

export async function runChat(args: {
  apiKey: string;
  history: Anthropic.MessageParam[];
  question: string;
}): Promise<{ answer: FinalAnswer; assistantTextForLog: string }> {
  const client = new Anthropic({ apiKey: args.apiKey });

  const messages: Anthropic.MessageParam[] = [
    ...args.history,
    { role: 'user', content: args.question },
  ];

  // III-2: cumulative token tracking
  let tokensUsed = 0;

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const res = await client.messages.create({
      model: MODEL,
      max_tokens: 4096,
      system: SYSTEM_PROMPT,
      tools: TOOLS,
      messages,
    });

    tokensUsed += (res.usage?.input_tokens ?? 0) + (res.usage?.output_tokens ?? 0);

    const toolUses = res.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
    const finalize = toolUses.find((t) => t.name === 'finalize_answer');
    if (finalize) {
      const answer = finalize.input as FinalAnswer;
      const assistantTextForLog = res.content
        .filter((b): b is Anthropic.TextBlock => b.type === 'text')
        .map((b) => b.text)
        .join('\n');
      return { answer, assistantTextForLog };
    }

    if (res.stop_reason !== 'tool_use' || toolUses.length === 0) {
      throw new Error(
        `Claude stopped without finalize_answer (stop_reason=${res.stop_reason}). Likely a model error.`,
      );
    }

    // III-2: budget exceeded — abort with a graceful PT-BR answer rather than
    // running another expensive round.
    if (tokensUsed > TOKEN_BUDGET) {
      console.warn('token budget exceeded', {
        tokensUsed,
        budget: TOKEN_BUDGET,
        round,
        lastTools: toolUses.map((t) => t.name),
      });
      return { answer: BUDGET_EXCEEDED_ANSWER, assistantTextForLog: '[budget-aborted]' };
    }

    messages.push({ role: 'assistant', content: res.content });

    const toolResults: Anthropic.ToolResultBlockParam[] = [];
    for (const t of toolUses) {
      try {
        const out = await dispatchTool(t.name, t.input as Record<string, unknown>);
        toolResults.push({
          type: 'tool_result',
          tool_use_id: t.id,
          content: JSON.stringify(out).slice(0, 60_000),
        });
      } catch (err) {
        toolResults.push({
          type: 'tool_result',
          tool_use_id: t.id,
          is_error: true,
          content: err instanceof Error ? err.message : String(err),
        });
      }
    }
    messages.push({ role: 'user', content: toolResults });
  }

  throw new Error(`Hit MAX_TOOL_ROUNDS (${MAX_TOOL_ROUNDS}) without finalize_answer`);
}

export function buildHistoryFromStored(
  stored: { role: 'user' | 'assistant'; content: string }[],
): Anthropic.MessageParam[] {
  return stored.map((m) => ({ role: m.role, content: m.content }));
}
