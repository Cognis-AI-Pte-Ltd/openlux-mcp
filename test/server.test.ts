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
  it('registers the eight tools with read-only hints', async () => {
    const { client } = await connect({});
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      'chat',
      'estimate_cost',
      'get_balance',
      'get_model_pricing',
      'get_setup_guide',
      'get_usage',
      'list_models',
      'list_my_models',
    ]);
    const hint = (n: string) => tools.find((t) => t.name === n)?.annotations?.readOnlyHint;
    expect(hint('list_models')).toBe(true);
    expect(hint('get_balance')).toBe(true);
    expect(hint('estimate_cost')).toBe(true);
    expect(hint('get_setup_guide')).toBe(true);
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
    for (const name of ['list_my_models', 'get_balance', 'get_usage']) {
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

  describe('get_usage', () => {
    const now = Math.floor(Date.now() / 1000);
    // Raw log rows carry internal fields; none of them may reach the tool output.
    const SECRET_FIELDS = {
      username: 'alice-account',
      token_name: 'laptop-key-name',
      group: 'route-secret-group',
      group_id: 77,
      ip: '203.0.113.9',
      channel: 0,
      channel_name: 'secret-channel',
      content: 'internal note',
    };
    const row = (over: Record<string, unknown>) => ({
      ...SECRET_FIELDS,
      id: 1,
      user_id: 42,
      created_at: now - 60,
      type: 2,
      model_name: 'demo-chat',
      quota: 500_000,
      prompt_tokens: 1000,
      completion_tokens: 200,
      use_time: 3,
      is_stream: true,
      other: JSON.stringify({ request_id: 'req-abc123', cache_tokens: 400, group_ratio: 1.5, routing_snapshot: 'secret-route' }),
      ...over,
    });
    const page = (items: unknown[], total = items.length) =>
      json(200, { success: true, data: { page: 1, page_size: 200, total, items, token_group: 'route-secret-group' } });

    it('sums by model, lists recent requests and drops internal fields', async () => {
      const { call, calls } = await connect({
        'GET /api/log/token': () =>
          page([
            row({}),
            row({ created_at: now - 120, model_name: 'demo-chat-pro', quota: 1_000_000, is_stream: false, other: '' }),
            row({ created_at: now - 180, type: 5, quota: 0, prompt_tokens: 0, completion_tokens: 0 }),
            row({ created_at: now - 240, type: 6, quota: 250_000 }),
            row({ created_at: now - 300, type: 3, quota: 99_000_000 }),
          ]),
      });
      const r = await call('get_usage', { hours: 2 });
      expect(r.isError).toBeFalsy();
      const t = text(r);
      expect(t).toContain('2 billed request(s), 1 failed; 3,000 input / 600 output tokens; cost $2.50');
      expect(t).toContain('- demo-chat-pro: 1 request(s), 1,000 in / 200 out, $2.00');
      expect(t).toContain('demo-chat | in 1,000 (cached 400) / out 200 | $1.00 | 3s stream | id req-abc123');
      expect(t).toContain('FAILED');
      expect(t).toContain('REFUND');
      expect(t).toContain('Full logs: https://www.example.test/console/log');
      const all = JSON.stringify(r);
      for (const v of [...Object.values(SECRET_FIELDS).filter((v) => typeof v === 'string'), 'secret-route', 'token_group', 'group_ratio']) {
        expect(all).not.toContain(v);
      }
      expectNoRouteNames(r);

      const sent = new URL(calls.find((c) => c.url.includes('/api/log/token'))!.url);
      expect(sent.searchParams.get('key')).toBe(TEST_KEY);
      expect(Number(sent.searchParams.get('end_timestamp')) - Number(sent.searchParams.get('start_timestamp'))).toBe(7200);
      expect(calls.find((c) => c.url.includes('/api/log/token'))!.headers.authorization).toBeUndefined();
    });

    it('filters by model and can return totals only', async () => {
      const { call } = await connect({
        'GET /api/log/token': () => page([row({}), row({ model_name: 'demo-chat-pro', quota: 1_000_000 })]),
      });
      const r = await call('get_usage', { model: 'DEMO-CHAT', limit: 0 });
      const t = text(r);
      expect(t).toContain('model DEMO-CHAT');
      expect(t).toContain('cost $1.00');
      expect(t).not.toContain('Latest');
      expect((r.structuredContent as { requests: unknown[] }).requests).toEqual([]);
    });

    it('pages through results and says when totals are partial', async () => {
      const full = Array.from({ length: 200 }, () => row({}));
      const { call, calls } = await connect({
        'GET /api/log/token': (c) => {
          const p = Number(new URL(c.url).searchParams.get('page'));
          return page(p <= 5 ? full : [], 1500);
        },
      });
      const r = await call('get_usage', { limit: 1 });
      expect(calls.filter((c) => c.url.includes('/api/log/token'))).toHaveLength(5);
      expect(text(r)).toContain('Totals cover the latest 1000 of 1500 log records');
      expect((r.structuredContent as { partial: boolean }).partial).toBe(true);
    });

    it('reports no requests', async () => {
      const { call } = await connect({ 'GET /api/log/token': () => page([]) });
      expect(text(await call('get_usage'))).toContain('No requests with this API key in the last 24 hour(s).');
    });

    it('maps an unknown key to a clear error without echoing it', async () => {
      const { call } = await connect({
        'GET /api/log/token': () => json(200, { success: false, message: 'record not found' }),
      });
      const r = await call('get_usage');
      expect(r.isError).toBe(true);
      expect(text(r)).toContain('The API key is invalid');
      expect(JSON.stringify(r)).not.toContain(TEST_KEY);
    });

    it('masks the key in network errors even without the sk- prefix', async () => {
      const bareKey = 'plainkeywithoutprefix123';
      const { call } = await connect(
        {
          'GET /api/log/token': (req) => {
            throw new Error(`socket hang up for ${req.url}`);
          },
        },
        testConfig({ apiKey: bareKey }),
      );
      const r = await call('get_usage');
      expect(r.isError).toBe(true);
      expect(text(r)).toContain('Could not reach https://api.example.test');
      expect(JSON.stringify(r)).not.toContain(bareKey);
    });
  });
});

