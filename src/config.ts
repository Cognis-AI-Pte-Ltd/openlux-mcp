export const DEFAULT_BASE_URL = 'https://api.openlux.ai';
export const DEFAULT_SITE_URL = 'https://www.openlux.ai';

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_CHAT_TIMEOUT_MS = 120_000;
const MIN_TIMEOUT_MS = 1_000;
const MAX_TIMEOUT_MS = 600_000;

export interface Config {
  /** User's OpenLux API key. Only ever read from the environment, never from tool arguments. */
  apiKey?: string;
  /** API origin, e.g. https://api.openlux.ai (no trailing slash). */
  baseUrl: string;
  /** Website origin used for links to model pages and the token console. */
  siteUrl: string;
  /** Timeout for catalog / account requests. */
  timeoutMs: number;
  /** Timeout for chat completions, which can take much longer. */
  chatTimeoutMs: number;
}

export class ConfigError extends Error {
  override name = 'ConfigError';
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/** Validates an origin: https only (http allowed for localhost), no credentials, path kept, no query or hash. */
export function normalizeUrl(envName: string, raw: string): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new ConfigError(`${envName} is not a valid URL`);
  }
  const isLocal = LOCAL_HOSTS.has(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLocal)) {
    throw new ConfigError(`${envName} must use https:// (http:// is only allowed for localhost)`);
  }
  if (url.username || url.password) {
    throw new ConfigError(`${envName} must not contain a username or password`);
  }
  if (url.search || url.hash) {
    throw new ConfigError(`${envName} must not contain a query string or fragment`);
  }
  return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
}

function parseTimeout(envName: string, raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < MIN_TIMEOUT_MS || value > MAX_TIMEOUT_MS) {
    throw new ConfigError(`${envName} must be a number of milliseconds between ${MIN_TIMEOUT_MS} and ${MAX_TIMEOUT_MS}`);
  }
  return Math.floor(value);
}

/** Accepts "sk-xxx", "xxx" or a pasted "Bearer sk-xxx". Returns undefined when unset. */
export function normalizeApiKey(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const key = raw.trim().replace(/^Bearer\s+/i, '').trim();
  return key === '' ? undefined : key;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    apiKey: normalizeApiKey(env.OPENLUX_API_KEY),
    baseUrl: normalizeUrl('OPENLUX_BASE_URL', env.OPENLUX_BASE_URL?.trim() || DEFAULT_BASE_URL),
    siteUrl: normalizeUrl('OPENLUX_SITE_URL', env.OPENLUX_SITE_URL?.trim() || DEFAULT_SITE_URL),
    timeoutMs: parseTimeout('OPENLUX_TIMEOUT_MS', env.OPENLUX_TIMEOUT_MS, DEFAULT_TIMEOUT_MS),
    chatTimeoutMs: parseTimeout('OPENLUX_CHAT_TIMEOUT_MS', env.OPENLUX_CHAT_TIMEOUT_MS, DEFAULT_CHAT_TIMEOUT_MS),
  };
}
