#!/usr/bin/env node
// End-to-end smoke test against the real OpenLux API through a real MCP client over stdio.
//
//   npm run build && node scripts/smoke.mjs                 # catalog tools only, no key needed
//   OPENLUX_API_KEY=sk-... node scripts/smoke.mjs           # + list_my_models, get_balance, get_usage
//   OPENLUX_API_KEY=sk-... node scripts/smoke.mjs --chat claude-haiku-5-5   # + one short chat call (costs a little)
//
// The key is passed to the server through the environment only and is never printed.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const chatIdx = args.indexOf('--chat');
const chatModel = chatIdx >= 0 ? args[chatIdx + 1] : undefined;
if (chatIdx >= 0 && !chatModel) {
  console.error('usage: --chat <model>');
  process.exit(2);
}
const hasKey = Boolean(process.env.OPENLUX_API_KEY?.trim());
const server = fileURLToPath(new URL('../dist/index.js', import.meta.url));

let failures = 0;
const results = [];
function check(name, ok, detail = '') {
  results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  if (!ok) failures++;
}
const text = (r) => (r.content ?? []).map((c) => (c.type === 'text' ? c.text : '')).join('\n');

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [server],
  env: { ...process.env },
  stderr: 'pipe',
});
let serverLog = '';
transport.stderr?.on('data', (d) => (serverLog += d));

const client = new Client({ name: 'openlux-mcp-smoke', version: '0.0.0' });
const started = Date.now();
await client.connect(transport);
check('initialize', client.getServerVersion()?.name === 'openlux-mcp', `version ${client.getServerVersion()?.version}`);

const { tools } = await client.listTools();
check('tools/list has 8 tools', tools.length === 8, tools.map((t) => t.name).join(', '));

const call = (name, a = {}) => client.callTool({ name, arguments: a });

// Catalog tools (no key)
const lm = await call('list_models', { vendor: 'anthropic', type: 'chat', limit: 5 });
const lmTotal = lm.structuredContent?.total ?? 0;
check('list_models anthropic chat', !lm.isError && lmTotal > 0, `${lmTotal} found`);
const first = lm.structuredContent?.models?.[0];

const all = await call('list_models', { limit: 200 });
check('list_models all', !all.isError && (all.structuredContent?.total ?? 0) > 100, `${all.structuredContent?.total} models`);

if (first) {
  const p = await call('get_model_pricing', { model: first.model });
  check(`get_model_pricing ${first.model}`, !p.isError && p.structuredContent?.tokens?.input > 0, p.structuredContent?.url);
}
const nf = await call('get_model_pricing', { model: 'definitely-not-a-model-xyz' });
check('get_model_pricing unknown model → error with hint', nf.isError === true && /not sold/.test(text(nf)));

const special = await call('list_models', { billing: 'see_website', limit: 1 });
const sp = special.structuredContent?.models?.[0];
if (sp) {
  const d = await call('get_model_pricing', { model: sp.model });
  check(`special billing ${sp.model} shows no number`, !/\$\d/.test(text(d)) && /Model page:/.test(text(d)));
}

const est = await call('estimate_cost', { models: ['claude-sonnet-5', 'gpt-5.5', 'deepseek-v4-pro'], input_tokens: 100000, output_tokens: 10000 });
const estN = est.structuredContent?.estimates?.filter((e) => typeof e.costUsd === 'number').length ?? 0;
check('estimate_cost 3 models', !est.isError && estN > 0, est.isError ? text(est) : `${estN} priced, cheapest ${est.structuredContent?.estimates?.[0]?.model}`);

for (const tool of ['claude-code', 'codex', 'cline', 'openai-compatible', 'anthropic-compatible']) {
  const g = await call('get_setup_guide', { tool });
  const gt = text(g);
  const leaked = hasKey && gt.includes(process.env.OPENLUX_API_KEY.trim());
  check(
    `get_setup_guide ${tool}`,
    !g.isError && gt.includes('sk-your-openlux-key') && !leaked,
    g.isError ? gt : `${g.structuredContent?.compatibleModels?.length} compatible, model ${g.structuredContent?.model ?? '-'}`,
  );
}

// Key tools
if (!hasKey) {
  for (const name of ['list_my_models', 'get_balance', 'get_usage']) {
    const r = await call(name);
    check(`${name} without key → setup hint`, r.isError === true && /OPENLUX_API_KEY/.test(text(r)));
  }
} else {
  const mine = await call('list_my_models');
  check('list_my_models', !mine.isError, mine.isError ? text(mine) : `${mine.structuredContent?.total} models`);
  const bal = await call('get_balance');
  check(
    'get_balance',
    !bal.isError,
    bal.isError ? text(bal) : `used $${bal.structuredContent?.usedUsd?.toFixed(4)}, unlimited=${bal.structuredContent?.unlimited}`,
  );
  const usage = await call('get_usage', { hours: 72, limit: 3 });
  const ut = text(usage);
  check(
    'get_usage',
    !usage.isError && !/token_group|"group"|channel|"ip"|routing/i.test(JSON.stringify(usage)),
    usage.isError ? ut : `${usage.structuredContent?.totals?.requests} billed, ${usage.structuredContent?.byModel?.length} model(s)`,
  );
  if (chatModel) {
    const t0 = Date.now();
    const c = await call('chat', { model: chatModel, prompt: 'Reply with exactly: pong', max_tokens: 16 });
    check(
      `chat ${chatModel}`,
      !c.isError && (c.structuredContent?.reply ?? '').length > 0,
      c.isError
        ? text(c)
        : `reply "${String(c.structuredContent?.reply).trim().slice(0, 40)}", model ${c.structuredContent?.model}, ` +
            `${c.structuredContent?.usage?.inputTokens}/${c.structuredContent?.usage?.outputTokens} tokens, ${Date.now() - t0} ms`,
    );
  }
}

await client.close();

// Nothing secret may show up anywhere.
const key = process.env.OPENLUX_API_KEY?.trim().replace(/^Bearer\s+/i, '');
if (key) check('key never printed by server', !serverLog.includes(key));

console.log(results.join('\n'));
console.log(`\n${failures === 0 ? 'ALL PASSED' : `${failures} FAILED`} in ${Date.now() - started} ms`);
process.exit(failures === 0 ? 0 : 1);
