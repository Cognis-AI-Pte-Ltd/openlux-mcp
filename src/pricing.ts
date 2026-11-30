import type { OpenLuxClient } from './client.js';
import type { PricingItem, PricingResponse } from './types.js';

/** 1 model_ratio = $2 per 1M tokens (the website shows model_ratio × 2 × route ratio). */
const USD_PER_1M_PER_RATIO = 2;

export type ModelType = 'chat' | 'image' | 'audio_video' | 'embedding' | 'rerank' | 'other';
export const MODEL_TYPES: readonly ModelType[] = ['chat', 'image', 'audio_video', 'embedding', 'rerank', 'other'];

/**
 * per_token: exact USD per 1M tokens.
 * per_call: base price per call/image; some options cost more, the website has the full table.
 * see_website: billed per second / resolution / credit etc.; too many special rules to reproduce here.
 */
export type BillingKind = 'per_token' | 'per_call' | 'see_website';

export interface TokenPrices {
  input: number;
  output: number;
  cacheRead?: number;
  cacheWrite?: number;
  cacheWrite5m?: number;
  cacheWrite1h?: number;
}

export interface PriceRange {
  min: number;
  max: number;
}

export interface ModelPrice {
  model: string;
  vendor?: string;
  type: ModelType;
  description?: string;
  endpoints: string[];
  billing: BillingKind;
  /** Lowest-priced route, the same number the website shows by default. USD per 1M tokens. */
  tokens?: TokenPrices;
  /** Lowest-priced route. USD per call. */
  perCall?: number;
  /** Spread across routes. Present only when routes differ in price. */
  range?: {
    levels: number;
    input?: PriceRange;
    output?: PriceRange;
    perCall?: PriceRange;
  };
  url: string;
}

// Per-call models whose website price uses extra multipliers (per second, per credit, resolution tiers…).
// For these a plain model_price × ratio would be wrong, so they are reported as see_website.
const SPECIAL_PER_CALL_PREFIXES = [
  'aigc-',
  'kling',
  'vidu',
  'grok-imagine',
  'minimax',
  'hailuo',
  's2v-',
  'speech-',
  'doubao-seedance',
  'doubao-seedream-5',
  'pixverse',
  'suno',
  'qwen-image-3',
  'scribe',
  'audio1.0',
  'skywork',
  'eleven',
];

const TYPE_MAP: Record<string, ModelType> = {
  对话: 'chat',
  chat: 'chat',
  图像: 'image',
  image: 'image',
  音视频: 'audio_video',
  检索: 'embedding',
  embedding: 'embedding',
  rerank: 'rerank',
};

export function modelType(item: PricingItem): ModelType {
  const raw = (item.model_type ?? '').trim();
  return TYPE_MAP[raw] ?? TYPE_MAP[raw.toLowerCase()] ?? 'other';
}

function isGeminiOmni(name: string): boolean {
  return name.startsWith('gemini-omni-flash') || (name.startsWith('gemini-omni-') && name.includes('-flash'));
}

function isSpecialPerCall(name: string): boolean {
  const lower = name.toLowerCase();
  return SPECIAL_PER_CALL_PREFIXES.some((p) => lower.startsWith(p));
}

function positive(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n > 0;
}

export function billingKind(item: PricingItem): BillingKind {
  const type = modelType(item);
  if (item.quota_type === 0 && type !== 'audio_video' && !isGeminiOmni(item.model_name) && positive(item.model_ratio)) {
    return 'per_token';
  }
  if (
    item.quota_type === 1 &&
    (type === 'image' || type === 'chat') &&
    !isSpecialPerCall(item.model_name) &&
    positive(item.model_price)
  ) {
    return 'per_call';
  }
  return 'see_website';
}

/** Route ratio for one model on one route: a per-model override (exact name or longest `prefix*`) wins. */
export function effectiveRouteRatio(
  routeRatio: Record<string, number>,
  routeModelRatio: Record<string, Record<string, number>> | undefined,
  route: string,
  model: string,
): number | undefined {
  const overrides = routeModelRatio?.[route];
  if (overrides) {
    if (overrides[model] !== undefined) return overrides[model];
    let bestLen = -1;
    let best: number | undefined;
    for (const [pattern, ratio] of Object.entries(overrides)) {
      if (!pattern.endsWith('*')) continue;
      const prefix = pattern.slice(0, -1);
      if (model.startsWith(prefix) && prefix.length > bestLen) {
        bestLen = prefix.length;
        best = ratio;
      }
    }
    if (best !== undefined) return best;
  }
  return routeRatio[route];
}

