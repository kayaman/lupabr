/**
 * NF-C-2 phase 2: golden tests for the implicit-context follow-up
 * behavior pinned via the system prompt.
 *
 * The Bedrock Runtime client is fully mocked. Each scenario hands runChat a
 * canned Converse response that simulates the model's intended
 * behavior given C-2's "MEMÓRIA DE CONTEXTO" rules. Tests assert:
 *   1. The system prompt fed to Anthropic actually contains the C-2
 *      directives (regression net for accidental prompt deletions).
 *   2. The full multi-turn history (prior user + assistant + new user)
 *      is forwarded to messages.create — implicit context relies on
 *      this. If we ever stop forwarding it, these tests fail.
 *   3. The LATEST user turn is the fenced follow-up. The fencing has
 *      to happen on the new question, not the prior turn.
 *   4. runChat parses a finalize_answer that matches FinalAnswerSchema
 *      and returns it intact (lede + follow_ups + sources preserved).
 *
 * These are golden in the sense that the canned responses pin the
 * expected wire shape; if the model produces something different in
 * production, that's a runtime concern handled by the FinalAnswerSchema
 * Zod validator, not these tests.
 */

import type { Message } from '@aws-sdk/client-bedrock-runtime';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// We mock the whole SDK module so importing claude.ts doesn't try to talk
// to Bedrock. `mockCreate` receives each ConverseCommand's input and returns
// whichever canned response the scenario needs.
const { mockCreate } = vi.hoisted(() => ({ mockCreate: vi.fn() }));

vi.mock('@aws-sdk/client-bedrock-runtime', () => {
  return {
    BedrockRuntimeClient: class FakeBedrock {
      send = (cmd: { input: unknown }) => mockCreate(cmd.input);
    },
    ConverseCommand: class {
      constructor(public input: unknown) {}
    },
  };
});

// Same for the Portal client — runChat's tool dispatch must not hit
// the real Portal in unit tests. We won't actually exercise the tool
// loop in these scenarios (the canned response goes straight to
// finalize_answer), so this mock is only here for safety if a future
// edit accidentally drives a tool round.
vi.mock('../portal', () => ({
  searchOrgaos: vi.fn(),
  getDespesasPorOrgao: vi.fn(),
  getEmpenhos: vi.fn(),
  getContratos: vi.fn(),
  getServidores: vi.fn(),
  PortalShapeError: class PortalShapeError extends Error {},
}));

import { SYSTEM_PROMPT, buildHistoryFromStored, runChat, toConverseTools } from '../claude';

beforeEach(() => {
  mockCreate.mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
});

/**
 * Build a canned tool_use response that finalizes with the given
 * FinalAnswer-shaped payload. Mirrors the shape the SDK returns.
 */
function cannedFinalize(payload: Record<string, unknown>) {
  return {
    output: {
      message: {
        role: 'assistant',
        content: [
          { toolUse: { toolUseId: 'tooluse_finalize', name: 'finalize_answer', input: payload } },
        ],
      },
    },
    stopReason: 'tool_use',
    usage: { inputTokens: 100, outputTokens: 50, totalTokens: 150 },
  };
}

const SAMPLE_FINAL = {
  blocks: [
    { kind: 'lead', text: 'O Ministério da Saúde gastou R$ 487 mi em diárias em 2023.' },
    {
      kind: 'callout',
      eyebrow: 'Saúde · diárias 2023',
      number: 'R$ 487 mi',
      label: 'em 21 mil empenhos',
      comparison: [{ anchor: 'por habitante', text: '≈ R$ 2,40 por habitante BR' }],
    },
  ],
  sources: [{ date: '12/03/2024', name: 'Empenho 2023NE0001', url: 'portaltransparencia.gov.br' }],
  follow_ups: ['e em 2022?'],
  lede: 'Cada brasileiro pagou cerca de R$ 2,40 em diárias da Saúde em 2023.',
};

describe('NF-C-2 golden: system prompt directives', () => {
  it('embeds the implicit-context section so the prompt addendum cannot regress silently', () => {
    expect(SYSTEM_PROMPT).toMatch(/MEMÓRIA DE CONTEXTO ENTRE TURNS/i);
    expect(SYSTEM_PROMPT).toContain('e em 2023?');
    expect(SYSTEM_PROMPT).toContain('e a Educação?');
    expect(SYSTEM_PROMPT).toMatch(/herde implicitamente/i);
    // The prompt must explicitly tell the model NOT to ask for clarification
    // when prior context is available — that's the whole point.
    expect(SYSTEM_PROMPT).toMatch(/N[ÃA]O\s+pe[çc]a esclarecimento/i);
  });

  it('still embeds the older NF-A-1 / B-1 / C-1 directives the implicit-context behavior depends on', () => {
    expect(SYSTEM_PROMPT).toMatch(/ÂNCORAS DE COMPARAÇÃO/i);
    expect(SYSTEM_PROMPT).toMatch(/SÉRIE TEMPORAL/i);
    expect(SYSTEM_PROMPT).toMatch(/PERGUNTAS DE SEGUIMENTO/i);
    expect(SYSTEM_PROMPT).toMatch(/LEDE/i);
  });
});

type Scenario = {
  name: string;
  history: Message[];
  question: string;
  /** Substring expected in the LATEST user message (fenced follow-up). */
  fencedQuestionContains: string;
};

/**
 * Five golden scenarios pinning the wire-level behavior of the
 * implicit-context follow-up flow. Each drives runChat with a 2-turn
 * history + a follow-up question and asserts:
 *  - the full history is forwarded to messages.create
 *  - the new user message is fenced via the <user_question> tags
 *  - the system prompt is the C-2-bearing SYSTEM_PROMPT
 *  - the canned finalize_answer parses cleanly
 */
