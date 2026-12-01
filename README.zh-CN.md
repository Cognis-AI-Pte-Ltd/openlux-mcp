# OpenLux MCP 服务器

[English](README.md)

[OpenLux](https://www.openlux.ai) 的 [MCP](https://modelcontextprotocol.io)（Model Context Protocol）服务器。OpenLux 是 AI 模型网关，一个 API Key 就能调 Anthropic、OpenAI、Google、DeepSeek、通义千问等几百个模型。

装上以后，可以直接在编程助手里问：

- 「OpenLux 上有哪些 Claude 模型，每百万 token 多少钱？」
- 「对比一下 OpenLux 上 gpt-5.5 和 gemini-3.5-flash 的输入价和缓存价。」
- 「我的 OpenLux Key 还剩多少额度？」
- 「我的 OpenLux Key 最近 24 小时花了多少，按模型分一下。」
- 「用 OpenLux 的 deepseek-v4-pro 帮我看看这个函数。」
- 「2000 次请求，每次输入 3 万、输出 2 千 token，claude-sonnet-5 和 gpt-5.5 各要多少钱？」
- 「帮我把 Codex 配成通过 OpenLux 用 gpt-5.5。」

支持 Claude Code、Cursor、Cline、Claude Desktop、Windsurf、VS Code 等所有支持 stdio 方式的 MCP 客户端。

## 工具

| 工具 | 作用 | 需要 Key |
| --- | --- | --- |
| `list_models` | 列出在售模型和价格，可按厂商、类型（`chat`、`image`、`audio_video`、`embedding`、`rerank`）、关键词、计费方式筛选 | 不需要 |
| `get_model_pricing` | 单个模型的输入、输出、缓存价格，不同线路的价格区间，支持的接口格式，模型页链接 | 不需要 |
| `estimate_cost` | 算一批请求在最多 10 个模型上各要多少钱，从便宜到贵排：给 token 数和请求次数，返回最便宜线路的费用和最贵线路的上限 | 不需要 |
| `get_setup_guide` | 怎么把 Claude Code、Codex CLI、Cline 或任何 OpenAI / Anthropic 兼容的工具、SDK 改成用 OpenLux：配置文件内容、放在哪、哪些模型能用。里面只有 Key 占位符，不会带出你的 Key | 不需要 |
| `list_my_models` | 你的 Key 能调哪些模型 | 需要 |
| `chat` | 给任意模型发一句话或一段对话，拿到回复（不流式），费用从你的 Key 扣 | 需要 |
| `get_balance` | 你的 Key 已用多少、还剩多少（美元）、什么时候过期 | 需要 |
| `get_usage` | 你的 Key 最近的调用：按模型汇总的次数、token 和费用，以及最近几次调用的时间、模型、token、费用、耗时和请求 ID | 需要 |

查模型、算费用、看配置写法的四个工具都不用 Key，注册前就能先比价。

## 安装

需要 Node.js 20 或更高版本。要用 `chat`、`get_balance`、`get_usage`、`list_my_models` 的话，先到 [openlux.ai/console/token](https://www.openlux.ai/console/token) 创建 API Key。

### Claude Code

```bash
claude mcp add openlux -e OPENLUX_API_KEY=sk-你的Key -- npx -y openlux-mcp
```

### Cursor

加到 `~/.cursor/mcp.json`（或者项目里的 `.cursor/mcp.json`）：

```json
{
  "mcpServers": {
    "openlux": {
      "command": "npx",
      "args": ["-y", "openlux-mcp"],
      "env": { "OPENLUX_API_KEY": "sk-你的Key" }
    }
  }
}
```

不想把 Key 写进可能会提交的项目文件，可以把 `env` 换成 `"envFile": "/path/to/openlux.env"`，文件里写一行 `OPENLUX_API_KEY=sk-你的Key`。

加在项目 `.cursor/mcp.json` 里的服务默认是关着的：打开 Cursor 设置 → MCP，找到 `openlux` 打开它。之后改了这一段配置，要再打开一次。

### Cline

打开 Cline → MCP Servers → Configure，在 `cline_mcp_settings.json` 里加上面同样的配置。

### Claude Desktop

设置 → 开发者 → 编辑配置，把同样的 `mcpServers` 配置加到 `claude_desktop_config.json`，然后重启 Claude Desktop。

### Windows

如果客户端在 Windows 上直接启动不了 `npx`，改用 `cmd`：

```json
{ "command": "cmd", "args": ["/c", "npx", "-y", "openlux-mcp"] }
```

## 配置项

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `OPENLUX_API_KEY` | — | 你的 OpenLux API Key，只有 `chat`、`get_balance`、`get_usage`、`list_my_models` 需要 |
| `OPENLUX_BASE_URL` | `https://api.openlux.ai` | API 地址，必须是 `https://`（只有 localhost 可以用 `http://`） |
| `OPENLUX_SITE_URL` | `https://www.openlux.ai` | 链接里用的网站地址 |
| `OPENLUX_TIMEOUT_MS` | `30000` | 查价格、查额度的超时时间（毫秒） |
| `OPENLUX_CHAT_TIMEOUT_MS` | `120000` | `chat` 的超时时间（毫秒） |

## 价格怎么显示

- 按 token 计费的模型显示**每百万 token 的美元价**：输入、输出、缓存读取，支持的模型还有缓存写入。
- 同一个模型在多条线路上卖，价格不一样。主价格是**最便宜的那条线路**，和 OpenLux 价格页默认显示的一样；`get_model_pricing` 还会给出各线路的价格区间。实际扣多少看你的 Key 用的是哪个分组。
- 按次计费的图像模型显示**每次起步价**，尺寸大、质量高的会更贵。
- 视频、音频等按秒、按分辨率、按积分计费的模型，直接给模型页链接，不显示可能不准的数字。
- 价格缓存 5 分钟。

## 安全

- API Key 只从环境变量 `OPENLUX_API_KEY` 读，不做成工具参数，所以不会进到模型的上下文里，报错信息里也会打码。
- Key 只会通过 HTTPS 发给 `OPENLUX_BASE_URL`。大部分请求放在 `Authorization: Bearer` 请求头里；`get_usage` 只能放在 `key` 查询参数里，因为调用日志接口只认这种写法。Key 不会出现在服务器的输出和报错信息里。
- `get_usage` 只返回时间、模型、状态、token 数、费用、耗时、是否流式和请求 ID，日志里的其他字段都丢掉。
- `list_models`、`get_model_pricing`、`estimate_cost`、`get_setup_guide` 只调公开的价格接口，不会带上你的 Key。`get_setup_guide` 给的是占位符 `sk-your-openlux-key`，不会是服务器自己用的 Key。
- `chat` 会花你的余额。MCP 客户端默认每次调用工具前都会先问你。

## 开发

```bash
npm install
npm run check      # 类型检查 + lint + 测试 + 构建
npm run inspect    # 用 MCP Inspector 调试 dist/index.js
```

测试用的都是手写的假数据，不会调真实接口。

用真实 MCP 客户端对线上接口做端到端检查：

```bash
npm run build
npm run smoke                                            # 只测查价格、算费用、配置引导，不用 Key
OPENLUX_API_KEY=sk-... npm run smoke                     # 再测 list_my_models、get_balance、get_usage
OPENLUX_API_KEY=sk-... npm run smoke -- --chat <模型名>   # 再调一次 chat（会扣一点费用）
```

## 许可证

[MIT](LICENSE) © Cognis AI Pte. Ltd.
