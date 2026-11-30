# Security Policy

## Reporting a vulnerability

Please do not open a public issue for security problems.

Report them privately through GitHub: open the **Security** tab of this repository and choose **Report a vulnerability**. We will reply there.

Useful details: the version (`npx openlux-mcp --version` or `package.json`), your MCP client, the steps to reproduce, and what you expected to happen. Never include your API key or other secrets in a report.

## Scope

This repository is the MCP server that runs on your own machine. Problems with the OpenLux service itself (website, API, billing) are also welcome through the same channel.

## How the server handles your key

- The API key is read only from the `OPENLUX_API_KEY` environment variable. It is never a tool argument and never written to tool output, error messages or logs.
- The key is sent only to `OPENLUX_BASE_URL`, which must be `https://` (plain `http://` is only accepted for localhost).
- Tools that do not need a key (`list_models`, `get_model_pricing`, `estimate_cost`, `get_setup_guide`) never send it.
