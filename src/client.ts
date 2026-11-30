import type { Config } from './config.js';
import { noKeyMessage, OpenLuxError } from './errors.js';
import type {
  ApiModel,
  ChatCompletionRequest,
  UsageLogPage,
  ChatCompletionResponse,
  PricingResponse,
  TokenUsage,
} from './types.js';
import { NAME, VERSION } from './version.js';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

interface RequestOptions {
  /** Send the user's key as `Authorization: Bearer`. Never sent as x-api-key, which changes the response format. */
  auth?: boolean;
  body?: unknown;
  /** Query string parameters. Never echoed into error messages (the usage log endpoint takes the key here). */
  query?: Record<string, string>;
  timeoutMs?: number;
  maxBytes?: number;
}

const DEFAULT_MAX_BYTES = 8 * 1024 * 1024;
const PRICING_MAX_BYTES = 32 * 1024 * 1024;

/** Thin client for the public OpenLux API. */
export class OpenLuxClient {
  constructor(
    readonly config: Config,
    private readonly fetchImpl: FetchLike = (input, init) => globalThis.fetch(input, init),
  ) {}

  get hasKey(): boolean {
    return this.config.apiKey !== undefined;
  }

  /** Public catalog with prices. Same endpoint the website's pricing page uses. */
  async getPricing(): Promise<PricingResponse> {
    const resp = await this.request<PricingResponse>('GET', '/api/pricing_new', { maxBytes: PRICING_MAX_BYTES });
    if (resp.success === false) {
      throw new OpenLuxError('http', `Pricing request failed: ${resp.message || 'unknown error'}`);
    }
    if (!Array.isArray(resp.data)) {
      throw new OpenLuxError('bad_response', 'Pricing response has no model list');
    }
    return resp;
  }

  /** Models the configured key can call. */
  async listMyModels(): Promise<ApiModel[]> {
    const resp = await this.withKeyCheck(() =>
      this.request<{ data?: ApiModel[] }>('GET', '/v1/models', { auth: true }),
    );
    if (!Array.isArray(resp.data)) {
      throw new OpenLuxError('bad_response', 'Model list response has no data');
    }
    return resp.data;
  }

  /** Quota of the configured key (works even when the quota is used up). */
  async getTokenUsage(): Promise<TokenUsage> {
    const resp = await this.request<{ success?: boolean; message?: string; data?: TokenUsage }>(
      'GET',
      '/api/usage/token/',
      { auth: true },
    );
    if (resp.success === false || !resp.data) {
      throw new OpenLuxError('invalid_key', `The API key was rejected: ${resp.message || 'unknown error'}`);
    }
    return resp.data;
  }

  /**
   * One page of the key's own request log, newest first. This endpoint only accepts the key as the `key`
   * query parameter (a Bearer header is ignored), so the key travels in the URL, over HTTPS only.
   */
  async getUsageLogs(params: { start: number; end: number; page: number; pageSize: number }): Promise<UsageLogPage> {
    if (!this.config.apiKey) throw new OpenLuxError('no_key', noKeyMessage(this.config.siteUrl));
    const resp = await this.request<{ success?: boolean; message?: string; data?: UsageLogPage }>('GET', '/api/log/token', {
      query: {
        key: this.config.apiKey,
        start_timestamp: String(params.start),
        end_timestamp: String(params.end),
        page: String(params.page),
        page_size: String(params.pageSize),
      },
    });
    if (resp.success === false || !resp.data) {
      if (/record not found/i.test(resp.message ?? '')) {
        throw new OpenLuxError(
          'invalid_key',
          `The API key is invalid. Check OPENLUX_API_KEY or create a new key at ${this.config.siteUrl}/console/token`,
        );
      }
      throw new OpenLuxError('http', `Usage log request failed: ${resp.message || 'unknown error'}`);
    }
    if (!Array.isArray(resp.data.items)) resp.data.items = [];
    return resp.data;
  }

