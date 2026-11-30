import { describe, expect, it } from 'vitest';
import { OpenLuxClient } from '../src/client.js';
import { usd } from '../src/format.js';
import {
  billingKind,
  effectiveRouteRatio,
  PricingCatalog,
  priceModel,
  routeMentionMatcher,
  routeRatios,
  stripRouteMentions,
  type ModelPrice,
} from '../src/pricing.js';
import type { PricingItem } from '../src/types.js';
import { fakeFetch, json, SAMPLE_PRICING, testConfig } from './helpers.js';

const vendors = new Map([
  [1, 'DemoAI'],
  [2, 'PixelCo'],
]);
const item = (name: string): PricingItem => {
  const found = SAMPLE_PRICING.data.find((m) => m.model_name === name);
  if (!found) throw new Error(`fixture has no ${name}`);
  return found;
};
const price = (name: string): ModelPrice => priceModel(item(name), SAMPLE_PRICING, 'https://www.example.test', vendors);

describe('effectiveRouteRatio', () => {
  const ratios = SAMPLE_PRICING.group_ratio ?? {};
  const overrides = SAMPLE_PRICING.group_model_ratio;

  it('uses the route ratio by default', () => {
    expect(effectiveRouteRatio(ratios, overrides, 'route-c', 'demo-chat')).toBe(2);
  });
  it('prefers an exact per-model override', () => {
    expect(effectiveRouteRatio(ratios, overrides, 'route-b', 'demo-chat-pro')).toBe(0.25);
  });
  it('matches the longest prefix* override', () => {
    expect(effectiveRouteRatio(ratios, { r: { 'demo*': 3, 'demo-image*': 0.5 } }, 'r', 'demo-image-1')).toBe(0.5);
  });
  it('returns undefined for unknown routes', () => {
    expect(effectiveRouteRatio(ratios, overrides, 'route-missing', 'demo-chat')).toBeUndefined();
  });
});

describe('routeRatios', () => {
  it('returns distinct ratios ascending', () => {
    expect(routeRatios(item('demo-chat'), SAMPLE_PRICING)).toEqual([0.5, 2]);
  });
  it('falls back to 1 when no route has a ratio', () => {
    expect(routeRatios(item('demo-nogroup'), SAMPLE_PRICING)).toEqual([1]);
  });
});

describe('billingKind', () => {
  it.each([
    ['demo-chat', 'per_token'],
    ['demo-embed', 'per_token'],
    ['demo-image-1', 'per_call'],
    ['kling-demo-video', 'see_website'],
    ['demo-tts', 'see_website'],
    ['gemini-omni-flash-demo', 'see_website'],
    ['demo-video-size', 'see_website'],
  ])('%s → %s', (name, kind) => {
    expect(billingKind(item(name))).toBe(kind);
  });
});

describe('priceModel', () => {
  it('prices token models at the cheapest route, like the website', () => {
    const m = price('demo-chat');
    // 1.5 × 2 × 0.5
    expect(m.tokens?.input).toBeCloseTo(1.5);
    expect(m.tokens?.output).toBeCloseTo(6);
    expect(m.tokens?.cacheRead).toBeCloseTo(0.15);
    expect(m.tokens?.cacheWrite5m).toBeCloseTo(1.875);
    expect(m.tokens?.cacheWrite1h).toBeCloseTo(3);
    expect(m.range).toEqual({ levels: 2, input: { min: 1.5, max: 6 }, output: { min: 6, max: 24 } });
    expect(m.vendor).toBe('DemoAI');
    expect(m.type).toBe('chat');
    expect(m.description).toBe('Demo chat model');
    expect(m.url).toBe('https://www.example.test/pricing/model/demo-chat');
  });

  it('applies per-model route overrides', () => {
    const m = price('demo-chat-pro');
    // 5 × 2 × 0.25 on route-b (override), 5 × 2 × 2 on route-c
    expect(m.tokens?.input).toBeCloseTo(2.5);
    expect(m.range?.input).toEqual({ min: 2.5, max: 20 });
  });

  it('prices per-call models without a range when there is one level', () => {
    const m = price('demo-image-1');
    expect(m.perCall).toBeCloseTo(0.02);
    expect(m.range).toBeUndefined();
  });

  it('gives no number for special billing', () => {
    const m = price('kling-demo-video');
    expect(m.tokens).toBeUndefined();
    expect(m.perCall).toBeUndefined();
    expect(m.billing).toBe('see_website');
  });

  it('never exposes route names', () => {
    const all = JSON.stringify(SAMPLE_PRICING.data.map((m) => priceModel(m, SAMPLE_PRICING, 'https://x.test', vendors)));
    for (const route of Object.keys(SAMPLE_PRICING.group_ratio ?? {})) expect(all).not.toContain(route);
  });

  it('drops description sentences that mention a route', () => {
    expect(price('demo-image-1').description).toBe('Fast image model. Great for drafts.');
  });
});

