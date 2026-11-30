import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ConfigError, loadConfig } from './config.js';
import { createServer } from './server.js';
import { NAME, VERSION } from './version.js';

// stdout carries the MCP protocol. Everything human-readable goes to stderr.
const log = (msg: string) => console.error(`[${NAME}] ${msg}`);

const HELP = `${NAME} ${VERSION} - MCP server for OpenLux

Usage: npx -y ${NAME}

Environment variables:
  OPENLUX_API_KEY          Your OpenLux API key (needed for chat, get_balance, list_my_models)
  OPENLUX_BASE_URL         API address (default https://api.openlux.ai)
  OPENLUX_SITE_URL         Website address used in links (default https://www.openlux.ai)
  OPENLUX_TIMEOUT_MS       Request timeout in ms (default 30000)
  OPENLUX_CHAT_TIMEOUT_MS  Chat request timeout in ms (default 120000)
`;

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes('--version') || args.includes('-v')) {
    console.error(VERSION);
    return;
  }
  if (args.includes('--help') || args.includes('-h')) {
    console.error(HELP);
    return;
  }

  const config = loadConfig();
  const server = createServer(config);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  log(`v${VERSION} ready, API ${config.baseUrl}, API key ${config.apiKey ? 'set' : 'not set (catalog tools only)'}`);

  const shutdown = () => {
    void server.close().finally(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err: unknown) => {
  log(err instanceof ConfigError ? `Configuration error: ${err.message}` : `Fatal: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
