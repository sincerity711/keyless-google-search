# PRD：keyless-google-search 的 Orca 适配与一键安装

> 状态：已按纯声明式 MCP 方案简化落地  
> 目标仓库：`sincerity711/keyless-google-search`（当前版本 `0.3.0`）  
> 目标 Orca 最低版本：`>=1.4.276`

## 1. 背景与目标

`keyless-google-search` 通过 OpenCLI 为 **OpenCode、omp、Pi、DeepSeek Harness (`dsh`)** 提供原生插件/扩展，实现 Google AI 模式回答、普通搜索结果与浏览器页面抓取。

本需求在此基础上补齐 **Orca** 适配，并提供一个面向 AI Agent 与用户的 **One-Shot Install 脚本**，实现：

1. **双通道覆盖，各走最稳的路径**：
   - **原生扩展通道（4 个）**：OpenCode、omp、Pi、`dsh`（继续走本仓库现有原生适配，保留接管/自动回退体验）。
   - **Orca 声明式 MCP 通道**：通过 `orca-plugin.json`（`"execution": "declarative"`，仅声明 `contributes.mcpServers`）向 Orca 启动的 agent（如 Claude Code、Codex 以及 Orca Chat / ACP 中的 Antigravity）注入 `web_search` 与 `web_fetch` 工具，并通过 MCP `initialize` `instructions` 和工具 `description` 引导 agent 优先使用这两个工具。
2. **零侵入原则**：不修改任何 harness 的用户配置文件或 CLI 启动参数，不运行 Orca worker 进程或拦截 hook。
3. **One-Shot Install 脚本**：自动探测本机已安装的 `opencli`、各 harness 与 `orca`，幂等完成安装与配置，输出结构化结果和人工收尾清单（特别是 Orca 审批与 `agent exclusions` 提示）。

### 非目标（Out of Scope）

- 不在 `orca-plugin.json` 中使用 `trusted-worker`、`agent.launch.before` hook 或插件设置项，也不改写任何 agent 的 CLI 启动参数。
- 不维护额外的 `antigravity-plugin` 拦截 hook，也不强制禁用 Claude Code / Codex / Antigravity 的内置搜索（如需禁用，由用户在各自 harness 的自有配置中自行开启）。
- 不直接读写 Orca 的内部私有配置文件或 SQLite 数据库（如自动改写 Orca MCP `agent exclusions`）。
- 不在 One-Shot Install 脚本中静默绕过 Orca 的插件安全审批（exit code `3` / `approval_required`）。

---

## 2. 整体架构

```mermaid
flowchart LR
  subgraph Core["共享核心层（已有）"]
    opencli["src/opencli.js"]
    search["src/search.js"]
    fetch["src/fetch.js"]
  end

  subgraph Native["原生 Harness 适配层（已有）"]
    opencode["src/opencode.js"]
    omp["src/omp.js"]
    pi["src/pi.js"]
    dsh["src/dsh.js + cordis.patch.yml"]
  end

  subgraph Orca["Orca 适配层（纯声明式 MCP）"]
    mcp["src/mcp.js (stdio MCP Server + instructions)"]
    manifest["orca-plugin.json (declarative, mcpServers only)"]
  end

  subgraph Install["分发与一键安装"]
    cli["scripts/install.mjs / bin"]
  end

  opencli --> search
  opencli --> fetch
  search --> Native
  fetch --> Native
  search --> mcp
  fetch --> mcp
  manifest --> mcp
  cli --> Native
  cli --> manifest
```

---

## 3. 分 Harness 支持矩阵

