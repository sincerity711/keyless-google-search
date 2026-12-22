# Keyless Google Search

通过已登录 Chrome 的 [OpenCLI](https://github.com/jackwener/opencli) 搜索 Google 并兜底抓取网页，为 **OpenCode、omp、Pi、DeepSeek Harness (`dsh`)** 提供原生插件/扩展，并通过 **Orca 声明式 MCP 插件** 为在 Orca 中启动的 agent（如 **Claude Code、Codex 与 Orca Chat 中的 Antigravity**）提供 Google AI 模式回答、普通搜索结果以及浏览器页面抓取。无需 Google Search API 密钥。

## 前提

- Node.js 22+，以及可在 `PATH` 中运行的 OpenCLI 1.x 或 2.x；安装依赖：`npm install`。
- Chrome 和 OpenCLI Browser Bridge 扩展已连接；运行 `opencli doctor` 检查。OpenCLI 2.x 下搜索与网页抓取默认均使用 `--window background` 后台静默运行（不抢焦点）；如需前台调试可设 `OPENCLI_WINDOW=foreground`。
- Google AI 模式在当前账号和地区可用。登录、验证码或 Google 页面改版可能影响结果。

搜索词会发送到 Google，AI 模式可能保存到当前 Google 账号的搜索记录。AI 回答可能有误；引用及搜索结果请自行核验。单项失败时会返回另一项和明确警告，两项均失败时返回错误。

## OpenCode V2

发布到 npm 后，可以安装插件：

```sh
opencode plugin add keyless-google-search
```

如已有其他搜索提供方，设置 `websearch.provider` 为 `opencli-google`。

在 `opencode.json` 中添加本项目的绝对路径，并选择搜索提供方：

```json
{
  "plugins": ["/absolute/path/keyless-google-search"],
  "websearch": { "provider": "opencli-google" }
}
```

重启 OpenCode。插件注册原生 `websearch` 提供方，并包装内置 `webfetch` 工具（原生抓取失败、被反爬拦截或返回空页时自动回退到 OpenCLI 浏览器抓取）；不支持 V1 插件 API。Google AI 回答作为独立的生成内容条目返回，其他条目为普通搜索结果。

## omp

发布到 npm 后，运行 `omp plugin install keyless-google-search`，然后重启 omp。

使用 `omp -e /absolute/path/keyless-google-search/src/omp.js` 启动，或在 `config.yml` 的 `extensions` 列表中加入该文件。扩展覆盖 `web_search`，并通过 `tool_result` 监听内置 `read` 对 `http(s)://` URL 的失败或反爬拦截结果，自动回退到 OpenCLI 浏览器抓取；omp 的工具权限与审批设置仍然适用。项目包也声明了 `omp.extensions`，可按 omp 插件包方式安装。

## Pi

发布到 npm 后，运行 `pi install npm:keyless-google-search`。

使用 `pi -e /absolute/path/keyless-google-search/src/pi.js` 启动，或在 Pi 的 `settings.json` 的 `extensions` 中加入该文件。扩展注册 `web_search` 与 `web_fetch`；若已有同名扩展，按 Pi 的加载顺序决定覆盖关系。项目包也声明了 `pi.extensions`。


## DeepSeek Harness (`dsh`)

发布到 npm 后，按所用 profile 安装并重启 `dsh`：

```sh
dsh plugin --profile web add keyless-google-search
```

包内置了 `cordis.patch.yml`（`dsh.bundle.patch`），会自动挂载 `keyless-google-search/dsh`，将 `web.searchProvider` 设为 `opencli-google`、`web.fetchProvider` 设为 `opencli-browser`，并启用 `tool-web` 的 `fetch`（搜索超时 75 秒、抓取超时 60 秒）。可通过 `dsh --profile web --dump-config` 验证生效配置。
默认返回 5 条普通搜索结果；omp/Pi/MCP 调用工具时可传 `limit`（1–100）。AI 模式需等待 Google 生成，超时 60 秒；普通搜索及 AI 模式分别运行。

## Orca（纯 MCP 注入：Claude Code / Codex / Antigravity）

本仓库根目录包含 `orca-plugin.json`（manifest v2，`"execution": "declarative"`），要求 Orca `>=1.4.276`。插件**仅声明 `contributes.mcpServers`**，不使用 `trusted-worker` 或启动 hook，也不修改任何 agent 的配置文件或启动参数：

- **MCP 服务与注入范围**：通过 `contributes.mcpServers` 启动 `npx -y keyless-google-search`（基于 `@modelcontextprotocol/sdk` 的 stdio MCP Server），向在 Orca 中启动的 agent 暴露 `web_search` 与 `web_fetch`：
  - **Terminal 与 Chat 均注入 MCP**：`claude`、`codex`、`opencode`、`pi`
  - **仅 Chat / ACP 注入 MCP**：`antigravity`（`agy acp`）、`omp`、`dsh`（Orca 终端中启动的 `agy` 不会注入 MCP）
- **偏好引导方式**：MCP Server 通过 `initialize` 响应的 `instructions` 以及 `tools/list` 中 `web_search`、`web_fetch` 的工具 `description`，引导 agent 在搜索网页和读取页面时优先选用这两个 MCP 工具。
- **内置搜索说明**：本插件**不会强制禁用** Claude Code、Codex 或 Antigravity 的内置网页搜索/抓取工具。如需完全禁用内置搜索，可在对应 harness 自己的配置中按需关闭（例如 Codex 的 `~/.codex/config.toml` 或 Claude Code 的工具禁用设置）。
- **避免原生扩展工具重复**：对于 **OpenCode、omp、Pi、`dsh`**，仍推荐优先使用本仓库对应的原生扩展；若同时启用了 Orca 插件，建议在 Orca **Settings → MCP servers → From plugins → keyless-google-search** 中为这些已安装原生扩展的 harness 添加 **agent exclusions**，避免工具重复。

### 安装到 Orca

```sh
# 从 GitHub 仓库安装 Orca 插件（发布后推荐，无需等 npm）
orca plugin install sincerity711/keyless-google-search

# 本地开发加载 Orca 插件（推送前测试）
orca plugin dev load "/absolute/path/keyless-google-search"
```

首次安装/启用涉及 `mcpServers` 的插件时，若 Orca 返回审批指纹（exit code `3` / `approval_required`），确认权限列表后带 `--approve <fingerprint>` 重跑即可。

> **免 npm 使用**：Orca 插件本身可直接从 GitHub 或本地目录安装；MCP Server 默认配置为 `npx -y keyless-google-search`，如需完全免 npm，也可本地 `npm link` 后将 MCP 启动命令指向本机 `keyless-google-search` 或 `npx -y github:sincerity711/keyless-google-search`。

## One-Shot Install（面向 Agent 与用户）

安装器支持目标 `opencode`、`omp`、`pi`、`dsh`、`orca`（不修改任何 agent 自有配置或启动命令）：

```sh
# 1. 仅探测环境并输出计划（JSON）
npx -y keyless-google-search install --dry-run --json

# 2. 自动安装到已检测到的 harness 与 Orca（非交互模式不静默自批 Orca 权限）
npx -y keyless-google-search install --non-interactive --json

# 3. 如 Orca 返回 needs_approval，用户确认权限后带指纹重跑
npx -y keyless-google-search install --only orca --approve-orca <fingerprint>
```

本地未发布到 npm 时，也可直接运行：

```sh
node scripts/install.mjs --dry-run --json
node scripts/install.mjs --orca-source "/absolute/path/keyless-google-search"
```

详细设计与支持矩阵见 [docs/orca-adaptation-prd.md](docs/orca-adaptation-prd.md)。

## 发布 npm

GitHub Release 发布时，`.github/workflows/publish.yml` 使用 npm Trusted Publishing 发布与 `package.json` 版本一致的 `v<version>` 标签；也可手动对该标签运行工作流。首次需先在 npm 创建该包，并在包设置的 Trusted Publisher 中授权 `sincerity711/keyless-google-search` 的 `publish.yml`，允许 `npm publish`。工作流不需要 npm token。
