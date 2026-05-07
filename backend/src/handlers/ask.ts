import type {
  APIGatewayProxyEventV2WithJWTAuthorizer,
  APIGatewayProxyStructuredResultV2,
} from 'aws-lambda';
import { buildHistoryFromStored, runChat } from '../lib/claude';
import {
  appendMessage,
  createConversation,
  getConversation,
  listMessages,
  touchConversation,
} from '../lib/ddb';
import { configurePortal } from '../lib/portal';
import { getApiKeys } from '../lib/secrets';

const corsHeaders = {
  'Access-Control-Allow-Origin': process.env.CORS_ORIGIN ?? 'https://app.lupabr.com',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json',
};

function ok(body: unknown): APIGatewayProxyStructuredResultV2 {
  return { statusCode: 200, headers: corsHeaders, body: JSON.stringify(body) };
}
function err(statusCode: number, message: string): APIGatewayProxyStructuredResultV2 {
  return { statusCode, headers: corsHeaders, body: JSON.stringify({ error: message }) };
}

let bootstrapped = false;
async function bootstrap() {
  if (bootstrapped) return;
  const { portalApiKey } = await getApiKeys();
  configurePortal(portalApiKey);
  bootstrapped = true;
}

export const handler = async (
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
): Promise<APIGatewayProxyStructuredResultV2> => {
  if (event.requestContext.http.method === 'OPTIONS') {
    return { statusCode: 204, headers: corsHeaders, body: '' };
  }

  const sub = event.requestContext.authorizer?.jwt?.claims?.sub as string | undefined;
  if (!sub) return err(401, 'Unauthorized');

  let body: { conversationId?: string; question?: string };
  try {
    body = JSON.parse(event.body ?? '{}');
  } catch {
    return err(400, 'Invalid JSON body');
  }
  const question = (body.question ?? '').trim();
  if (!question) return err(400, 'question is required');
  if (question.length > 2_000) return err(400, 'question too long');

  await bootstrap();
  const { anthropicApiKey } = await getApiKeys();

  const conversationIdIn = body.conversationId;
  let conversation =
    conversationIdIn !== undefined ? await getConversation(sub, conversationIdIn) : null;

  if (!conversation) {
    conversation = await createConversation(sub, question);
  }

  const stored = await listMessages(conversation.conversationId);
  const history = buildHistoryFromStored(stored.map((m) => ({ role: m.role, content: m.content })));

  await appendMessage({
    conversationId: conversation.conversationId,
    role: 'user',
    content: question,
  });

  let result: Awaited<ReturnType<typeof runChat>>;
  try {
    result = await runChat({ apiKey: anthropicApiKey, history, question });
  } catch (e) {
    console.error('runChat failed', e);
    return err(502, e instanceof Error ? e.message : 'upstream model failure');
  }

  await appendMessage({
    conversationId: conversation.conversationId,
    role: 'assistant',
    content: JSON.stringify(result.answer),
  });
  await touchConversation(sub, conversation.conversationId);

  const asOf = new Intl.DateTimeFormat('pt-BR').format(new Date());

  return ok({
    conversationId: conversation.conversationId,
    blocks: result.answer.blocks,
    sources: result.answer.sources,
    asOf,
  });
};
