import { z } from 'zod';
import { toToolError } from '../errors.js';
import { usd } from '../format.js';
import type { ModelPrice } from '../pricing.js';
import type { ToolRegistrar } from './context.js';

const MAX_MODELS = 10;
const MAX_TOKENS = 1e9;
const MAX_REQUESTS = 1e7;

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  requests: number;
}

export interface Estimate {
  model: string;
  billing: ModelPrice['billing'];
  /** Cost at the lowest-priced route. Absent for special billing. */
  costUsd?: number;
  /** Cost at the highest-priced route, when routes differ. */
  maxCostUsd?: number;
  /** per_call prices are starting prices; larger sizes or higher quality cost more. */
  startingPrice?: boolean;
  url: string;
}

/** Same linear formula the website uses; every route price is the lowest one times a route factor. */
export function estimate(m: ModelPrice, u: Usage): Estimate {
  const base: Estimate = { model: m.model, billing: m.billing, url: m.url };
  if (m.billing === 'per_token' && m.tokens) {
    const cached = Math.min(u.cachedInputTokens, u.inputTokens);
    const perRequest =
      ((u.inputTokens - cached) * m.tokens.input + cached * (m.tokens.cacheRead ?? m.tokens.input) + u.outputTokens * m.tokens.output) /
      1e6;
    const cost = perRequest * u.requests;
    const out: Estimate = { ...base, costUsd: cost };
    const r = m.range;
    if (r?.input && r.output) {
      const factor = m.tokens.input > 0 ? r.input.max / r.input.min : m.tokens.output > 0 ? r.output.max / r.output.min : 1;
      if (Number.isFinite(factor) && factor > 1) out.maxCostUsd = cost * factor;
    }
    return out;
  }
  if (m.billing === 'per_call' && m.perCall !== undefined) {
    const out: Estimate = { ...base, costUsd: m.perCall * u.requests, startingPrice: true };
    const top = m.range?.perCall?.max;
    if (top !== undefined && top > m.perCall) out.maxCostUsd = top * u.requests;
    return out;
  }
  return base;
}

const tokens = (n: number) => n.toLocaleString('en-US');

function line(e: Estimate): string {
  if (e.costUsd === undefined) return `- ${e.model}: special billing (per second, resolution or credit), see ${e.url}`;
  const range = e.maxCostUsd !== undefined ? ` (up to ${usd(e.maxCostUsd)} on pricier routes)` : '';
  const from = e.startingPrice ? 'from ' : '';
  return `- ${e.model}: ${from}${usd(e.costUsd)}${range}`;
}

export const registerEstimateCost: ToolRegistrar = (server, { catalog }) => {
  server.registerTool(
    'estimate_cost',
    {
      title: 'Estimate and compare the cost of a workload',
      description:
        'Estimate what a workload costs on OpenLux for one or more models, cheapest first: give token counts (and how many ' +
        'requests), get the USD cost at the lowest-priced route and the most it can cost on pricier routes. ' +
        'Per-call models use the call count. No API key needed.',
      inputSchema: {
        models: z
          .array(z.string().min(1).max(200))
          .min(1)
          .max(MAX_MODELS)
          .describe(`Model names to compare, e.g. ["claude-sonnet-5", "gpt-5.5"] (up to ${MAX_MODELS})`),
        input_tokens: z.number().int().min(0).max(MAX_TOKENS).optional().describe('Input (prompt) tokens per request (default 0)'),
        output_tokens: z.number().int().min(0).max(MAX_TOKENS).optional().describe('Output tokens per request (default 0)'),
        cached_input_tokens: z
          .number()
          .int()
          .min(0)
          .max(MAX_TOKENS)
          .optional()
          .describe('How many of the input tokens are read from the prompt cache (default 0)'),
        requests: z.number().int().min(1).max(MAX_REQUESTS).optional().describe('Number of requests (default 1)'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true, idempotentHint: true },
    },
    async ({ models, input_tokens = 0, output_tokens = 0, cached_input_tokens = 0, requests = 1 }) => {
      try {
        const usage: Usage = { inputTokens: input_tokens, outputTokens: output_tokens, cachedInputTokens: cached_input_tokens, requests };
        const estimates: Estimate[] = [];
        const notFound: { model: string; suggestions: string[] }[] = [];
        for (const name of [...new Set(models.map((m) => m.trim()))]) {
          const m = await catalog.get(name);
          if (m) estimates.push(estimate(m, usage));
          else notFound.push({ model: name, suggestions: await catalog.suggest(name, 3) });
        }
        estimates.sort((a, b) => (a.costUsd ?? Infinity) - (b.costUsd ?? Infinity));

        const cached = Math.min(cached_input_tokens, input_tokens);
        const lines = [
          `Estimated cost for ${tokens(requests)} request(s) of ${tokens(input_tokens)} input` +
            `${cached ? ` (${tokens(cached)} cached)` : ''} / ${tokens(output_tokens)} output tokens, cheapest first:`,
          ...estimates.map(line),
        ];
        for (const n of notFound) {
          lines.push(`- ${n.model}: not sold on OpenLux${n.suggestions.length ? ` (did you mean ${n.suggestions.join(', ')}?)` : ''}`);
        }
        lines.push(
          '',
          'Prices are the lowest-priced route; what you pay depends on the route group of your API key. ' +
            'Cache writes and per-request extras (search, tools) are not included.',
        );

        return {
          content: [{ type: 'text', text: lines.join('\n') }],
          structuredContent: {
            usage: { inputTokens: input_tokens, outputTokens: output_tokens, cachedInputTokens: cached, requests },
            estimates,
            notFound,
          },
        };
      } catch (err) {
        return toToolError(err);
      }
    },
  );
};