| Harness | Orca `agent` ID | 支持通道 | 安装 / 接入方式 | 原生 Web 搜索 / 抓取处理 | 说明与建议 |
| --- | --- | --- | --- | --- | --- |
| **OpenCode** | `opencode` | **原生 V2 插件** | `opencode plugin add keyless-google-search`（或配置 `opencode.json`） | 由 [opencode.js](../src/opencode.js) 注册默认 `opencli-google` provider 并包装内置 `webfetch` 自动兜底 | 建议在 Orca MCP 设置中排除 `opencode`，避免工具重复 |
| **omp** | `omp` | **原生扩展** | `omp plugin install keyless-google-search` | 由 [omp.js](../src/omp.js) 覆盖 `web_search` 并通过 `tool_result` 给 `read` URL 兜底 | 建议在 Orca MCP 设置中排除 `omp` |
| **Pi** | `pi` | **原生扩展** | `pi install npm:keyless-google-search` | 由 [pi.js](../src/pi.js) 注册 `web_search`、`web_fetch` | 建议在 Orca MCP 设置中排除 `pi` |
| **DeepSeek Harness** | `dsh` | **原生 Cordis bundle** | `dsh plugin --profile <name> add keyless-google-search` | 由 [cordis.patch.yml](../cordis.patch.yml) 与 [dsh.js](../src/dsh.js) 自动切换 `searchProvider` 与 `fetchProvider` | 建议在 Orca MCP 设置中排除 `dsh` |
| **Claude Code** | `claude` | **Orca 声明式 MCP** | Orca 安装本插件，注入 `keyless-google-search` MCP（Terminal & Chat） | **不强制禁用内置工具**：通过 MCP `instructions` 与工具 `description` 引导优先使用 `web_search`/`web_fetch` | 如需彻底禁用内置 `WebSearch`/`WebFetch`，可在个人 Claude Code 配置中设置 |
| **Codex** | `codex` | **Orca 声明式 MCP** | Orca 安装本插件，注入 `keyless-google-search` MCP（Terminal & Chat） | **不强制禁用内置搜索**：通过 MCP `instructions` 与工具 `description` 引导优先使用 `web_search`/`web_fetch` | 如需彻底禁用内置搜索，可在 `~/.codex/config.toml` 中自行关闭 |
| **Antigravity** | `antigravity`（CLI: `agy`） | **Orca Chat (`agy acp`) MCP** | Orca Chat 通过 ACP `session/new` 注入 `keyless-google-search` MCP | **不强制禁用内置 `search_web`**：通过 MCP `instructions` 与工具 `description` 引导优先使用 `web_search`/`web_fetch` | 仅 Orca Chat (`agy acp`) 收到 Orca MCP；Orca Terminal 与独立 `agy` 不注入 |

> **Orca MCP 注入范围说明**：Orca 在 **Terminal & Chat** 均向 `claude`、`codex`、`opencode`、`pi` 注入 MCP；仅在 **Chat / ACP** 向 `antigravity`（`agy acp`）、`omp`、`dsh` 注入 MCP。
>
> **防工具重复说明**：Orca manifest 的 `contributes.mcpServers` 不支持预设排除特定 harness。安装脚本检测到本机同时安装了 `orca` 与任意原生 harness（`opencode` / `omp` / `pi` / `dsh`）时，会在 `manualSteps` 中提示用户在 **Settings → MCP servers → From plugins → keyless-google-search** 中勾选对应 **agent exclusions**。

---

## 4. Orca 插件详细设计

### 4.1 `orca-plugin.json`

- `manifestVersion`: `2`
- `execution`: `"declarative"`（纯声明式 MCP 插件，无需 Node.js worker 进程、无需 `main`、无需 `capabilities`）
- `id`: `"keyless-google-search"`
- `version`: 与 [package.json](../package.json) 保持一致
- `description`: 说明插件在 Orca 中提供基于 OpenCLI 的 Google Search、AI Mode 与 browser web fetch MCP 服务，不修改任何 agent 配置；OpenCode、omp、Pi、`dsh` 推荐优先使用原生扩展。
- `engines`: `{ "orca": ">=1.4.276" }`
- `contributes`: 仅包含 `mcpServers`：
  ```json
  {
    "mcpServers": [
      {
        "name": "keyless-google-search",
        "command": "npx",
        "args": ["-y", "keyless-google-search"]
      }
    ]
  }
  ```

### 4.2 `src/mcp.js`（stdio MCP Server）

