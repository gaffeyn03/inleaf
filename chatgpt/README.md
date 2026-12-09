# inleaf · ChatGPT / Codex 本地工作台

直接在 inleaf 左侧与本机已登录的 **ChatGPT / Codex** 对话，右侧实时编辑 LaTeX、查看编译 PDF 和审阅 Diff。通过官方 **Codex App Server** 复用你本机的登录态、模型与工具能力，无需额外填写 OpenAI API Key。

---

## 方式一：macOS 原生独立桌面应用（推荐）

在 macOS 上可直接将工作台打包为基于系统 WebKit（`WKWebView`）的独立桌面窗口应用（`/Applications/inleaf.app`），无需在 Chrome / Safari 中占用标签页：

```sh
npm ci --ignore-scripts
npm run build
npm run setup:tex   # 若本机已安装 MacTeX / TeX Live 可跳过
npm run macos:app
```

使用体验：
- **双击即用**：展示启动页后自动拉起带 `--auto-port` 的本地服务，并在独立窗口中呈现完整工作台（自动恢复上次打开的论文目录，也支持将任意论文文件夹直接拖放到应用图标上打开）。
- **完整系统交互**：接通 `⌘C` / `⌘V` / `⌘X` / `⌘Z` / `⌘A`、`⌘R` 刷新、`⌘+`/`⌘-` 缩放，支持系统文件选择器导入文件及原生保存框下载 PDF / ZIP；DOI、Overleaf 导入页等外部链接自动交给系统浏览器打开。
- **后台常驻与干净退出**：点红叉关闭窗口不中断后台对话，点程序坞（Dock）或顶部菜单栏绿叶图标可随时唤回主窗口、重启服务或查看日志（`~/Library/Logs/inleaf.log`）；按 `⌘Q` 退出时自动清理后台 Node 进程。

---

## 方式二：本地网页工作台（全平台通用）

需要 **Node.js 22+**、本机 **LaTeX** 工具链，以及支持 App Server 的 **Codex CLI**（macOS 自动优先使用 ChatGPT 客户端自带的 CLI，也可通过环境变量 `INLEAF_CODEX_PATH` 手动指定）。尚未登录时，请先在终端运行 `codex login` 或登录 ChatGPT 桌面端。

```sh
npm ci --ignore-scripts
npm run build
npm run setup:tex
npm run chatgpt:web -- /absolute/path/to/paper --auto-port
```

- **路径参数可选**：不传路径直接运行 `npm run chatgpt:web -- --auto-port` 时，会自动恢复上次打开的项目或展示项目切换弹窗。
- **端口控制**：默认监听 **`http://127.0.0.1:4399`**；传入 `--auto-port` 会在端口被占用时顺延尝试可用端口，也可通过 `INLEAF_PORT=4400` 固定端口。
- **自定义会话存储目录**：可用 `--chat-folder /path/to/dir` 或环境变量 `INLEAF_CHAT_HOME` 指定会话 JSON 存储位置（默认保存在 `~/.codex/inleaf/conversations/`）。

---

## 对话与工具能力

- **完整的论文工具闭环**：
  - `tree` / `read`：浏览项目结构，读取源码、图片或直接渲染查看 PDF。
  - `inspect_pdf`：将最新编译的 PDF（或项目内任意 PDF）按页码渲染为高清白底 PNG 并提取页面文本（macOS 使用原生 `PDFKit`，Linux 使用 `pdftoppm`），让 Codex 直接查看页边距、行号、公式溢出与排版细节。
  - `compile` / `diagnostics`：调用本地 TeX 工具链编译并返回结构化诊断与日志。
  - `propose_edit` / `proposals`：提交单文件或多文件完整修改建议，在工作台审阅或自动应用并支持一键撤销。
  - `rename` / `create_folder` / `trash`：支持直接重命名/移动文件与文件夹（主文件变化时自动更新配置）、新建目录及移入系统废纸篓。
- **富文本回复与图片粘贴**：支持 Markdown 渲染、代码块一键复制、点击文内文件路径直接在编辑器打开，以及在输入框直接 **`⌘V` 粘贴截图**或附带图片（最多 4 张）发送给 Codex。
- **模式感知与自动同步**：工作台的「审阅确认」与「自动应用」模式会实时同步给模型；每轮对话结束后自动刷新文件树、关闭已失效的干净标签页、重载磁盘发生变化的干净文件并更新 PDF 预览。
- **工作区与联网**：聊天会话以当前论文目录为根目录运行，保留你本机配置的 Codex 插件与联网能力，并在必要时由系统自动完成文件/命令授权；独立的文献核验任务仍运行在隔离的临时会话中，不会污染论文对话历史。

---

## 方式三：在 ChatGPT / Codex 客户端中调用插件

如果有时想直接在 ChatGPT / Codex 客户端对话窗里操作某篇论文，可以安装本地插件：

```sh
npm run chatgpt:install -- /absolute/path/to/paper
```

该命令会生成本机 `chatgpt/mcp.json`（不进入 Git 追踪），配置带绿叶品牌图标的 `inleaf@inleaf-local` 本地插件并注册到 Codex：
- 提供 `project_tree`、`read_file`、`inspect_pdf`、`compile`、`diagnostics`、`propose_edit`、`pending_edits` 7 个 MCP 工具，并附带 `workbenchUrl` 供随时切回工作台审阅 Diff 与查看 PDF。
- 切换绑定论文时重新运行一次 `chatgpt:install` 即可；需要长时间完整编辑体验，仍推荐直接使用上面的独立桌面应用或 `chatgpt:web`。

---

## 安全性与数据说明

- 本地服务仅监听 `127.0.0.1` 回环地址，所有网页接口校验 `Host`、`Origin` 与会话 `HttpOnly Cookie`，Codex App Server 通信走私有 stdio，不向网页暴露任何认证令牌或控制端口。
- 网页端支持按论文切换关联的「聊天工作目录」（设置 → 聊天设置）和同步客户端在同一论文文件夹中创建的会话历史，详见 [文件与聊天验收](../docs/qa-file-lifecycle.md)。