describe('stripRouteMentions', () => {
  const matcher = routeMentionMatcher(['Kling-3', 'Seedance-1', 'Gpt-Image-2']);

  it('removes sentences naming a route', () => {
    expect(stripRouteMentions('Good video. Note that Seedance-1 has no 480p. Supports audio.', matcher)).toBe(
      'Good video. Supports audio.',
    );
    expect(stripRouteMentions('支持多语言。Kling-3 分组不支持 4K。', matcher)).toBe('支持多语言。');
  });

  it('keeps model names that only differ from a route by case', () => {
    const text = 'Same quality as gpt-image-2. Cheaper.';
    expect(stripRouteMentions(text, matcher)).toBe(text);
  });

  it('keeps product names that merely start with a route name', () => {
    const text = 'Kling-3.0-Turbo is a fast model. Kling-3-pro is better.';
    expect(stripRouteMentions(text, matcher)).toBe(text);
  });

  it('removes sentences that talk about routes in general', () => {
    expect(stripRouteMentions('Edits images. Azure and OpenAI group support full parameters.', matcher)).toBe(
      'Edits images.',
    );
    expect(stripRouteMentions('画质好。部分分组不支持 4K。', undefined)).toBe('画质好。');
  });

  it('is a no-op without routes', () => {
    expect(stripRouteMentions('anything', routeMentionMatcher([]))).toBe('anything');
  });
});

describe('usd formatting', () => {
  it.each([
    [0.95, '$0.95'],
    [1, '$1.00'],
    [1.9, '$1.90'],
    [0.000125, '$0.000125'],
    [12.3456, '$12.346'],
    [0, '$0.00'],
  ])('%s → %s', (value, text) => {
    expect(usd(value)).toBe(text);
  });
});

describe('PricingCatalog', () => {
  function setup() {
    let now = 0;
    let fail = false;
    const { fetch, calls } = fakeFetch({
      'GET /api/pricing_new': () => (fail ? json(502, { message: 'bad gateway' }) : json(200, SAMPLE_PRICING)),
    });
    const catalog = new PricingCatalog(new OpenLuxClient(testConfig(), fetch), 'https://www.example.test', 1000, () => now);
    return {
      catalog,
      calls,
      tick: (ms: number) => (now += ms),
      setFail: (v: boolean) => (fail = v),
    };
  }

  it('caches within the TTL and refreshes after it', async () => {
    const { catalog, calls, tick } = setup();
    await catalog.list();
    await catalog.list();
    expect(calls).toHaveLength(1);
    tick(1001);
    await catalog.list();
    expect(calls).toHaveLength(2);
  });

  it('does not send the API key to the public pricing endpoint', async () => {
    const { catalog, calls } = setup();
    await catalog.list();
    expect(calls[0]?.headers.authorization).toBeUndefined();
  });

  it('serves the last good copy when a refresh fails', async () => {
    const { catalog, tick, setFail } = setup();
    await catalog.list();
    setFail(true);
    tick(5000);
    expect((await catalog.list()).length).toBe(SAMPLE_PRICING.data.length);
  });

  it('filters by vendor, type, keyword and billing', async () => {
    const { catalog } = setup();
    expect((await catalog.list({ vendor: 'pixel' })).map((m) => m.model)).toEqual([
      'demo-image-1',
      'kling-demo-video',
      'demo-tts',
      'demo-video-size',
    ]);
    expect((await catalog.list({ type: 'embedding' })).map((m) => m.model)).toEqual(['demo-embed']);
    expect((await catalog.list({ keyword: 'PRO' })).map((m) => m.model)).toEqual(['demo-chat-pro']);
    expect((await catalog.list({ billing: 'per_call' })).map((m) => m.model)).toEqual(['demo-image-1']);
  });

  it('finds models case-insensitively and suggests similar names', async () => {
    const { catalog } = setup();
    expect((await catalog.get('DEMO-CHAT'))?.model).toBe('demo-chat');
    expect(await catalog.get('nope')).toBeUndefined();
    expect(await catalog.suggest('demo-chat-max')).toContain('demo-chat');
  });
});
