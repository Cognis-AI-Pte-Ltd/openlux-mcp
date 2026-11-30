import { z } from 'zod';
import { errorResult, toToolError } from '../errors.js';
import type { ModelPrice } from '../pricing.js';
import type { ToolRegistrar } from './context.js';

export const SETUP_TARGETS = ['claude-code', 'codex', 'cline', 'openai-compatible', 'anthropic-compatible'] as const;
export type SetupTarget = (typeof SETUP_TARGETS)[number];

/** Placeholder only. The key this server runs with is never put into the guide. */
export const KEY_PLACEHOLDER = 'sk-your-openlux-key';

/** API format each target speaks, as named in the catalog's supported_endpoint_types. */
const FORMAT: Record<SetupTarget, string> = {
  'claude-code': 'anthropic',
  codex: 'openai-response',
  cline: 'openai',
  'openai-compatible': 'openai',
  'anthropic-compatible': 'anthropic',
};

const LABEL: Record<SetupTarget, string> = {
  'claude-code': 'Claude Code',
  codex: 'Codex CLI',
  cline: 'Cline',
  'openai-compatible': 'OpenAI-compatible tools and SDKs',
  'anthropic-compatible': 'Anthropic SDKs and tools',
};

/** Preferred Codex default when the user does not name a model; falls back to any model with the Responses API. */
const CODEX_PREFS = ['gpt-6-astra', 'gpt-5.5', 'gpt-5.2-codex', 'gpt-5.2', 'gpt-5'];
const MAX_LISTED = 12;

/** Claude Code rejects model names it does not know, so only Claude models work there. */
const isClaude = (model: string) => /^claude/i.test(model);

export function fits(target: SetupTarget, m: ModelPrice): boolean {
  if (m.type !== 'chat' || !m.endpoints.includes(FORMAT[target])) return false;
  return target !== 'claude-code' || isClaude(m.model);
}

interface FileSnippet {
  path: string;
  language: 'json' | 'toml' | 'bash' | 'python';
  content: string;
}

interface Guide {
  steps: string[];
  files: FileSnippet[];
  notes: string[];
}

const json = (v: unknown) => JSON.stringify(v, null, 2);

export function buildGuide(target: SetupTarget, baseUrl: string, siteUrl: string, model: string | undefined): Guide {
  const v1 = `${baseUrl}/v1`;
  const keyStep = `Create an API key at ${siteUrl}/console/token and use it in place of ${KEY_PLACEHOLDER}.`;
  const m = model ?? 'MODEL_NAME';

  switch (target) {
    case 'claude-code': {
      const settings: Record<string, unknown> = {
        env: {
          ANTHROPIC_BASE_URL: baseUrl,
          ANTHROPIC_AUTH_TOKEN: KEY_PLACEHOLDER,
          API_TIMEOUT_MS: '3000000',
          CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
        },
      };
      if (model) settings.model = model;
      return {
        steps: [
          keyStep,
          'Merge this into ~/.claude/settings.json (on Windows %USERPROFILE%\\.claude\\settings.json), keeping your other settings.',
          'Remove ANTHROPIC_API_KEY from that file and from your shell if it is set: next to ANTHROPIC_AUTH_TOKEN the two conflict. ' +
            'ANTHROPIC_* variables exported in your shell override settings.json.',
          'Start claude and run /status: it should show the OpenLux base URL. If a fresh install still asks you to log in, ' +
            'add "hasCompletedOnboarding": true to ~/.claude.json.',
        ],
        files: [{ path: '~/.claude/settings.json', language: 'json', content: json(settings) }],
        notes: [
          'Claude Code only accepts Claude model names. To use models from other vendors, set up Cline or an OpenAI-compatible tool instead.',
        ],
      };
    }
    case 'codex': {
      const toml = [
        `model = "${m}"`,
        'model_provider = "openlux"',
        '',
        '[model_providers.openlux]',
        'name = "OpenLux"',
        `base_url = "${v1}"`,
        'wire_api = "responses"',
        'requires_openai_auth = true',
      ].join('\n');
      return {
        steps: [
          keyStep,
          'Put the provider in ~/.codex/config.toml (on Windows %USERPROFILE%\\.codex\\config.toml), keeping your other settings.',
          'Put the key in ~/.codex/auth.json. This replaces a ChatGPT login stored there, so back the file up first if you use one.',
          'Run codex.',
        ],
        files: [
          { path: '~/.codex/config.toml', language: 'toml', content: toml },
          { path: '~/.codex/auth.json', language: 'json', content: json({ auth_mode: 'apikey', OPENAI_API_KEY: KEY_PLACEHOLDER }) },
        ],
        notes: ['Codex talks the OpenAI Responses API, so it needs a model whose API formats include openai-response.'],
      };
    }
    case 'cline':
      return {
        steps: [
          keyStep,
          'In VS Code open Cline → Settings, and set API Provider to "OpenAI Compatible".',
          `Base URL: ${v1}`,
          `API Key: ${KEY_PLACEHOLDER}`,
          `Model ID: ${m}`,
          'Save, then send a message in Cline to check it works.',
        ],
        files: [],
        notes: ['Any chat model with the openai API format works here, including Claude, Gemini, DeepSeek and Qwen models.'],
      };
    case 'openai-compatible':
      return {
        steps: [
          keyStep,
          `Base URL: ${v1} (most tools also read OPENAI_BASE_URL and OPENAI_API_KEY).`,
          'The key goes in the Authorization: Bearer header, as with OpenAI.',
        ],
        files: [
          {
            path: 'curl',
            language: 'bash',
            content: [
              `curl ${v1}/chat/completions \\`,
              `  -H "Authorization: Bearer ${KEY_PLACEHOLDER}" \\`,
              '  -H "Content-Type: application/json" \\',
              `  -d '{"model": "${m}", "messages": [{"role": "user", "content": "Hello"}]}'`,
            ].join('\n'),
          },
          {
            path: 'python (pip install openai)',
            language: 'python',
            content: [
              'from openai import OpenAI',
              '',
              `client = OpenAI(base_url="${v1}", api_key="${KEY_PLACEHOLDER}")`,
              `reply = client.chat.completions.create(model="${m}", messages=[{"role": "user", "content": "Hello"}])`,
              'print(reply.choices[0].message.content)',
            ].join('\n'),
          },
        ],
        notes: ['Models whose API formats include openai-response also work with the Responses API at the same base URL.'],
      };
    case 'anthropic-compatible':
      return {
        steps: [
          keyStep,
          `Base URL: ${baseUrl} (without /v1: the SDK adds /v1/messages). Tools that read ANTHROPIC_BASE_URL can use it directly.`,
          'The key works in either the x-api-key header or Authorization: Bearer.',
        ],
        files: [
          {
            path: 'python (pip install anthropic)',
            language: 'python',
            content: [
              'import anthropic',
              '',
              `client = anthropic.Anthropic(base_url="${baseUrl}", api_key="${KEY_PLACEHOLDER}")`,
              `reply = client.messages.create(model="${m}", max_tokens=1024, messages=[{"role": "user", "content": "Hello"}])`,
              'print(reply.content[0].text)',
            ].join('\n'),
          },
        ],
        notes: ['Needs a model whose API formats include anthropic.'],
      };
  }
}