const SCENARIOS: Scenario[] = [
  {
    name: 'year shift — "e em 2023?" inherits ministry + metric',
    history: [
      { role: 'user', content: [{ text: 'Quanto a Saúde gastou em diárias em 2024?' }] },
      { role: 'assistant', content: [{ text: 'Em 2024 a Saúde gastou R$ 487 mi em diárias.' }] },
    ],
    question: 'e em 2023?',
    fencedQuestionContains: 'e em 2023?',
  },
  {
    name: 'ministry shift — "e a Educação?" inherits year + metric',
    history: [
      { role: 'user', content: [{ text: 'Quanto a Saúde gastou em diárias em 2024?' }] },
      { role: 'assistant', content: [{ text: 'Em 2024 a Saúde gastou R$ 487 mi em diárias.' }] },
    ],
    question: 'e a Educação?',
    fencedQuestionContains: 'e a Educação?',
  },
  {
    name: 'region shift — "e no Nordeste?" inherits ministry + year',
    history: [
      { role: 'user', content: [{ text: 'Diárias da Saúde em 2024' }] },
      { role: 'assistant', content: [{ text: 'A Saúde gastou R$ 487 mi em diárias.' }] },
    ],
    question: 'e no Nordeste?',
    fencedQuestionContains: 'e no Nordeste?',
  },
  {
    name: 'comparison phrasing — "como compara com Defesa?"',
    history: [
      { role: 'user', content: [{ text: 'Diárias da Saúde em 2024' }] },
      { role: 'assistant', content: [{ text: 'A Saúde gastou R$ 487 mi em diárias.' }] },
    ],
    question: 'como compara com Defesa?',
    fencedQuestionContains: 'como compara com Defesa?',
  },
  {
    name: 'genuinely ambiguous — "e em SP?" with no prior ministry',
    history: [], // first turn — no prior context to inherit
    question: 'e em SP?',
    fencedQuestionContains: 'e em SP?',
  },
];

describe('NF-C-2 golden: runChat carries multi-turn history + fences the follow-up', () => {
  for (const sc of SCENARIOS) {
    it(sc.name, async () => {
      mockCreate.mockResolvedValueOnce(cannedFinalize(SAMPLE_FINAL));

      const result = await runChat({
        history: sc.history,
        question: sc.question,
      });

      expect(mockCreate).toHaveBeenCalledTimes(1);
      const call = mockCreate.mock.calls[0]?.[0] as {
        system: { text: string }[];
        messages: Message[];
        toolConfig: { toolChoice: unknown };
        inferenceConfig: { maxTokens: number };
      };

      // System prompt is the SYSTEM_PROMPT export — proves we're not
      // accidentally swapping in a stripped-down prompt.
      expect(call.system).toEqual([{ text: SYSTEM_PROMPT }]);
      // Every turn must end in a tool call, and maxTokens is always explicit.
      expect(call.toolConfig.toolChoice).toEqual({ any: {} });
      expect(call.inferenceConfig.maxTokens).toBeGreaterThan(0);

      // History is forwarded verbatim, in order.
      expect(call.messages.length).toBe(sc.history.length + 1);
      for (let i = 0; i < sc.history.length; i++) {
        expect(call.messages[i]).toEqual(sc.history[i]);
      }

      // The fresh user question lands LAST, fenced via <user_question> tags.
      const last = call.messages[call.messages.length - 1];
      expect(last?.role).toBe('user');
      const content = last?.content?.[0]?.text ?? '';
      expect(content).toMatch(/<user_question>/);
      expect(content).toMatch(/<\/user_question>/);
      expect(content).toContain(sc.fencedQuestionContains);

      // FinalAnswerSchema parses cleanly; runChat passes the answer through.
      expect(result.answer.blocks.length).toBe(SAMPLE_FINAL.blocks.length);
      expect(result.answer.sources).toEqual(SAMPLE_FINAL.sources);
      expect(result.answer.lede).toBe(SAMPLE_FINAL.lede);
      expect(result.followUps).toEqual(SAMPLE_FINAL.follow_ups);
    });
  }
});

describe('buildHistoryFromStored', () => {
  it('merges consecutive same-role turns and drops a leading assistant turn', () => {
    expect(
      buildHistoryFromStored([
        { role: 'assistant', content: 'orphan' },
        { role: 'user', content: 'q1' },
        { role: 'user', content: 'q1 again' },
        { role: 'assistant', content: 'a1' },
      ]),
    ).toEqual([
      { role: 'user', content: [{ text: 'q1' }, { text: 'q1 again' }] },
      { role: 'assistant', content: [{ text: 'a1' }] },
    ]);
  });
});

describe('toConverseTools', () => {
  it('keeps only type/properties/required at the schema top level (Nova constraint)', () => {
    const [tool] = toConverseTools([
      {
        name: 't',
        description: 'd',
        input_schema: { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] },
      },
    ]);
    expect(Object.keys(tool?.toolSpec?.inputSchema?.json as object).sort()).toEqual([
      'properties',
      'required',
      'type',
    ]);
  });
});

describe('finalize_answer soft limits', () => {
  it('clips an over-long lede and extra follow-ups instead of rejecting the answer', async () => {
    mockCreate.mockResolvedValueOnce(
      cannedFinalize({
        ...SAMPLE_FINAL,
        lede: 'x'.repeat(400),
        follow_ups: ['a', 'b', 'c', 'd'],
      }),
    );
    const res = await runChat({ history: [], question: 'q' });
    expect(res.answer.lede).toHaveLength(160);
    expect(res.answer.lede?.endsWith('…')).toBe(true);
    expect(res.followUps).toEqual(['a', 'b', 'c']);
  });
});