/** Distinct route ratios of a model, ascending. Falls back to [1] like the website. */
export function routeRatios(item: PricingItem, resp: PricingResponse): number[] {
  const ratios = new Set<number>();
  for (const route of item.enable_groups ?? []) {
    const r = effectiveRouteRatio(resp.group_ratio ?? {}, resp.group_model_ratio, route, item.model_name);
    if (typeof r === 'number' && Number.isFinite(r) && r >= 0) ratios.add(r);
  }
  if (ratios.size === 0) return [1];
  return [...ratios].sort((a, b) => a - b);
}

/** Drops floating-point noise (0.7999999999999998 → 0.8) while keeping more precision than any display needs. */
export function roundPrice(value: number): number {
  return Number(value.toPrecision(6));
}

function tokenPrices(item: PricingItem, ratio: number): TokenPrices {
  const raw = (item.model_ratio ?? 0) * USD_PER_1M_PER_RATIO * ratio;
  const prices: TokenPrices = { input: roundPrice(raw), output: roundPrice(raw * (item.completion_ratio ?? 1)) };
  if (positive(item.cache_ratio)) prices.cacheRead = roundPrice(raw * item.cache_ratio);
  if (positive(item.cache_creation_ratio)) prices.cacheWrite = roundPrice(raw * item.cache_creation_ratio);
  if (positive(item.cache_creation_5m_ratio)) prices.cacheWrite5m = roundPrice(raw * item.cache_creation_5m_ratio);
  if (positive(item.cache_creation_1h_ratio)) prices.cacheWrite1h = roundPrice(raw * item.cache_creation_1h_ratio);
  return prices;
}