function pickCodexDefault(models: ModelPrice[]): string | undefined {
  const usable = models.filter((m) => fits('codex', m));
  for (const p of CODEX_PREFS) if (usable.some((m) => m.model === p)) return p;
  return usable[0]?.model;
}

export const registerGetSetupGuide: ToolRegistrar = (server, { catalog, config }) => {
  server.registerTool(
    'get_setup_guide',
    {
      title: 'Set up OpenLux in a coding tool or SDK',
      description:
        'Step-by-step setup for using OpenLux as the model provider in Claude Code, Codex CLI, Cline, or any OpenAI- or ' +
        'Anthropic-compatible tool or SDK: the config file contents, where they go, and which models work there. ' +
        'Checks that the chosen model supports the API format the tool needs. Returns a key placeholder, never a real key. No API key needed.',
      inputSchema: {
        tool: z.enum(SETUP_TARGETS).describe('Which tool or SDK to set up'),
        model: z.string().min(1).max(200).optional().describe('Model to use, e.g. "claude-sonnet-5" (optional)'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true, idempotentHint: true },
    },
    async ({ tool, model }) => {
      try {
        let chosen = model?.trim();
        let usable: string[] = [];
        let catalogNote: string | undefined;
        try {
          if (chosen) {
            const found = await catalog.get(chosen);
            if (!found) {
              const similar = await catalog.suggest(chosen);
              return errorResult(
                `Model "${chosen}" is not sold on OpenLux.${similar.length ? ` Did you mean: ${similar.join(', ')}?` : ''}`,
              );
            }
            if (!fits(tool, found)) {
              const why =
                tool === 'claude-code' && !isClaude(found.model)
                  ? 'Claude Code only accepts Claude model names.'
                  : `${LABEL[tool]} needs the ${FORMAT[tool]} API format; ${found.model} supports ${found.endpoints.join(', ') || 'none listed'}.`;
              const others = SETUP_TARGETS.filter((t) => t !== tool && fits(t, found));
              return errorResult(
                `${found.model} cannot be used with ${LABEL[tool]}. ${why}` +
                  (others.length ? ` It works with: ${others.join(', ')}.` : ''),
              );
            }
            chosen = found.model;
          }
          const all = await catalog.list({ type: 'chat' });
          if (!chosen && tool === 'codex') chosen = pickCodexDefault(all);
          usable = all.filter((m) => fits(tool, m)).map((m) => m.model);
        } catch {
          catalogNote = 'Could not load the model catalog just now, so the model was not checked.';
        }

        const guide = buildGuide(tool, config.baseUrl, config.siteUrl, chosen);
        const lines = [`Use OpenLux in ${LABEL[tool]}${chosen ? ` with ${chosen}` : ''}`, ''];
        guide.steps.forEach((s, i) => lines.push(`${i + 1}. ${s}`));
        for (const f of guide.files) lines.push('', `${f.path}:`, '```' + f.language, f.content, '```');
        if (guide.notes.length || catalogNote) lines.push('', ...guide.notes, ...(catalogNote ? [catalogNote] : []));
        if (usable.length) {
          const shown = usable.slice(0, MAX_LISTED);
          lines.push(
            '',
            `${usable.length} model(s) work with ${LABEL[tool]}` +
              `${usable.length > shown.length ? `, for example` : ''}: ${shown.join(', ')}.` +
              ' Use list_models or get_model_pricing for prices.',
          );
        }

        return {
          content: [{ type: 'text', text: lines.join('\n') }],
          structuredContent: {
            tool,
            apiFormat: FORMAT[tool],
            baseUrl: tool === 'anthropic-compatible' || tool === 'claude-code' ? config.baseUrl : `${config.baseUrl}/v1`,
            model: chosen ?? null,
            steps: guide.steps,
            files: guide.files,
            notes: guide.notes,
            compatibleModels: usable,
          },
        };
      } catch (err) {
        return toToolError(err);
      }
    },
  );
};
