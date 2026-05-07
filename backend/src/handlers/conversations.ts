import type {
  APIGatewayProxyEventV2WithJWTAuthorizer,
  APIGatewayProxyStructuredResultV2,
} from 'aws-lambda';
import {
  deleteConversation,
  getConversation,
  listConversationsByUser,
  listMessages,
} from '../lib/ddb';

const corsHeaders = {
  'Access-Control-Allow-Origin': process.env.CORS_ORIGIN ?? 'https://app.lupabr.com',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Allow-Methods': 'GET, DELETE, OPTIONS',
  'Content-Type': 'application/json',
};

function json(statusCode: number, body: unknown): APIGatewayProxyStructuredResultV2 {
  return { statusCode, headers: corsHeaders, body: JSON.stringify(body) };
}

export const handler = async (
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
): Promise<APIGatewayProxyStructuredResultV2> => {
  if (event.requestContext.http.method === 'OPTIONS') {
    return { statusCode: 204, headers: corsHeaders, body: '' };
  }

  const sub = event.requestContext.authorizer?.jwt?.claims?.sub as string | undefined;
  if (!sub) return json(401, { error: 'Unauthorized' });

  const method = event.requestContext.http.method;
  const id = event.pathParameters?.id;

  if (method === 'GET' && !id) {
    const items = await listConversationsByUser(sub);
    return json(
      200,
      items.map((c) => ({ id: c.conversationId, label: c.label, updatedAt: c.updatedAt })),
    );
  }

  if (method === 'GET' && id) {
    const conversation = await getConversation(sub, id);
    if (!conversation) return json(404, { error: 'Not found' });
    const messages = await listMessages(id);
    return json(200, {
      id: conversation.conversationId,
      label: conversation.label,
      updatedAt: conversation.updatedAt,
      messages: messages.map((m) => ({
        role: m.role,
        content: m.content,
        createdAt: m.createdAt,
      })),
    });
  }

  if (method === 'DELETE' && id) {
    const conversation = await getConversation(sub, id);
    if (!conversation) return json(404, { error: 'Not found' });
    await deleteConversation(sub, id);
    return { statusCode: 204, headers: corsHeaders, body: '' };
  }

  return json(405, { error: 'Method not allowed' });
};
