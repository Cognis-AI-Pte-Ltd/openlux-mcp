import { describe, expect, it } from 'vitest';
import { errorMessage, OpenLuxClient } from '../src/client.js';
import { ConfigError, loadConfig, normalizeApiKey, normalizeUrl } from '../src/config.js';
import { OpenLuxError, redactSecrets } from '../src/errors.js';
import { fakeFetch, json, TEST_KEY, testConfig } from './helpers.js';

describe('config', () => {
  it('uses defaults', () => {
    const c = loadConfig({});
    expect(c.baseUrl).toBe('https://api.openlux.ai');
    expect(c.siteUrl).toBe('https://www.openlux.ai');
    expect(c.apiKey).toBeUndefined();
    expect(c.timeoutMs).toBe(30_000);
  });

  it('normalizes the key', () => {
    expect(normalizeApiKey('  Bearer sk-abc  ')).toBe('sk-abc');
    expect(normalizeApiKey('   ')).toBeUndefined();
  });

  it('accepts https and localhost http, rejects the rest', () => {
    expect(normalizeUrl('X', 'https://api.example.test/')).toBe('https://api.example.test');
    expect(normalizeUrl('X', 'https://proxy.example.test/openlux/')).toBe('https://proxy.example.test/openlux');
    expect(normalizeUrl('X', 'http://localhost:3000')).toBe('http://localhost:3000');
    expect(() => normalizeUrl('X', 'http://api.example.test')).toThrow(ConfigError);
    expect(() => normalizeUrl('X', 'https://user:pass@api.example.test')).toThrow(ConfigError);
    expect(() => normalizeUrl('X', 'https://api.example.test/?a=1')).toThrow(ConfigError);
    expect(() => normalizeUrl('X', 'not a url')).toThrow(ConfigError);
  });

  it('validates timeouts', () => {
    expect(loadConfig({ OPENLUX_TIMEOUT_MS: '5000' }).timeoutMs).toBe(5000);
    expect(() => loadConfig({ OPENLUX_TIMEOUT_MS: 'abc' })).toThrow(ConfigError);
    expect(() => loadConfig({ OPENLUX_TIMEOUT_MS: '10' })).toThrow(ConfigError);
  });
});

describe('redactSecrets', () => {
  it('masks keys and bearer tokens', () => {
    expect(redactSecrets(`bad key ${TEST_KEY}`)).toBe('bad key sk-***');
    expect(redactSecrets('Authorization: Bearer abcdef123456')).toBe('Authorization: Bearer ***');
  });
});

describe('errorMessage', () => {
  it.each([
    ['{"error":{"message":"quota exceeded"}}', 'quota exceeded'],
    ['{"error":"nope"}', 'nope'],
    ['{"success":false,"message":"denied"}', 'denied'],
    ['plain text', 'plain text'],
  ])('%s', (body, msg) => {
    expect(errorMessage(body)).toBe(msg);
  });
});

describe('OpenLuxClient', () => {
  it('sends the key only as a Bearer header', async () => {
    const { fetch, calls } = fakeFetch({ 'GET /v1/models': () => json(200, { data: [{ id: 'demo-chat' }] }) });
    await new OpenLuxClient(testConfig(), fetch).listMyModels();
    expect(calls[0]?.headers.authorization).toBe(`Bearer ${TEST_KEY}`);
    expect(calls[0]?.headers['x-api-key']).toBeUndefined();
    expect(calls[0]?.headers['user-agent']).toMatch(/^openlux-mcp\//);
  });

  it('refuses key-only calls when no key is configured, without any request', async () => {
    const { fetch, calls } = fakeFetch({});
    const client = new OpenLuxClient(testConfig({ apiKey: undefined }), fetch);
    await expect(client.getTokenUsage()).rejects.toMatchObject({ kind: 'no_key' });
    expect(calls).toHaveLength(0);
  });

  it('tells an unusable key apart from an invalid one on 401', async () => {
    const unauthorized = () => json(401, { error: { message: 'unauthorized' } });
    const usable = fakeFetch({
      'GET /v1/models': unauthorized,
      'GET /api/usage/token/': () => json(200, { success: true, data: { total_used: 1 } }),
    });
    await expect(new OpenLuxClient(testConfig(), usable.fetch).listMyModels()).rejects.toMatchObject({
      kind: 'key_unusable',
    });

    const invalid = fakeFetch({ 'GET /v1/models': unauthorized, 'GET /api/usage/token/': unauthorized });
    await expect(new OpenLuxClient(testConfig(), invalid.fetch).listMyModels()).rejects.toMatchObject({
      kind: 'invalid_key',
    });
  });

  it('reports HTTP errors with the server message and never echoes the key', async () => {
    const { fetch } = fakeFetch({
      'POST /v1/chat/completions': () => json(400, { error: { message: `bad request for ${TEST_KEY}` } }),
    });
    const err = await new OpenLuxClient(testConfig(), fetch)
      .chatCompletion({ model: 'm', messages: [{ role: 'user', content: 'hi' }], stream: false })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(OpenLuxError);
    expect((err as OpenLuxError).message).toBe('HTTP 400: bad request for sk-***');
  });

  it('times out', async () => {
    const hang = (_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    const client = new OpenLuxClient(testConfig({ timeoutMs: 20 }), hang);
    await expect(client.getPricing()).rejects.toMatchObject({ kind: 'timeout' });
  });

  it('reports network failures', async () => {
    const down = () => Promise.reject(new TypeError('fetch failed', { cause: new Error('ECONNREFUSED') }));
    await expect(new OpenLuxClient(testConfig(), down).getPricing()).rejects.toMatchObject({
      kind: 'network',
      message: 'Could not reach https://api.example.test: ECONNREFUSED',
    });
  });

  it('rejects oversized responses', async () => {
    const big = async () =>
      new Response('x'.repeat(10), { status: 200, headers: { 'content-length': String(64 * 1024 * 1024) } });
    await expect(new OpenLuxClient(testConfig(), big).getPricing()).rejects.toMatchObject({ kind: 'bad_response' });
  });
});
