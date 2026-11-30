import { z } from 'zod';
import { toToolError } from '../errors.js';
import { usd } from '../format.js';
import type { UsageLogItem } from '../types.js';
import type { ToolRegistrar } from './context.js';
import { QUOTA_PER_USD } from './getBalance.js';

const DEFAULT_HOURS = 24;
const MAX_HOURS = 24 * 30;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const PAGE_SIZE = 200;
/** Upper bound on records read per call (5 requests), to stay well inside the API rate limit. */
const MAX_RECORDS = 1000;

const LOG_BILLED = 2;
const LOG_FAILED = 5;
const LOG_REFUND = 6;

export type UsageStatus = 'billed' | 'failed' | 'refund';

/** The only fields that leave this server. Built field by field; nothing from the raw log is passed through. */
export interface UsageRecord {
  time: string;
  model: string;
  status: UsageStatus;
  inputTokens: number;
  outputTokens: number;
  cachedTokens?: number;
  costUsd: number;
  stream: boolean;
  durationSec: number;
  requestId?: string;
}

interface ModelSummary {
  model: string;
  requests: number;
  failed: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

function statusOf(type: number): UsageStatus | undefined {
  if (type === LOG_BILLED) return 'billed';
  if (type === LOG_FAILED) return 'failed';
  if (type === LOG_REFUND) return 'refund';
  return undefined;
}

/** Reads request_id and cache_tokens from the `other` JSON; everything else in it is ignored. */
function extras(other: string | undefined): { requestId?: string; cachedTokens?: number } {
  if (!other) return {};
  try {
    const o = JSON.parse(other) as { request_id?: unknown; cache_tokens?: unknown };
    const out: { requestId?: string; cachedTokens?: number } = {};
    if (typeof o.request_id === 'string' && /^[\w.:-]{1,128}$/.test(o.request_id)) out.requestId = o.request_id;
    if (typeof o.cache_tokens === 'number' && o.cache_tokens > 0) out.cachedTokens = o.cache_tokens;
    return out;
  } catch {
    return {};
  }
}

export function toRecord(item: UsageLogItem): UsageRecord | undefined {
  const status = statusOf(item.type);
  if (!status) return undefined;
  const cost = num(item.quota) / QUOTA_PER_USD;
  return {
    time: new Date(num(item.created_at) * 1000).toISOString(),
    model: typeof item.model_name === 'string' && item.model_name ? item.model_name : 'unknown',
    status,
    inputTokens: num(item.prompt_tokens),
    outputTokens: num(item.completion_tokens),
    costUsd: status === 'refund' ? -Math.abs(cost) : cost,
    stream: item.is_stream === true,
    durationSec: num(item.use_time),
    ...extras(item.other),
  };
}

export function summarize(records: UsageRecord[]): { total: ModelSummary; byModel: ModelSummary[] } {
  const byModel = new Map<string, ModelSummary>();
  const total: ModelSummary = { model: '*', requests: 0, failed: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 };
  for (const r of records) {
    let m = byModel.get(r.model);
    if (!m) {
      m = { model: r.model, requests: 0, failed: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 };
      byModel.set(r.model, m);
    }
    for (const s of [m, total]) {
      if (r.status === 'billed') s.requests++;
      if (r.status === 'failed') s.failed++;
      s.inputTokens += r.inputTokens;
      s.outputTokens += r.outputTokens;
      s.costUsd += r.costUsd;
    }
  }
  const list = [...byModel.values()].sort((a, b) => b.costUsd - a.costUsd || b.requests - a.requests);
  return { total, byModel: list };
}

const tokens = (n: number) => n.toLocaleString('en-US');

function recordLine(r: UsageRecord): string {
  const parts = [
    r.time.replace('T', ' ').replace(/\.\d+Z$/, 'Z'),
    r.model,
    r.status === 'billed' ? '' : r.status.toUpperCase(),
    `in ${tokens(r.inputTokens)}${r.cachedTokens ? ` (cached ${tokens(r.cachedTokens)})` : ''} / out ${tokens(r.outputTokens)}`,
    usd(r.costUsd),
    `${r.durationSec}s${r.stream ? ' stream' : ''}`,
    r.requestId ? `id ${r.requestId}` : '',
  ];
  return `- ${parts.filter(Boolean).join(' | ')}`;
}

export const registerGetUsage: ToolRegistrar = (server, { client, config }) => {
  server.registerTool(
    'get_usage',
    {
      title: 'Show my recent API usage',
      description:
        'Show recent requests made with your OpenLux API key (OPENLUX_API_KEY): totals and cost per model, plus the ' +
        'latest requests with time, model, tokens, cost, duration and request ID. Covers this key only, not the whole account.',
      inputSchema: {
        hours: z
          .number()
          .int()
          .min(1)
          .max(MAX_HOURS)
          .optional()
          .describe(`Look back this many hours from now (default ${DEFAULT_HOURS}, up to ${MAX_HOURS})`),
        model: z.string().min(1).max(200).optional().describe('Only count requests to this model ID'),
        limit: z
          .number()
          .int()
          .min(0)
          .max(MAX_LIMIT)
          .optional()
          .describe(`How many of the latest requests to list (default ${DEFAULT_LIMIT}, 0 for totals only)`),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ hours = DEFAULT_HOURS, model, limit = DEFAULT_LIMIT }) => {
      try {
        const end = Math.floor(Date.now() / 1000);
        const start = end - hours * 3600;
        const records: UsageRecord[] = [];
        let total = 0;
        let read = 0;
        for (let page = 1; read < MAX_RECORDS; page++) {
          const resp = await client.getUsageLogs({ start, end, page, pageSize: PAGE_SIZE });
          total = num(resp.total);
          read += resp.items.length;
          for (const item of resp.items) {
            const r = toRecord(item);
            if (r && (!model || r.model.toLowerCase() === model.toLowerCase())) records.push(r);
          }
          if (resp.items.length < PAGE_SIZE || read >= total) break;
        }
        const partial = total > read;
        const { total: sum, byModel } = summarize(records);

        const scope = `last ${hours} hour(s)${model ? `, model ${model}` : ''}`;
        const lines: string[] = [];
        if (records.length === 0) {
          lines.push(`No requests with this API key in the ${scope}.`);
        } else {
          lines.push(`Usage of this API key, ${scope}:`);
          lines.push(
            `${sum.requests} billed request(s)${sum.failed ? `, ${sum.failed} failed` : ''}; ` +
              `${tokens(sum.inputTokens)} input / ${tokens(sum.outputTokens)} output tokens; cost ${usd(sum.costUsd)}`,
          );
          if (partial) {
            lines.push(`Totals cover the latest ${read} of ${total} log records. Use a shorter time range for exact totals.`);
          }
          if (byModel.length > 1) {
            lines.push('', 'By model:');
            for (const m of byModel) {
              lines.push(
                `- ${m.model}: ${m.requests} request(s)${m.failed ? `, ${m.failed} failed` : ''}, ` +
                  `${tokens(m.inputTokens)} in / ${tokens(m.outputTokens)} out, ${usd(m.costUsd)}`,
              );
            }
          }
          if (limit > 0) {
            const shown = records.slice(0, limit);
            lines.push('', `Latest ${shown.length} request(s), newest first (times in UTC):`);
            for (const r of shown) lines.push(recordLine(r));
          }
        }
        lines.push('', `Full logs: ${config.siteUrl}/console/log`);

        return {
          content: [{ type: 'text', text: lines.join('\n') }],
          structuredContent: {
            from: new Date(start * 1000).toISOString(),
            to: new Date(end * 1000).toISOString(),
            model: model ?? null,
            partial,
            totals: { requests: sum.requests, failed: sum.failed, inputTokens: sum.inputTokens, outputTokens: sum.outputTokens, costUsd: sum.costUsd },
            byModel,
            requests: records.slice(0, limit),
          },
        };
      } catch (err) {
        return toToolError(err);
      }
    },
  );
};