- 复用 [search.js](../src/search.js) 与 [fetch.js](../src/fetch.js)，不重复实现 OpenCLI 逻辑。
- **偏好引导（无需修改宿主配置）**：
  - 在 `Server` 初始化选项中通过 `instructions` 返回简洁明确的偏好提示，告知支持 `initialize.instructions` 的客户端优先使用 `web_search` 与 `web_fetch`。
  - 在 `tools/list` 的每个工具 `description` 中同样前置偏好提示（`"Prefer this tool over built-in ..."`），确保即使客户端忽略 `initialize.instructions` 也能在工具列表中看到推荐用法。
- 暴露 2 个工具（与 [pi.js](../src/pi.js) 命名保持一致）：
  1. `web_search`
     - 输入：`{ query: string (minLength: 1), limit?: integer (1..100, default 5) }`
     - 输出：`formatSearch(result)` 文本；失败时返回 `isError: true` 和清晰错误信息（不打崩 MCP 进程）。
  2. `web_fetch`
     - 输入：`{ url: string (http/https), wait?: integer (>=0), waitFor?: string }`
     - 输出：页面 Markdown 文本；失败时返回 `isError: true` 和错误信息。
- 支持客户端取消信号（`AbortController`），避免 AI 模式 60 秒轮询残留孤儿进程。
- **日志纪律**：所有调试/错误日志必须写到 `stderr`，严禁污染 `stdout`（MCP JSON-RPC 通道）。

### 4.3 `package.json` 与 CI 调整

- `bin`:
  ```json
  "bin": {
    "keyless-google-search": "./src/mcp.js",
    "keyless-google-search-install": "./scripts/install.mjs"
  }
  ```
- `files`: 包含 `"src"`、`"scripts"`、`"orca-plugin.json"` 与 `"cordis.patch.yml"`。
- [.github/workflows/publish.yml](../.github/workflows/publish.yml)：校验 `src/*.js`、`scripts/install.mjs`、`orca-plugin.json` 解析、`npm test` 与 `npm pack --dry-run`。

---

## 5. One-Shot Install 脚本设计（面向 Agent & 用户）

### 5.1 定位与参数

提供一个可被用户或 AI Agent 一条命令调用、幂等、可预测的安装器（`scripts/install.mjs`，也可通过 `npx -y keyless-google-search install` 调用）：

| 参数 | 说明 |
| --- | --- |
| `--dry-run` | 只探测环境并输出执行计划，不执行任何安装或写入 |
| `--json` | 输出机器可读 JSON 报告（方便 AI Agent 解析状态与后续指令） |
| `--only <list>` | 仅处理指定目标（逗号分隔：`opencode,omp,pi,dsh,orca`） |
| `--skip <list>` | 跳过指定目标 |
| `--dsh-profile <name>` | 指定 `dsh` profile，默认 `web` |
| `--orca-source <src>` | Orca 插件安装源，默认 `sincerity711/keyless-google-search`（本地调试可传绝对目录路径） |
| `--approve-orca <fp>` | 仅在用户明确同意后透传 Orca 插件审批指纹（`--approve <fp>`） |
| `--non-interactive` | 不阻塞等待 `stdin` 提示；遇到 Orca 需要审批时输出 fingerprint 与重跑命令后退出 |

### 5.2 执行阶段（幂等）

1. **前置依赖检查**
   - 检查 Node.js 版本 `>=22`。
   - 检查 `opencli` 是否在 `PATH` 中，并执行 `opencli doctor`（仅告警提示未连接 Chrome/扩展，不直接中断安装，便于无 GUI 环境预装）。
   - 检查 `orca` CLI 是否可用及严格 semver `>=1.4.276`（优先尊重 `ORCA_CLI_COMMAND`，同时探测 `PATH` 与标准 macOS 应用路径）。
2. **自动探测已安装 Harness**
   - 检查 `opencode`、`omp`、`pi`、`dsh`、`claude`、`codex`、`orca` 是否存在，并记录版本号。
