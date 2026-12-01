# OpenLux MCP Server

[![npm](https://img.shields.io/npm/v/openlux-mcp.svg)](https://www.npmjs.com/package/openlux-mcp)
[![CI](https://github.com/Cognis-AI-Pte-Ltd/openlux-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/Cognis-AI-Pte-Ltd/openlux-mcp/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

[中文说明](README.zh-CN.md)

A [Model Context Protocol](https://modelcontextprotocol.io) server for [OpenLux](https://www.openlux.ai), an AI model gateway with hundreds of models from Anthropic, OpenAI, Google, DeepSeek, Qwen and more behind one API key.

Ask your coding assistant things like:

- "Which Claude models does OpenLux have, and what do they cost per million tokens?"
- "Compare the input and cache prices of gpt-5.5 and gemini-3.5-flash on OpenLux."
- "How much is left on my OpenLux key?"
- "What did my OpenLux key spend in the last 24 hours, by model?"
- "Ask deepseek-v4-pro on OpenLux to review this function."
- "What would 2,000 requests of 30k input / 2k output tokens cost on claude-sonnet-5 vs gpt-5.5?"
- "Set up Codex to use gpt-5.5 through OpenLux."

Works with Claude Code, Cursor, Cline, Claude Desktop, Windsurf, VS Code and any other MCP client that supports stdio servers.

## Tools

| Tool | What it does | API key |
| --- | --- | --- |
| `list_models` | List models on sale with prices. Filter by vendor, type (`chat`, `image`, `audio_video`, `embedding`, `rerank`), keyword or billing type. | Not needed |
| `get_model_pricing` | Input, output and cache prices of one model, the price range across routes, supported API formats and a link to the model page. | Not needed |
| `estimate_cost` | What a workload costs on up to 10 models, cheapest first: give token counts and the number of requests, get the cost at the lowest-priced route and the most it can cost. | Not needed |
| `get_setup_guide` | How to use OpenLux as the model provider in Claude Code, Codex CLI, Cline, or any OpenAI- or Anthropic-compatible tool or SDK: config file contents, where they go, and which models work there. Contains a key placeholder, never your key. | Not needed |
| `list_my_models` | Models your API key is allowed to call. | Needed |
| `chat` | Send a prompt or a conversation to any model and get the reply (non-streaming). Billed to your key. | Needed |
| `get_balance` | Used and remaining amount of your API key in USD, and its expiry. | Needed |
| `get_usage` | Recent requests made with your API key: totals and cost per model, plus the latest requests with time, model, tokens, cost, duration and request ID. | Needed |

The catalog, cost and setup tools work without a key, so you can compare prices before signing up.

## Install

You need Node.js 20 or newer. Create an API key at [openlux.ai/console/token](https://www.openlux.ai/console/token) if you want to use `chat`, `get_balance`, `get_usage` or `list_my_models`.

### Claude Code

```bash
claude mcp add openlux -e OPENLUX_API_KEY=sk-your-key -- npx -y openlux-mcp
```

### Cursor

Add to `~/.cursor/mcp.json` (or `.cursor/mcp.json` in a project):

```json
{
  "mcpServers": {
    "openlux": {
      "command": "npx",
      "args": ["-y", "openlux-mcp"],
      "env": { "OPENLUX_API_KEY": "sk-your-key" }
    }
  }
}
```

To keep the key out of a project file you might commit, replace `env` with `"envFile": "/path/to/openlux.env"` (a file containing `OPENLUX_API_KEY=sk-your-key`).

A server added to a project's `.cursor/mcp.json` starts disabled: open Cursor Settings → MCP, find `openlux` and turn it on. Cursor asks again whenever you change that entry.

### Cline

Open Cline → MCP Servers → Configure, and add the same block to `cline_mcp_settings.json`:

```json
{
  "mcpServers": {
    "openlux": {
      "command": "npx",
      "args": ["-y", "openlux-mcp"],
      "env": { "OPENLUX_API_KEY": "sk-your-key" }
    }
  }
}
```

### Claude Desktop

Settings → Developer → Edit Config, then add the same `mcpServers` block to `claude_desktop_config.json` and restart Claude Desktop.

### Windows

If your client cannot start `npx` directly on Windows, use `cmd`:

```json
{ "command": "cmd", "args": ["/c", "npx", "-y", "openlux-mcp"] }
```

## Configuration

| Variable | Default | Description |
| --- | --- | --- |
| `OPENLUX_API_KEY` | — | Your OpenLux API key. Only needed for `chat`, `get_balance`, `get_usage` and `list_my_models`. |
| `OPENLUX_BASE_URL` | `https://api.openlux.ai` | API address. Must be `https://` (plain `http://` is only accepted for localhost). |
| `OPENLUX_SITE_URL` | `https://www.openlux.ai` | Website address used in links. |
| `OPENLUX_TIMEOUT_MS` | `30000` | Timeout for catalog and account requests. |
| `OPENLUX_CHAT_TIMEOUT_MS` | `120000` | Timeout for `chat`. |

## How prices are shown

- Token-billed models show **USD per 1M tokens**: input, output, cached input, and cache writes where the model supports them.
- Each model is offered on several routes at different prices. The headline number is the **lowest-priced route**, the same number the OpenLux pricing page shows by default. `get_model_pricing` also shows the range across routes. What you actually pay depends on the route group of your API key.
- Per-call image models show a **starting price per call**; larger sizes or higher quality can cost more.
- Video, audio and other models billed per second, per resolution or per credit link to their model page instead of showing a number that could be wrong.
- Prices are cached for 5 minutes.

## Security

- Your API key is read only from the `OPENLUX_API_KEY` environment variable. It is never a tool argument, so it does not end up in the model's context, and it is masked in error messages.
- The key is sent only to `OPENLUX_BASE_URL`, over HTTPS. Most calls send it as an `Authorization: Bearer` header. `get_usage` has to send it as the `key` query parameter, because that is the only form the usage log endpoint accepts. It is never written to the server's output or error messages.
- `get_usage` returns only time, model, status, token counts, cost, duration, streaming flag and request ID. Other fields in the log are dropped.
- `list_models`, `get_model_pricing`, `estimate_cost` and `get_setup_guide` call only the public pricing endpoint and never send your key. `get_setup_guide` returns the placeholder `sk-your-openlux-key`, never the key the server runs with.
- `chat` spends your balance. MCP clients ask for your approval before running tools unless you turn that off.

## Development

```bash
npm install
npm run check      # typecheck + lint + tests + build
npm run inspect    # open the MCP Inspector against dist/index.js
```

Tests use hand-written fixtures and never call the real API.

To check a build end to end against the live API through a real MCP client:

```bash
npm run build
npm run smoke                                            # catalog, cost and setup tools, no key
OPENLUX_API_KEY=sk-... npm run smoke                     # + list_my_models, get_balance, get_usage
OPENLUX_API_KEY=sk-... npm run smoke -- --chat <model>   # + one short chat call (billed)
```

## License

[MIT](LICENSE) © Cognis AI Pte. Ltd.
