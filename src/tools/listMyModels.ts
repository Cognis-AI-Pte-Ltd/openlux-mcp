import { toToolError } from '../errors.js';
import type { ToolRegistrar } from './context.js';

export const registerListMyModels: ToolRegistrar = (server, { client }) => {
  server.registerTool(
    'list_my_models',
    {
      title: 'List models my API key can use',
      description:
        'List the model IDs your OpenLux API key (OPENLUX_API_KEY) is allowed to call. Use these IDs with the chat tool ' +
        'or in any OpenAI / Anthropic compatible client.',
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: true, idempotentHint: true },
    },
    async () => {
      try {
        const models = await client.listMyModels();
        if (models.length === 0) {
          return { content: [{ type: 'text', text: 'Your API key cannot call any model right now.' }] };
        }
        const ids = models.map((m) => m.id).sort((a, b) => a.localeCompare(b));
        const text = [`Your API key can call ${ids.length} model(s):`, '', ...ids.map((id) => `- ${id}`)].join('\n');
        return {
          content: [{ type: 'text', text }],
          structuredContent: {
            total: ids.length,
            models: models.map((m) => ({ id: m.id, type: m.model_type, endpoints: m.supported_endpoint_types ?? [] })),
          },
        };
      } catch (err) {
        return toToolError(err);
      }
    },
  );
};
