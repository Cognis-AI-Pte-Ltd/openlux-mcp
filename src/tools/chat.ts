import { z } from 'zod';
import { errorResult, toToolError } from '../errors.js';
import type { ChatCompletionResponse, ChatMessage } from '../types.js';
import type { ToolRegistrar } from './context.js';

const DEFAULT_MAX_TOKENS = 1024;
const MAX_MAX_TOKENS = 8192;
const MAX_MESSAGES = 100;
const MAX_TEXT = 200_000;

function replyText(resp: ChatCompletionResponse): string {
  const content = resp.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part?.text === 'string' ? part.text : ''))
      .filter(Boolean)
      .join('');
  }
  return '';
}

export const registerChat: ToolRegistrar = (server, { client }) => {
  server.registerTool(
    'chat',
    {
      title: 'Call a model on OpenLux',
      description:
        'Send a prompt to any OpenLux model using your own API key (OPENLUX_API_KEY) and get the reply. Non-streaming. ' +
        'This is billed to your OpenLux balance like any other API call. Provide either "prompt" or "messages".',
      inputSchema: {
        model: z.string().min(1).max(200).describe('Model ID, e.g. "claude-opus-5-5" (see list_my_models)'),
        prompt: z.string().min(1).max(MAX_TEXT).optional().describe('A single user message'),
        messages: z
          .array(
            z.object({
              role: z.enum(['system', 'user', 'assistant']),
              content: z.string().max(MAX_TEXT),
            }),
          )
          .min(1)
          .max(MAX_MESSAGES)
          .optional()
          .describe('Full conversation, used instead of "prompt"'),
        system: z.string().max(MAX_TEXT).optional().describe('Optional system prompt'),
        max_tokens: z
          .number()
          .int()
          .min(1)
          .max(MAX_MAX_TOKENS)
          .optional()
          .describe(`Maximum tokens in the reply (default ${DEFAULT_MAX_TOKENS})`),
        temperature: z.number().min(0).max(2).optional().describe('Sampling temperature'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async ({ model, prompt, messages, system, max_tokens, temperature }) => {
      if ((prompt === undefined) === (messages === undefined)) {
        return errorResult('Provide exactly one of "prompt" or "messages".');
      }
      const conversation: ChatMessage[] = [];
      if (system) conversation.push({ role: 'system', content: system });
      if (prompt !== undefined) conversation.push({ role: 'user', content: prompt });
      else conversation.push(...(messages ?? []));

      try {
        const resp = await client.chatCompletion({
          model,
          messages: conversation,
          max_tokens: max_tokens ?? DEFAULT_MAX_TOKENS,
          ...(temperature !== undefined ? { temperature } : {}),
          stream: false,
        });
        const text = replyText(resp);
        const finish = resp.choices?.[0]?.finish_reason ?? undefined;
        const usage = resp.usage ?? {};
        const footer = [
          `model: ${resp.model ?? model}`,
          usage.prompt_tokens !== undefined ? `input tokens: ${usage.prompt_tokens}` : undefined,
          usage.completion_tokens !== undefined ? `output tokens: ${usage.completion_tokens}` : undefined,
          finish ? `finish: ${finish}` : undefined,
        ]
          .filter(Boolean)
          .join(', ');
        return {
          content: [{ type: 'text', text: `${text || '(empty reply)'}\n\n---\n${footer}` }],
          structuredContent: {
            model: resp.model ?? model,
            reply: text,
            finishReason: finish ?? null,
            usage: {
              inputTokens: usage.prompt_tokens ?? null,
              outputTokens: usage.completion_tokens ?? null,
              totalTokens: usage.total_tokens ?? null,
            },
          },
        };
      } catch (err) {
        return toToolError(err);
      }
    },
  );
};
