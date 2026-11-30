import { toToolError } from '../errors.js';
import { usd } from '../format.js';
import type { ToolRegistrar } from './context.js';

/** OpenLux bills in quota units; 500,000 units = $1. */
export const QUOTA_PER_USD = 500_000;

export const registerGetBalance: ToolRegistrar = (server, { client }) => {
  server.registerTool(
    'get_balance',
    {
      title: 'Check my API key balance',
      description:
        'Show how much of your OpenLux API key (OPENLUX_API_KEY) has been used and how much is left, in USD, plus its expiry. ' +
        'This is the limit of this key, which may be lower than your account balance.',
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: true, idempotentHint: true },
    },
    async () => {
      try {
        const u = await client.getTokenUsage();
        const used = u.total_used / QUOTA_PER_USD;
        const left = u.total_available / QUOTA_PER_USD;
        const granted = u.total_granted / QUOTA_PER_USD;
        const expires = u.expires_at > 0 ? new Date(u.expires_at * 1000).toISOString() : null;
        const lines = [`API key${u.name ? ` "${u.name}"` : ''}`];
        lines.push(`Used: ${usd(used)}`);
        lines.push(u.unlimited_quota ? 'Remaining: no limit on this key (account balance applies)' : `Remaining: ${usd(left)}`);
        if (!u.unlimited_quota) lines.push(`Total limit: ${usd(granted)}`);
        lines.push(`Expires: ${expires ?? 'never'}`);
        if (u.model_limits_enabled) lines.push('This key is restricted to certain models (see list_my_models).');
        lines.push('Note: this is the limit of this API key, not your account wallet balance.');
        return {
          content: [{ type: 'text', text: lines.join('\n') }],
          structuredContent: {
            name: u.name ?? null,
            usedUsd: used,
            remainingUsd: u.unlimited_quota ? null : left,
            limitUsd: u.unlimited_quota ? null : granted,
            unlimited: u.unlimited_quota,
            expiresAt: expires,
            modelRestricted: Boolean(u.model_limits_enabled),
          },
        };
      } catch (err) {
        return toToolError(err);
      }
    },
  );
};
