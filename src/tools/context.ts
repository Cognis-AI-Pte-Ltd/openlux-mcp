import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { OpenLuxClient } from '../client.js';
import type { Config } from '../config.js';
import type { PricingCatalog } from '../pricing.js';

export interface ToolContext {
  config: Config;
  client: OpenLuxClient;
  catalog: PricingCatalog;
}

export type ToolRegistrar = (server: McpServer, ctx: ToolContext) => void;
