# Contributing

Thanks for helping improve the OpenLux MCP server. Bug reports, fixes and new tools are welcome.

## Development

You need Node.js 22 or newer for the dev tools (the published package runs on Node.js 20+).

```bash
npm install
npm run check      # typecheck + lint + tests + build
npm run inspect    # try the tools in the MCP Inspector
```

Tests use hand-written fixtures in `test/fixtures` and never call the real API. To check a build against the live API through a real MCP client, see `npm run smoke` in the README.

## Pull requests

- Keep each pull request to one change, and add or update tests for it.
- `npm run check` must pass; CI runs the same checks on Node.js 22 and 24 and starts the build on Node.js 20.
- Tool output must not include the user's API key or internal routing details. Add a test when a tool returns new fields.
- Write tool descriptions and README text in plain English; update `README.zh-CN.md` too if you can, or say in the pull request that it needs a translation.

## Reporting problems

Open an issue with the version, your MCP client, what you asked, and what came back. For security problems, follow [SECURITY.md](SECURITY.md) instead.
