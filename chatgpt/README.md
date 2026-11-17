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

模型列表来自当前账号可用的 Codex 模型，不保证与 ChatGPT 普通聊天界面的模型列表相同。论文聊天会关联到以论文文件夹为根目录的本机 Codex 项目，客户端可以打开同一个文件夹，网页和客户端使用相同的线程标识。客户端在该项目中新建的会话及新增历史，会在网页打开对话时同步为本地 JSON；不会导入其他项目的聊天。普通 ChatGPT 云聊天不属于此本地项目机制。会话缓存默认保存在 Codex 数据目录的 `inleaf/conversations/`，每个会话一个 JSON 文件，包含完整消息和线程标识。左侧会话历史可以切换并继续聊天，新建对话保留旧会话；项目中的旧聊天状态会自动迁移保留，不随 Overleaf ZIP 发布。拖动侧栏右边界可调整宽度，也支持选中分隔条后使用左右方向键；宽度在本机记住。

默认地址为 **http://127.0.0.1:4399**。用 `INLEAF_PORT` 可指定其他端口（设为 `0` 则自动分配）；端口已被占用时会明确提示，不会悄悄换地址。

可以单独指定会话文件夹，例如放在插件安装目录下：

```sh
npm run chatgpt:web -- /absolute/path/to/paper --chat-folder /absolute/path/to/inleaf/conversations
```

也可设置 `INLEAF_CHAT_HOME`，供网页入口和客户端 MCP 插件共同使用。切换存储目录不会删除原目录。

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

联网聊天会将用户输入及工具读取的论文内容发送给所连接的模型。离线编辑和已安装宏包的本地编译仍可使用。

文献面板可以独立选择当前 Codex 账号可用的核验模型与思考强度。核验结合 Crossref、DOI 注册记录和 Codex 内置网页检索，优先读取出版社、期刊、会议和预印本来源，再由所选模型判读作者缩写、姓名顺序和发表版本差异。每条结论保留字段对照与来源，批量核验时已经展开的内容保持展开。核验任务使用临时会话，不写入论文聊天历史。只有网页工具实际返回或打开的 URL 才能成为检索证据，核验会发送所选书目信息。

如果运行环境设置了 `DEEPSEEK_API_KEY`，检索也可复用 DeepSeek Search/Fetch，接口失败时回退到 Codex 网页检索。未登录或模型不可用时仍可使用元数据核验。检索不到来源不等于文献虚构。

集成依据 [官方 App Server 文档](https://learn.chatgpt.com/docs/app-server) 与 [本地插件配置](https://developers.openai.com/plugins/build/plugins#install-a-local-plugin-manually)。验证结果见 [文件与聊天验收](../docs/qa-file-lifecycle.md)。

## 工作目录与记录目录

聊天“工作目录”可以单独指定，与论文源目录、记录存储目录不是同一概念。在设置中展开“聊天设置”，点击“选择文件夹”调用系统选择器；“在 Codex 中打开”使用官方 CLI 打开该文件夹。新轮次使用所选 cwd，原始记录由 Codex 管理，inleaf 历史缓存默认位于 `~/.codex/inleaf/conversations/`。论文目录只保存关联信息，旧 JSON 副本不会自动删除。

**客户端左栏限制：** 此版本客户端的侧栏项目关联与 App Server projectId 是两套机制；设置 projectId 不保证左栏自动归组。网页新建的会话仍可能需要在客户端移入已打开的文件夹项目。之前 0.8.1 对“自动归组”的描述不准确，以此说明为准。