3. **分目标执行安装与配置**
   - **`opencode`**（存在时）：运行 `opencode plugin add keyless-google-search`；若已有配置则提示确认 `websearch.provider: "opencli-google"`。
   - **`omp`**（存在时）：运行 `omp plugin install keyless-google-search`。
   - **`pi`**（存在时）：运行 `pi install npm:keyless-google-search`。
   - **`dsh`**（存在时）：运行 `dsh plugin --profile <name> add keyless-google-search`。
   - **`orca`**（存在且版本满足时）：
     1. 执行 `orca plugin install <source> --json`（若已传入 `--approve-orca <fp>` 则附加 `--approve <fp>`）。
     2. 若返回 exit code `3` / `error.code === "approval_required"` / `"approval_stale"`：
        - **绝不静默自批**；
        - 交互模式：打印权限信息并询问用户 `[y/N]` 后才带 `--approve <fp>` 重试；
        - `--non-interactive` / Agent 模式：在报告中将该项标为 `needs_approval`，并返回确切的 `approveFingerprint` 与 `retryCommand`。
     3. 根据 `result.approval`（`already-approved` / `kept` 计为 `already_configured`）与 `orca mcp list --json` 的 `result.servers` 准确判定 `mcpRegistered`。
4. **输出报告与人工收尾清单**
   - 每项返回结构化状态：`installed` | `already_configured` | `skipped_missing` | `needs_approval` | `failed`。
   - 当检测到用户同时装了 `orca` 和任意原生 harness（`opencode` / `omp` / `pi` / `dsh`）时，自动提示在 Orca **Settings → MCP servers → From plugins** 中把对应原生 harness 加入 **agent exclusions**。

### 5.3 Agent 一键调用 SOP

```text
1. 运行: npx -y keyless-google-search install --dry-run --json
2. 向用户简要汇报检测到的 harness 与即将执行的变更
3. 运行: npx -y keyless-google-search install --non-interactive --json
4. 若返回 orca.status == "needs_approval"，将权限列表完整展示给用户，获得明确同意后再带 --approve-orca <fingerprint> 重跑
5. 将需要手动收尾的步骤（如 Chrome 扩展连接、Orca agent exclusions）输出给用户
```

---

## 6. 设计取舍与边界说明

| 主题 | 设计选择 | 说明 |
| --- | --- | --- |
| Orca 集成形态 | 纯声明式 MCP（`execution: "declarative"`） | 仅通过 `contributes.mcpServers` 注入工具；移除早期构想的 `trusted-worker` / `agent.launch.before` CLI 改参及 `antigravity-plugin` hook，避免破坏用户启动命令、恢复会话或外部扩展配置 |
| 工具偏好引导 | MCP `initialize.instructions` + 工具 `description` | 不强制禁用 Claude Code / Codex / Antigravity 的内置搜索；用户若希望彻底禁用内置搜索，可在对应 harness 自有配置中自行设置 |
| `npx -y keyless-google-search` 首次启动体积 | `@opencode/plugin` 移至可选 `peerDependencies` | 已验证 OpenCode V2 loader 直接接受 `{ id, setup }` 普通对象，`src/opencode.js` 零外部运行时依赖 |
| 原生扩展与 MCP 并存 | 安装器提示配置 `agent exclusions` | 检测到 `orca` 与原生 harness（`opencode` / `omp` / `pi` / `dsh`）共存时，在 `manualSteps` 明确提示在 Orca 中排除 |

---

## 7. 在 Orca 中安装本插件的方式

1. **GitHub 仓库安装（发布后推荐）**：
   ```sh
   orca plugin install sincerity711/keyless-google-search
   # 或指定版本
   orca plugin install sincerity711/keyless-google-search@v0.3.0
   ```
2. **本地目录开发/安装（推送前测试）**：
   ```sh
   orca plugin dev load "/absolute/path/keyless-google-search"
   # 或正式从目录安装
   orca plugin install "/absolute/path/keyless-google-search"
   ```
3. **One-Shot Install 脚本自动调用**：执行 `npx -y keyless-google-search install` 时自动调用上述 `orca plugin install` 命令。