describe('estimate_cost', () => {
  it('compares models cheapest first, with cache and route range', async () => {
    const { call, calls } = await connect({});
    const r = await call('estimate_cost', {
      models: ['demo-chat-pro', 'demo-chat', 'kling-demo-video', 'demo-image-1', 'demo-chat-ultra'],
      input_tokens: 1_000_000,
      cached_input_tokens: 200_000,
      output_tokens: 100_000,
      requests: 2,
    });
    expect(r.isError).toBeFalsy();
    const t = text(r);
    // demo-chat: (800k × 1.50 + 200k × 0.15 + 100k × 6.00) / 1M × 2 = 3.66; top route is 4× the lowest.
    expect(t).toContain('- demo-chat: $3.66 (up to $14.64 on pricier routes)');
    // demo-chat-pro has no cache price, so cached input is charged as input: (1M × 2.50 + 100k × 12.50) / 1M × 2.
    expect(t).toContain('- demo-chat-pro: $7.50 (up to $60.00 on pricier routes)');
    expect(t).toContain('- demo-image-1: from $0.04');
    expect(t).toContain('- kling-demo-video: special billing');
    expect(t).toContain('- demo-chat-ultra: not sold on OpenLux (did you mean demo-chat');
    const order = (r.structuredContent as { estimates: { model: string }[] }).estimates.map((e) => e.model);
    expect(order).toEqual(['demo-image-1', 'demo-chat', 'demo-chat-pro', 'kling-demo-video']);
    expectNoRouteNames(r);
    expect(calls.every((c) => !c.headers.authorization)).toBe(true);
  });

  it('caps cached tokens at the input count', async () => {
    const { call } = await connect({});
    const r = await call('estimate_cost', { models: ['demo-chat'], input_tokens: 1000, cached_input_tokens: 5000 });
    const s = r.structuredContent as { usage: { cachedInputTokens: number }; estimates: { costUsd: number }[] };
    expect(s.usage.cachedInputTokens).toBe(1000);
    expect(s.estimates[0]?.costUsd).toBeCloseTo(0.00015, 10);
  });
});

