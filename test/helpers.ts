import { readFileSync } from 'node:fs';
import type { FetchLike } from '../src/client.js';
import type { Config } from '../src/config.js';
import type { PricingResponse } from '../src/types.js';

export const SAMPLE_PRICING: PricingResponse = JSON.parse(
  readFileSync(new URL('./fixtures/pricing_new.sample.json', import.meta.url), 'utf8'),
) as PricingResponse;

/** Route names in the fixture. Tool output must never contain any of these. */
export const ROUTE_NAMES = Object.keys(SAMPLE_PRICING.group_ratio ?? {});

export const TEST_KEY = 'sk-test-not-a-real-key';

export function testConfig(overrides: Partial<Config> = {}): Config {
  return {
    apiKey: TEST_KEY,
    baseUrl: 'https://api.example.test',
    siteUrl: 'https://www.example.test',
    timeoutMs: 5_000,
    chatTimeoutMs: 5_000,
    ...overrides,
  };
}

export interface RecordedCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: unknown;
}

export type Route = (call: RecordedCall) => Response | Promise<Response>;

export function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

/** A fake fetch that routes by "METHOD path" and records every call. */
export function fakeFetch(routes: Record<string, Route>): { fetch: FetchLike; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fetch: FetchLike = async (input, init) => {
    const url = new URL(input);
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => {
      headers[k] = v;
    });
    const call: RecordedCall = {
      url: input,
      method: init?.method ?? 'GET',
      headers,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    const route = routes[`${call.method} ${url.pathname}`];
    if (!route) return json(404, { error: { message: `no route for ${call.method} ${url.pathname}` } });
    return route(call);
  };
  return { fetch, calls };
}
