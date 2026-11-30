import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { describe, expect, it } from 'vitest';
import type { Config } from '../src/config.js';
import { createServer } from '../src/server.js';
import { fakeFetch, json, ROUTE_NAMES, SAMPLE_PRICING, TEST_KEY, testConfig, type Route } from './helpers.js';

async function connect(routes: Record<string, Route>, config: Config = testConfig()) {
  const { fetch, calls } = fakeFetch({ 'GET /api/pricing_new': () => json(200, SAMPLE_PRICING), ...routes });
  const server = createServer(config, { fetch });
  const client = new Client({ name: 'test-client', version: '0.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    (await client.callTool({ name, arguments: args })) as CallToolResult;
  return { client, call, calls };
}

const text = (r: CallToolResult) => r.content.map((c) => (c.type === 'text' ? c.text : '')).join('\n');

function expectNoRouteNames(r: CallToolResult) {
  const all = JSON.stringify(r);
  for (const route of ROUTE_NAMES) expect(all).not.toContain(route);
}

describe('MCP server', () => {
  it('registers the five tools with read-only hints', async () => {
    const { client } = await connect({});
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      'chat',
      'get_balance',
      'get_model_pricing',
      'list_models',
      'list_my_models',
    ]);
    const hint = (n: string) => tools.find((t) => t.name === n)?.annotations?.readOnlyHint;
    expect(hint('list_models')).toBe(true);
    expect(hint('get_balance')).toBe(true);
    expect(hint('chat')).toBe(false);
  });

  it('list_models returns prices without route names', async () => {
    const { call } = await connect({});
    const r = await call('list_models', { vendor: 'demoai', type: 'chat' });
    expect(r.isError).toBeFalsy();
    expect(text(r)).toContain('- demo-chat (DemoAI, chat): input $1.50 / output $6.00 per 1M tokens');
    expect(text(r)).toContain('demo-chat-pro');
    expectNoRouteNames(r);
  });

  it('list_models respects limit', async () => {
    const { call } = await connect({});
    const r = await call('list_models', { limit: 2 });
    expect(text(r)).toContain(`${SAMPLE_PRICING.data.length} model(s) found, showing the first 2`);
  });

  it('get_model_pricing shows lowest price, range and link', async () => {
    const { call } = await connect({});
    const r = await call('get_model_pricing', { model: 'demo-chat' });
    const t = text(r);
    expect(t).toContain('- Input: $1.50');
    expect(t).toContain('- Cached input (read): $0.15');
    expect(t).toContain('Across 2 price levels: input $1.50 to $6.00, output $6.00 to $24.00.');
    expect(t).toContain('Model page: https://www.example.test/pricing/model/demo-chat');
    expectNoRouteNames(r);
  });

  it('get_model_pricing links to the website for special billing', async () => {
    const { call } = await connect({});
    const t = text(await call('get_model_pricing', { model: 'kling-demo-video' }));
    expect(t).toContain('Billing: special');
    expect(t).not.toMatch(/\$\d/);
  });

  it('get_model_pricing suggests names for unknown models', async () => {
    const { call } = await connect({});
    const r = await call('get_model_pricing', { model: 'demo-chat-ultra' });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('Did you mean: demo-chat');
  });

  it('key tools explain how to set the key when it is missing', async () => {
    const { call, calls } = await connect({}, testConfig({ apiKey: undefined }));
    for (const name of ['list_my_models', 'get_balance']) {
      const r = await call(name);
      expect(r.isError).toBe(true);
      expect(text(r)).toContain('OPENLUX_API_KEY');
    }
    const r = await call('chat', { model: 'demo-chat', prompt: 'hi' });
    expect(text(r)).toContain('OPENLUX_API_KEY');
    expect(calls).toHaveLength(0);
  });

  it('get_balance converts quota to USD', async () => {
    const { call } = await connect({
      'GET /api/usage/token/': () =>
        json(200, {
          success: true,
          data: {
            name: 'laptop',
            total_granted: 5_000_000,
            total_used: 1_250_000,
            total_available: 3_750_000,
            unlimited_quota: false,
            expires_at: 0,
          },
        }),
    });
    const t = text(await call('get_balance'));
    expect(t).toContain('API key "laptop"');
    expect(t).toContain('Used: $2.50');
    expect(t).toContain('Remaining: $7.50');
    expect(t).toContain('Total limit: $10.00');
    expect(t).toContain('Expires: never');
  });

  it('chat builds the request and returns the reply', async () => {
    const { call, calls } = await connect({
      'POST /v1/chat/completions': () =>
        json(200, {
          model: 'demo-chat',
          choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Hello!' } }],
          usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 },
        }),
    });
    const r = await call('chat', { model: 'demo-chat', prompt: 'hi', system: 'be brief', max_tokens: 50 });
    expect(r.isError).toBeFalsy();
    expect(text(r)).toContain('Hello!');
    expect(text(r)).toContain('input tokens: 12, output tokens: 3');
    const sent = calls.find((c) => c.url.endsWith('/v1/chat/completions'));
    expect(sent?.headers.authorization).toBe(`Bearer ${TEST_KEY}`);
    expect(sent?.body).toEqual({
      model: 'demo-chat',
      messages: [
        { role: 'system', content: 'be brief' },
        { role: 'user', content: 'hi' },
      ],
      max_tokens: 50,
      stream: false,
    });
  });

  it('chat requires exactly one of prompt or messages', async () => {
    const { call } = await connect({});
    expect((await call('chat', { model: 'demo-chat' })).isError).toBe(true);
    expect(
      (await call('chat', { model: 'demo-chat', prompt: 'a', messages: [{ role: 'user', content: 'b' }] })).isError,
    ).toBe(true);
  });

  it('list_my_models lists ids', async () => {
    const { call } = await connect({
      'GET /v1/models': () => json(200, { data: [{ id: 'demo-chat-pro' }, { id: 'demo-chat' }] }),
    });
    expect(text(await call('list_my_models'))).toContain('Your API key can call 2 model(s):\n\n- demo-chat\n- demo-chat-pro');
  });
});
