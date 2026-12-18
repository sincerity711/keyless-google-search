# Keyless Google Search

通过已登录 Chrome 的 [OpenCLI](https://github.com/jackwener/opencli) 搜索 Google 并兜底抓取网页，为 OpenCode、omp、Pi 和 DeepSeek Harness (`dsh`) 提供 Google AI 模式回答、普通搜索结果以及浏览器页面抓取（`web_fetch` / `read` 兜底）。无需 Google Search API 密钥。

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
默认返回 5 条普通搜索结果；omp/Pi 调用工具时可传 `limit`（1–100）。AI 模式需等待 Google 生成，超时 60 秒；普通搜索及 AI 模式分别运行。

## 发布 npm

GitHub Release 发布时，`.github/workflows/publish.yml` 使用 npm Trusted Publishing 发布与 `package.json` 版本一致的 `v<version>` 标签；也可手动对该标签运行工作流。首次需先在 npm 创建该包，并在包设置的 Trusted Publisher 中授权 `sincerity711/keyless-google-search` 的 `publish.yml`，允许 `npm publish`。工作流不需要 npm token。