  async chatCompletion(body: ChatCompletionRequest): Promise<ChatCompletionResponse> {
    return this.withKeyCheck(() =>
      this.request<ChatCompletionResponse>('POST', '/v1/chat/completions', {
        auth: true,
        body,
        timeoutMs: this.config.chatTimeoutMs,
      }),
    );
  }

  /**
   * On HTTP 401, asks /api/usage/token/ whether the key exists, so the user learns whether the key is
   * wrong or just out of quota / expired / disabled.
   */
  private async withKeyCheck<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (!(err instanceof OpenLuxError) || err.status !== 401) throw err;
      let exists: boolean;
      try {
        await this.getTokenUsage();
        exists = true;
      } catch {
        exists = false;
      }
      if (exists) {
        throw new OpenLuxError(
          'key_unusable',
          `The API key exists but cannot be used right now (quota used up, expired or disabled). Check it at ${this.config.siteUrl}/console/token`,
          401,
        );
      }
      throw new OpenLuxError(
        'invalid_key',
        `The API key is invalid. Check OPENLUX_API_KEY or create a new key at ${this.config.siteUrl}/console/token`,
        401,
      );
    }
  }

  private async request<T>(method: 'GET' | 'POST', path: string, opts: RequestOptions = {}): Promise<T> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'User-Agent': `${NAME}/${VERSION}`,
    };
    if (opts.auth) {
      if (!this.config.apiKey) throw new OpenLuxError('no_key', noKeyMessage(this.config.siteUrl));
      headers.Authorization = `Bearer ${this.config.apiKey}`;
    }
    let payload: string | undefined;
    if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(opts.body);
    }

    const timeoutMs = opts.timeoutMs ?? this.config.timeoutMs;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let resp: Response;
    let text: string;
    try {
      const qs = opts.query ? `?${new URLSearchParams(opts.query).toString()}` : '';
      resp = await this.fetchImpl(this.config.baseUrl + path + qs, {
        method,
        headers,
        body: payload,
        signal: controller.signal,
        redirect: 'error',
      });
      text = await readLimited(resp, opts.maxBytes ?? DEFAULT_MAX_BYTES);
    } catch (err) {
      if (err instanceof OpenLuxError) throw err;
      if (controller.signal.aborted) {
        throw new OpenLuxError('timeout', `Request to ${path} timed out after ${Math.round(timeoutMs / 1000)}s`);
      }
      const reason = err instanceof Error ? (err.cause instanceof Error ? err.cause.message : err.message) : String(err);
      const safe = this.config.apiKey ? reason.split(this.config.apiKey).join('***') : reason;
      throw new OpenLuxError('network', `Could not reach ${this.config.baseUrl}: ${safe}`);
    } finally {
      clearTimeout(timer);
    }

    if (!resp.ok) {
      const detail = errorMessage(text);
      throw new OpenLuxError('http', `HTTP ${resp.status}${detail ? `: ${detail}` : ''}`, resp.status);
    }
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new OpenLuxError('bad_response', `Response from ${path} is not valid JSON`);
    }
  }
}

async function readLimited(resp: Response, maxBytes: number): Promise<string> {
  const declared = Number(resp.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new OpenLuxError('bad_response', `Response is too large (${declared} bytes)`);
  }
  if (!resp.body) return '';
  const reader = resp.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new OpenLuxError('bad_response', `Response is larger than ${maxBytes} bytes`);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Pulls a readable message out of an error body: {error:{message}}, {error:"..."} or {message}. */
export function errorMessage(body: string): string {
  try {
    const v = JSON.parse(body) as { message?: unknown; error?: unknown };
    if (v.error && typeof v.error === 'object' && typeof (v.error as { message?: unknown }).message === 'string') {
      return (v.error as { message: string }).message;
    }
    if (typeof v.error === 'string') return v.error;
    if (typeof v.message === 'string') return v.message;
  } catch {
    // not JSON
  }
  const s = body.trim();
  return s.length > 200 ? `${s.slice(0, 200)}…` : s;
}
