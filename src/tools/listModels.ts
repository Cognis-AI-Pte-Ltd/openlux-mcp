import { z } from 'zod';
import { toToolError } from '../errors.js';
import { modelLine } from '../format.js';
import { MODEL_TYPES, type BillingKind, type ModelType } from '../pricing.js';
import type { ToolRegistrar } from './context.js';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

export const registerListModels: ToolRegistrar = (server, { catalog }) => {
  server.registerTool(
    'list_models',
    {
      title: 'List OpenLux models and prices',
      description:
        'List the models currently sold on OpenLux with their prices. Token-billed models show USD per 1M input/output tokens ' +
        'at the lowest-priced route; per-call models show a starting price; video/audio models with special billing link to the ' +
        'website. Filter by vendor (e.g. "Anthropic", "OpenAI", "Google"), type, or keyword. No API key needed.',
      inputSchema: {
        vendor: z.string().max(64).optional().describe('Vendor name or part of it, case-insensitive, e.g. "anthropic"'),
        type: z.enum(MODEL_TYPES as [ModelType, ...ModelType[]]).optional().describe('Model type'),
        keyword: z.string().max(100).optional().describe('Text to look for in the model name or description'),
        billing: z
          .enum(['per_token', 'per_call', 'see_website'])
          .optional()
          .describe('Only models billed this way'),
        limit: z.number().int().min(1).max(MAX_LIMIT).optional().describe(`Maximum models to return (default ${DEFAULT_LIMIT})`),
      },
      annotations: { readOnlyHint: true, openWorldHint: true, idempotentHint: true },
    },
    async ({ vendor, type, keyword, billing, limit }) => {
      try {
        const all = await catalog.list({ vendor, type, keyword, billing: billing as BillingKind | undefined });
        const shown = all.slice(0, limit ?? DEFAULT_LIMIT);
        if (shown.length === 0) {
          return { content: [{ type: 'text', text: 'No models match these filters.' }] };
        }
        const header =
          `${all.length} model(s) found${shown.length < all.length ? `, showing the first ${shown.length}` : ''}. ` +
          'Prices are USD at the lowest-priced route; use get_model_pricing for cache prices and the full range.';
        const text = [header, '', ...shown.map(modelLine)].join('\n');
        return {
          content: [{ type: 'text', text }],
          structuredContent: { total: all.length, models: shown },
        };
      } catch (err) {
        return toToolError(err);
      }
    },
  );
};
