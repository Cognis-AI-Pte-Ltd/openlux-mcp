import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { OpenLuxClient, type FetchLike } from './client.js';
import type { Config } from './config.js';
import { PricingCatalog } from './pricing.js';
import { registerChat } from './tools/chat.js';
import type { ToolContext } from './tools/context.js';
import { registerGetBalance } from './tools/getBalance.js';
import { registerGetUsage } from './tools/getUsage.js';
import { registerGetModelPricing } from './tools/getModelPricing.js';
import { registerListModels } from './tools/listModels.js';
import { registerListMyModels } from './tools/listMyModels.js';
import { NAME, VERSION } from './version.js';

export interface ServerDeps {
  fetch?: FetchLike;
  now?: () => number;
}

export function createServer(config: Config, deps: ServerDeps = {}): McpServer {
  const client = new OpenLuxClient(config, deps.fetch);
  const catalog = new PricingCatalog(client, config.siteUrl, undefined, deps.now);
  const ctx: ToolContext = { config, client, catalog };

  const server = new McpServer(
    { name: NAME, version: VERSION, title: 'OpenLux' },
    {
      instructions:
        'Tools for OpenLux, an AI model gateway. list_models / get_model_pricing browse the public catalog and prices (no key). ' +
        'list_my_models, get_balance, get_usage and chat use the API key from OPENLUX_API_KEY; chat is billed to that key.',
    },
  );

  for (const register of [registerListModels, registerGetModelPricing, registerListMyModels, registerChat, registerGetBalance, registerGetUsage]) {
    register(server, ctx);
  }
  return server;
}