describe('get_setup_guide', () => {
  const noSecrets = (r: CallToolResult) => {
    const all = JSON.stringify(r);
    expect(all).not.toContain(TEST_KEY);
    expectNoRouteNames(r);
  };

  it('claude-code: settings.json with the base URL and a key placeholder only', async () => {
    const { call, calls } = await connect({});
    const r = await call('get_setup_guide', { tool: 'claude-code' });
    expect(r.isError).toBeFalsy();
    const t = text(r);
    expect(t).toContain('"ANTHROPIC_BASE_URL": "https://api.example.test"');
    expect(t).toContain('"ANTHROPIC_AUTH_TOKEN": "sk-your-openlux-key"');
    expect(t).toContain('Remove ANTHROPIC_API_KEY');
    expect(t).toContain('only accepts Claude model names');
    noSecrets(r);
    expect(calls.every((c) => !c.headers.authorization)).toBe(true);
  });

  it('claude-code refuses a non-Claude model and says where it works', async () => {
    const { call } = await connect({});
    const r = await call('get_setup_guide', { tool: 'claude-code', model: 'demo-chat' });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('Claude Code only accepts Claude model names');
    expect(text(r)).toContain('It works with: cline, openai-compatible, anthropic-compatible');
  });

  it('codex: picks a Responses-capable model and writes config.toml and auth.json', async () => {
    const { call } = await connect({});
    const r = await call('get_setup_guide', { tool: 'codex' });
    const t = text(r);
    expect(t).toContain('model = "demo-chat-pro"');
    expect(t).toContain('base_url = "https://api.example.test/v1"');
    expect(t).toContain('wire_api = "responses"');
    expect(t).toContain('"OPENAI_API_KEY": "sk-your-openlux-key"');
    expect((r.structuredContent as { compatibleModels: string[] }).compatibleModels).toEqual(['demo-chat-pro']);
    noSecrets(r);
  });

  it('codex refuses a model without the Responses API', async () => {
    const { call } = await connect({});
    const r = await call('get_setup_guide', { tool: 'codex', model: 'demo-chat' });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('needs the openai-response API format; demo-chat supports openai, anthropic');
  });

  it('cline and SDK guides use the right base URL', async () => {
    const { call } = await connect({});
    const cline = text(await call('get_setup_guide', { tool: 'cline', model: 'DEMO-CHAT' }));
    expect(cline).toContain('Base URL: https://api.example.test/v1');
    expect(cline).toContain('Model ID: demo-chat');
    const oa = text(await call('get_setup_guide', { tool: 'openai-compatible', model: 'demo-chat' }));
    expect(oa).toContain('OpenAI(base_url="https://api.example.test/v1", api_key="sk-your-openlux-key")');
    const an = await call('get_setup_guide', { tool: 'anthropic-compatible', model: 'demo-chat' });
    expect(text(an)).toContain('anthropic.Anthropic(base_url="https://api.example.test", api_key="sk-your-openlux-key")');
    noSecrets(an);
  });

  it('unknown model gets suggestions', async () => {
    const { call } = await connect({});
    const r = await call('get_setup_guide', { tool: 'cline', model: 'demo-chat-ultra' });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('Did you mean: demo-chat');
  });

  it('still returns the guide when the catalog is down', async () => {
    const { call } = await connect({ 'GET /api/pricing_new': () => json(500, { message: 'down' }) });
    const r = await call('get_setup_guide', { tool: 'codex', model: 'demo-chat' });
    expect(r.isError).toBeFalsy();
    expect(text(r)).toContain('model = "demo-chat"');
    expect(text(r)).toContain('Could not load the model catalog');
  });
});
