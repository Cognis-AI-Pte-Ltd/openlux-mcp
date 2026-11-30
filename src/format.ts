import type { ModelPrice, PriceRange } from './pricing.js';

/**
 * Same rounding as the website: ≥ 1 → 3 decimals; below 1 → at least 3 significant digits (4–8 decimals);
 * then trailing zeros trimmed down to 2 decimals. 0.95 / 1.00 / 1.90 / 0.000125.
 */
export function formatAmount(value: number): string {
  if (!Number.isFinite(value)) return '0.00';
  const abs = Math.abs(value);
  let fixed: string;
  if (abs === 0 || abs >= 1) {
    fixed = value.toFixed(3);
  } else {
    const magnitude = Math.floor(Math.log10(abs));
    fixed = value.toFixed(Math.min(8, Math.max(4, -magnitude + 2)));
  }
  return fixed.replace(/(\.\d{2}\d*?)0+$/, '$1');
}

export function usd(value: number): string {
  return `$${formatAmount(value)}`;
}

function rangeText(range: PriceRange): string {
  return `${usd(range.min)} to ${usd(range.max)}`;
}

/** One-line summary for list output. */
export function priceSummary(m: ModelPrice): string {
  if (m.billing === 'per_token' && m.tokens) {
    return `input ${usd(m.tokens.input)} / output ${usd(m.tokens.output)} per 1M tokens`;
  }
  if (m.billing === 'per_call' && m.perCall !== undefined) {
    return `from ${usd(m.perCall)} per call`;
  }
  return 'special billing, see website';
}

export function modelLine(m: ModelPrice): string {
  const meta = [m.vendor, m.type].filter(Boolean).join(', ');
  return `- ${m.model}${meta ? ` (${meta})` : ''}: ${priceSummary(m)}`;
}

const ROUTE_NOTE =
  'Prices shown are for the lowest-priced route. The model is offered on several routes at different prices; ' +
  'what you pay depends on the route group of your API key.';

/** Multi-line detail for a single model. */
export function modelDetail(m: ModelPrice): string {
  const lines: string[] = [`${m.model}`];
  if (m.vendor) lines.push(`Vendor: ${m.vendor}`);
  lines.push(`Type: ${m.type}`);
  if (m.endpoints.length) lines.push(`API formats: ${m.endpoints.join(', ')}`);
  if (m.description) lines.push(`Description: ${m.description}`);
  lines.push('');

  if (m.billing === 'per_token' && m.tokens) {
    lines.push('Billing: per token (USD per 1M tokens)');
    lines.push(`- Input: ${usd(m.tokens.input)}`);
    lines.push(`- Output: ${usd(m.tokens.output)}`);
    if (m.tokens.cacheRead !== undefined) lines.push(`- Cached input (read): ${usd(m.tokens.cacheRead)}`);
    if (m.tokens.cacheWrite !== undefined) lines.push(`- Cache write: ${usd(m.tokens.cacheWrite)}`);
    if (m.tokens.cacheWrite5m !== undefined) lines.push(`- Cache write (5 min): ${usd(m.tokens.cacheWrite5m)}`);
    if (m.tokens.cacheWrite1h !== undefined) lines.push(`- Cache write (1 hour): ${usd(m.tokens.cacheWrite1h)}`);
    if (m.range?.input && m.range.output) {
      lines.push('');
      lines.push(
        `Across ${m.range.levels} price levels: input ${rangeText(m.range.input)}, output ${rangeText(m.range.output)}.`,
      );
      lines.push(ROUTE_NOTE);
    }
  } else if (m.billing === 'per_call' && m.perCall !== undefined) {
    lines.push(`Billing: per call, from ${usd(m.perCall)}`);
    lines.push('Some options (size, quality, resolution) cost more; the full table is on the model page.');
    if (m.range?.perCall) {
      lines.push(`Across ${m.range.levels} price levels: ${rangeText(m.range.perCall)} per call.`);
      lines.push(ROUTE_NOTE);
    }
  } else {
    lines.push('Billing: special (per second, resolution or credit based). See the model page for the full price table.');
  }
  lines.push('');
  lines.push(`Model page: ${m.url}`);
  return lines.join('\n');
}
