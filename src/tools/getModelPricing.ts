import { z } from 'zod';
import { errorResult, toToolError } from '../errors.js';
import { modelDetail } from '../format.js';
import type { ToolRegistrar } from './context.js';

export const registerGetModelPricing: ToolRegistrar = (server, { catalog }) => {
  server.registerTool(
    'get_model_pricing',
    {
      title: 'Get the price of one OpenLux model',
      description:
        'Get detailed OpenLux pricing for one model: input, output and cache prices (USD per 1M tokens) at the lowest-priced route, ' +
        'the price range across routes, supported API formats and a link to the model page. No API key needed.',
      inputSchema: {
        model: z.string().min(1).max(200).describe('Exact model name, e.g. "claude-opus-5-5" (use list_models to find names)'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true, idempotentHint: true },
    },
    async ({ model }) => {
      try {
        const found = await catalog.get(model);
        if (!found) {
          const similar = await catalog.suggest(model);
          const hint = similar.length ? ` Did you mean: ${similar.join(', ')}?` : ' Use list_models to browse available models.';
          return errorResult(`Model "${model}" is not sold on OpenLux.${hint}`);
        }
        return {
          content: [{ type: 'text', text: modelDetail(found) }],
          structuredContent: { ...found },
        };
      } catch (err) {
        return toToolError(err);
      }
    },
  );
};
