// The Model Context Protocol side of the launcher: the table of tools.ts over
// stdio, with the official SDK. It holds no state and decides nothing; every
// call goes to the running app, which checks it again.
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, GetPromptRequestSchema, ListPromptsRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { AppClient } from './client';
import { GUIDE, PROMPT } from './guide';
import { inputSchema, TOOLS } from './tools';

export async function serveMcp(app: AppClient, version: string, transport: Transport = new StdioServerTransport()): Promise<Server> {
  const server = new Server({ name: 'maskrom-studio', title: 'Maskrom Studio', version }, { capabilities: { tools: {}, prompts: {} }, instructions: GUIDE });
  server.oninitialized = () => { app.name = server.getClientVersion()?.title ?? server.getClientVersion()?.name ?? '?'; };
  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: TOOLS.map((x) => ({ name: x.name, title: x.title, description: x.description, inputSchema: inputSchema(x),
      annotations: { title: x.title, readOnlyHint: x.readOnly, destructiveHint: false, idempotentHint: x.readOnly, openWorldHint: x.name === 'plan_task' || x.name === 'download' } })),
  }));
  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const r = await app.call(req.params.name, (req.params.arguments ?? {}) as Record<string, unknown>);
    const answer = r.ok ? r.result : { error: r.error };
    return { content: [{ type: 'text' as const, text: JSON.stringify(answer, null, 1) }], structuredContent: answer as Record<string, unknown>, ...(r.ok ? {} : { isError: true }) };
  });
  server.setRequestHandler(ListPromptsRequestSchema, () => ({ prompts: [{ name: PROMPT.name, title: PROMPT.title, description: PROMPT.description }] }));
  server.setRequestHandler(GetPromptRequestSchema, (req) => {
    if (req.params.name !== PROMPT.name) throw new Error('No such prompt.');
    return { description: PROMPT.description, messages: [{ role: 'user' as const, content: { type: 'text' as const, text: PROMPT.text } }] };
  });
  await server.connect(transport);
  return server;
}
