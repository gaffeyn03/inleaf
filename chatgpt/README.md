# inleaf · ChatGPT 本地工作台

直接在 inleaf 网页左侧聊天，右侧写作、查看 PDF 和确认 AI 修改。通过官方 Codex App Server 连接本机登录与模型能力，不需要每次到 ChatGPT 客户端选择插件，也不需要另填 OpenAI API key。

## 启动网页工作台

需要 Node.js 22+、可用的本机 LaTeX 和支持 App Server 的 Codex CLI。macOS 优先使用 ChatGPT 客户端自带的 CLI；也可设置 `INLEAF_CODEX_PATH` 指向自己的 CLI。当前在客户端附带的 0.167.0-alpha.3.2 验证，其他版本以实际协议兼容性为准。

源码安装：

```sh
npm ci --ignore-scripts
npm run build
npm run setup:tex
npm run chatgpt:web -- /absolute/path/to/paper
```

下载的 Release 包已包含构建结果和运行依赖，配置好 LaTeX 后直接运行最后一条命令。打开终端打印的本机地址，在左侧“对话”中提问、选择模型与推理等级，支持多轮回复、停止和新建论文对话。尚未登录时，先在本机运行 `codex login`；工作台不会读取或向网页传递登录令牌。

模型列表来自当前账号可用的 Codex 模型，不保证与 ChatGPT 普通聊天界面的模型列表相同。论文聊天独立于已有的 ChatGPT 对话，不嵌入或控制任意现有客户端窗口。对话历史与线程标识保存在项目 `.inleaf/chatgpt-chat.json`，重新打开可继续；不随 Overleaf ZIP 发布。

本地服务只监听回环地址，网页请求检查来源与会话 Cookie。聊天桥接使用私有 stdio，不公开 App Server 控制端口。只向该论文会话提供受限的 inleaf 工具；宿主命令执行关闭，执行环境必须是只读，权限请求不自动放行。AI 可读取、编译和提出 Diff，论文写入仍需在工作台勾选确认，应用前建立恢复点。

## 可选：在 ChatGPT 客户端聊天中调用

如果更习惯在客户端对话中工作，可额外安装本地插件：

```sh
npm run chatgpt:install -- /absolute/path/to/paper
```

它生成本机 `chatgpt/mcp.json`，通过官方 `codex plugin` CLI 注册来源并安装启用。刷新插件页，选择 inleaf 本地来源，在新对话中选择插件。仅运行 `chatgpt:configure` 会生成配置，不会安装。需要保留完整安装目录，切换绑定论文时重跑安装命令；生成配置不进入 Git 或下载包。

工具包括 `project_tree`、`read_file`、`compile`、`diagnostics`、`propose_edit`、`pending_edits`。工具返回本机工作台地址，用它看 PDF 和确认 Diff。没有远程 `apply`、`save` 或 `delete` 工具。当前使用 stdio 的本地插件，不是公开商店上架；普通网页聊天不能启动本机进程。

MCP 客户端关闭后，它启动的临时工作台也会结束；要持续在浏览器工作，使用上面的 `chatgpt:web` 独立启动方式。

## 使用边界

联网聊天会将用户输入及工具读取的论文内容发送给所连接的模型。离线编辑和已安装宏包的本地编译仍可使用。文献面板可通过 Crossref 核验；DSH 内置搜索在 DSH 版本中使用。检索不到来源不等于文献虚构。

集成依据 [官方 App Server 文档](https://learn.chatgpt.com/docs/app-server) 与 [本地插件配置](https://developers.openai.com/plugins/build/plugins#install-a-local-plugin-manually)。验证结果见 [文件与聊天验收](../docs/qa-file-lifecycle.md)。