/** Every route name the response mentions anywhere. */
export function allRouteNames(resp: PricingResponse): Set<string> {
  const names = new Set<string>(Object.keys(resp.group_ratio ?? {}));
  for (const k of Object.keys(resp.group_model_ratio ?? {})) names.add(k);
  for (const item of resp.data) for (const g of item.enable_groups ?? []) names.add(g);
  return names;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Builds a matcher for route names as whole tokens, so "Kling-3" matches "the Kling-3 route" but not the
 * product name "Kling-3.0-Turbo". Case-sensitive: some routes differ from public model names only by case
 * ("Gpt-Image-2" vs the model "gpt-image-2"), and sentences about the model must stay.
 */
export function routeMentionMatcher(routes: Iterable<string>): RegExp | undefined {
  const names = [...routes].filter((r) => r.length > 0).sort((a, b) => b.length - a.length);
  if (names.length === 0) return undefined;
  return new RegExp(`(?<![\\w.-])(?:${names.map(escapeRegExp).join('|')})(?![\\w-]|\\.\\d)`);
}

/** Sentences that talk about routes in general ("Azure and OpenAI group support…") are dropped too. */
const ROUTE_TALK = /\bgroups?\b|分组|渠道/i;

/** Drops every sentence that mentions a route name or talks about routes. Descriptions are written by hand and sometimes do. */
export function stripRouteMentions(text: string, matcher: RegExp | undefined): string {
  // A sentence ends at . ! ? ; followed by whitespace or the end (so "3.0" is not split), at a CJK stop, or a newline.
  const sentences = text.match(/.+?(?:[.!?;](?=\s|$)|[。！？；]|\n|$)\s*/gs) ?? [text];
  return sentences
    .filter((s) => !(matcher?.test(s) ?? false) && !ROUTE_TALK.test(s))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

function description(item: PricingItem, routeMatcher: RegExp | undefined): string | undefined {
  const raw = (item.translations?.en?.description || item.description || '').replace(/\s+/g, ' ').trim();
  const text = stripRouteMentions(raw, routeMatcher);
  if (!text) return undefined;
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}

export function modelPageUrl(siteUrl: string, model: string): string {
  return `${siteUrl}/pricing/model/${encodeURIComponent(model)}`;
}

/** Builds the user-facing price record. Route names never leave this function. */
export function priceModel(
  item: PricingItem,
  resp: PricingResponse,
  siteUrl: string,
  vendors: Map<number, string>,
  routeMatcher: RegExp | undefined = routeMentionMatcher(allRouteNames(resp)),
): ModelPrice {
  const billing = billingKind(item);
  const result: ModelPrice = {
    model: item.model_name,
    vendor: item.vendor_id !== undefined ? vendors.get(item.vendor_id) : undefined,
    type: modelType(item),
    description: description(item, routeMatcher),
    endpoints: [...(item.supported_endpoint_types ?? [])],
    billing,
    url: modelPageUrl(siteUrl, item.model_name),
  };
  if (billing === 'see_website') return result;

  const ratios = routeRatios(item, resp);
  const low = ratios[0] ?? 1;
  const high = ratios[ratios.length - 1] ?? low;
  const levels = ratios.length;

  if (billing === 'per_token') {
    result.tokens = tokenPrices(item, low);
    if (levels > 1) {
      const top = tokenPrices(item, high);
      result.range = {
        levels,
        input: { min: result.tokens.input, max: top.input },
        output: { min: result.tokens.output, max: top.output },
      };
    }
  } else {
    const base = item.model_price ?? 0;
    result.perCall = roundPrice(base * low);
    if (levels > 1) result.range = { levels, perCall: { min: roundPrice(base * low), max: roundPrice(base * high) } };
  }
  return result;
}

export interface ModelFilter {
  vendor?: string;
  type?: ModelType;
  keyword?: string;
  billing?: BillingKind;
}

interface Snapshot {
  fetchedAt: number;
  models: ModelPrice[];
  byName: Map<string, ModelPrice>;
}

/** Cached view of the public catalog. Refreshes every `ttlMs`; serves the last good copy if a refresh fails. */
export class PricingCatalog {
  private snapshot?: Snapshot;
  private inflight?: Promise<Snapshot>;

  constructor(
    private readonly client: OpenLuxClient,
    private readonly siteUrl: string,
    private readonly ttlMs = 5 * 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  async load(): Promise<Snapshot> {
    if (this.snapshot && this.now() - this.snapshot.fetchedAt < this.ttlMs) return this.snapshot;
    if (!this.inflight) {
      this.inflight = this.refresh().finally(() => {
        this.inflight = undefined;
      });
    }
    try {
      return await this.inflight;
    } catch (err) {
      if (this.snapshot) return this.snapshot;
      throw err;
    }
  }

  private async refresh(): Promise<Snapshot> {
    const resp = await this.client.getPricing();
    const vendors = new Map<number, string>();
    for (const v of resp.vendors ?? []) vendors.set(v.id, v.name);
    const routeMatcher = routeMentionMatcher(allRouteNames(resp));
    const models: ModelPrice[] = [];
    const byName = new Map<string, ModelPrice>();
    for (const item of resp.data) {
      if (!item || typeof item.model_name !== 'string' || item.model_name === '') continue;
      const price = priceModel(item, resp, this.siteUrl, vendors, routeMatcher);
      models.push(price);
      byName.set(price.model, price);
    }
    this.snapshot = { fetchedAt: this.now(), models, byName };
    return this.snapshot;
  }

  async list(filter: ModelFilter = {}): Promise<ModelPrice[]> {
    const { models } = await this.load();
    const vendor = filter.vendor?.trim().toLowerCase();
    const keyword = filter.keyword?.trim().toLowerCase();
    return models.filter((m) => {
      if (vendor && !(m.vendor ?? '').toLowerCase().includes(vendor)) return false;
      if (filter.type && m.type !== filter.type) return false;
      if (filter.billing && m.billing !== filter.billing) return false;
      if (keyword && !m.model.toLowerCase().includes(keyword) && !(m.description ?? '').toLowerCase().includes(keyword)) {
        return false;
      }
      return true;
    });
  }

  async get(model: string): Promise<ModelPrice | undefined> {
    const { models, byName } = await this.load();
    const name = model.trim();
    const exact = byName.get(name);
    if (exact) return exact;
    const lower = name.toLowerCase();
    return models.find((m) => m.model.toLowerCase() === lower);
  }

  /** Up to `limit` model names that look like `model`, for "did you mean" hints. */
  async suggest(model: string, limit = 8): Promise<string[]> {
    const { models } = await this.load();
    const q = model.trim().toLowerCase();
    if (!q) return [];
    const parts = q.split(/[^a-z0-9.]+/).filter((p) => p.length >= 2);
    const scored = models
      .map((m) => {
        const name = m.model.toLowerCase();
        let score = 0;
        if (name.includes(q) || q.includes(name)) score += 10;
        for (const p of parts) if (name.includes(p)) score += 1;
        return { name: m.model, score };
      })
      .filter((s) => s.score > 0)
      .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
    return scored.slice(0, limit).map((s) => s.name);
  }
}
