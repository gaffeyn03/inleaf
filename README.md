<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/inleaf-white.svg">
    <img src="assets/brand/inleaf-color.svg" width="88" alt="inleaf">
  </picture>
</p>

<h1 align="center">inleaf</h1>
<p align="center"><strong>本地优先的 AI LaTeX 论文写作工作台</strong><br>支持 ChatGPT / Codex（macOS 独立桌面应用与本地网页端）以及 DeepSeek Harness（DSH）</p>

<p align="center">
  <a href="https://github.com/gaffeyn03/inleaf/releases/latest">下载安装包</a> ·
  <a href="chatgpt/README.md">ChatGPT / Codex 指南</a> ·
  <a href="docs/workbench.md">快捷键与技术说明</a>
</p>

---

**inleaf** 把流畅的 LaTeX 编辑、实时编译预览、AI 论文对话、排版视觉检查、文献防幻觉核验与 Overleaf 协作整合到本地文件夹工作流中。所有 `.tex`、`.bib` 与图表都在你自己的硬盘里，日常编辑和编译可完全离线运行，不强制绑定任何云端托管服务。

![inleaf 工作台：项目文件树、LaTeX 源码编辑与本地 PDF 实时预览](docs/workspace.jpg)

## 核心亮点

- **原生独立的桌面体验**：在 macOS 上可一键打包为基于系统 WebKit（`WKWebView`）的 `/Applications/inleaf.app` 独立窗口应用，带绿叶图标与状态栏菜单，不依赖外部浏览器标签页；也可通过 `http://127.0.0.1:4399` 在任意系统浏览器中使用。
- **即开即写的本地工作台**：支持系统文件夹选择、多文件标签与完整文件树管理（新建、重命名、复制、剪切、粘贴、移至系统废纸篓）、跨文件搜索、章节大纲、KaTeX 公式即时预览，以及 `latexmk` / `XeLaTeX` / `LuaLaTeX` / `pdfLaTeX` / `Tectonic` 编译与 SyncTeX 双向跳转。
- **真正“看得懂排版”的 AI 助手**：
  - **ChatGPT / Codex 版**直接复用本机已登录的 ChatGPT / Codex 账号与模型（无需额外填写 API Key），**DSH 版**无缝接入宿主 Agent。
  - **能直接看 PDF 与截图**：AI 可通过 `inspect_pdf`（或直接 `read` PDF/图片）将编译生成的 PDF 页面渲染为高清图像进行视觉排查（页边距、行号、公式溢出、图表错位一目了然），聊天框也支持直接 **`⌘V` 粘贴截图**或附带图片提问。
  - **能整理文件结构**：支持由 AI 直接协助新建文件夹（`create_folder`）、重命名/移动（`rename`，同步更新主文件配置）以及清理冗余文件（`trash`）。
  - **实时进度与可点击响应**：对话中实时展示工具执行进度（如扫描项目、渲染 PDF、编译中、联网检索等），回复支持完整 Markdown、代码块一键复制，点击文件名可直接跳转打开。
- **可控、可撤销的修改闭环**：
  - **审阅确认模式（默认）**：AI 通过 `propose_edit` 提交完整 Diff，支持宽屏对比审阅、按文件或按片段勾选应用，也支持全部应用。
  - **自动应用 + 一键撤销**：可按需开启「自动应用」，每次写入前都会生成带哈希校验的事务备份，随时一键撤销回滚；对话结束后自动刷新文件树、已打开的未修改标签页与最新 PDF 预览。
- **多源交叉验证文献真伪**：在 `Tools → 文献` 导入 `.bib` 或选区，结合 **Crossref**、**DOI 注册记录**与真实网页检索（Codex 网页检索 / DeepSeek Search & Fetch），由所选模型给出字段逐项对照与原始来源链接，支持批量核验。
- **Overleaf 往返协作 & 六套精调主题**：支持带发布基准的三方冲突合并（ZIP 导出/导回，保留本地笔记，排除敏感配置），内置 6 套通过高对比度校验的主题（Prism 深色、inleaf 浅色、GitHub 浅色、Nord、暖纸浅色、静夜青灰）。

---

## 快速上手

> **前置环境**：Node.js 22+，以及本机 LaTeX 工具链（若未安装可运行 `npm run setup:tex` 自动配置 TinyTeX）。

### 方式一：macOS 原生独立桌面应用（推荐）

需要本机已登录 ChatGPT 客户端或 Codex CLI：

```sh
git clone https://github.com/gaffeyn03/inleaf.git
cd inleaf
npm ci --ignore-scripts
npm run build
npm run setup:tex   # 若本机已有 MacTeX / TeX Live 可跳过
npm run macos:app
```

构建完成后会在 `/Applications/inleaf.app` 生成带绿叶图标的独立桌面应用：
- 双击打开即自动启动本地服务并在原生窗口加载工作台（恢复上次论文目录，也支持把论文文件夹拖放到应用图标上打开）。
- 遇到 `4399` 端口占用时自动顺延可用端口；支持 `⌘C/V/X/Z`、`⌘R` 刷新、文件导入与 PDF/ZIP 原生保存框；关闭窗口后台保持运行，`⌘Q` 彻底退出。

### 方式二：ChatGPT / Codex 本地网页工作台

适合跨平台（macOS / Linux / Windows）使用，直接在浏览器左栏聊天、右栏写论文：

```sh
npm run chatgpt:web -- /absolute/path/to/paper
```

- 省略路径参数时自动恢复上次打开的论文；加 `--auto-port` 可在端口占用时自动切换端口，也可用 `INLEAF_PORT=4400` 指定端口。
- 若希望同时在 **ChatGPT / Codex 桌面端对话** 中 `@inleaf` 调用工具联动工作台，可运行：
  ```sh
  npm run chatgpt:install -- /absolute/path/to/paper
  ```
- 详细配置与说明见 [chatgpt/README.md](chatgpt/README.md)。

### 方式三：DeepSeek Harness（DSH）插件

从 [Releases](https://github.com/gaffeyn03/inleaf/releases/latest) 下载发布包解压并保留目录，运行对应系统安装入口（源码目录也可直接运行 `npm run setup`）：

| 系统        | 安装方式                                             |
| ----------- | ---------------------------------------------------- |
| macOS       | 双击 `install.command` 或终端运行 `sh install.sh`    |
| Linux       | 运行 `sh install.sh`                                 |
| Windows x64 | 安装 Node.js 22+ 后在 PowerShell 运行 `./install.ps1` |

安装器会复用现有 LaTeX 或自动拉取带 SHA-256 校验的 TinyTeX，并将插件注册到 DSH。

---

## 界面与工作流一览

<details open>
<summary><strong>AI 论文对话、文献核验与 Overleaf 协作细节</strong></summary>

1. **AI 对话与视觉排查**
   - 左侧栏可在文件树（`Files`）与 AI 对话（`对话`）间切换，支持多历史会话切换、新建会话与恢复客户端同项目历史。
   - 当论文出现格式/行号/溢出等问题时，可直接让模型检查对应 PDF 页码（支持 macOS 原生 `PDFKit` 与 Linux `poppler-utils` 渲染）或直接粘贴截图对比。

![对话界面：多轮历史、模型与思考强度选择、待应用 Diff 与自动应用控制](docs/chat.jpg)

2. **逐条核验参考文献**
   - 独立选择核验模型与思考强度，自动比对题名、作者缩写/姓名顺序、年份、期刊会议及预印本正式发表版本差异，结论明确区分“已核实 / 信息不一致 / 暂未核实 / 核验失败”，并保留可验证的来源网址。

![文献核验面板：字段逐项对照与来源依据](docs/citations.jpg)

3. **Overleaf ZIP 往返协作**
   - 点击顶栏「Overleaf 协作」生成受限安全的源码 ZIP（自动排除 `.git`、`.inleaf`、构建缓存与环境变量密钥），支持一键跳转 Overleaf 导入或本地下载，并记录发布基准快照；合作者修改后导回 ZIP 时自动执行三方对比与冲突合并。

</details>

---

## 隐私、备份与数据位置

- **本地回环隔离**：本地 HTTP 服务仅监听 `127.0.0.1`，通过 `Host` / `Origin` 与会话 `HttpOnly Cookie` 校验请求；仅在联网对话或文献核验时向所选模型/检索服务发送必要文本或附图，日常编辑与离线编译不依赖云端。
- **原子事务与恢复点**：每次应用 AI 修改、撤销或导入 ZIP 前都会备份涉及文件到项目内的 `.inleaf/backups/`，写入失败自动回滚，并在重启时继续恢复未完成事务。
- **数据位置**：
  - 项目自身构建缓存、备份与配置：`论文目录/.inleaf/`（Overleaf 发布与文件树默认隐藏/排除）。
  - ChatGPT 会话缓存：`~/.codex/inleaf/conversations/`（可用 `--chat-folder` 或 `INLEAF_CHAT_HOME` 自定义）。
  - 桌面应用日志（macOS）：`~/Library/Logs/inleaf.log`。

---

## 开发与测试

```sh
npm ci --ignore-scripts
npm run build         # 构建 DSH 模块 (client.js) 与独立工作台产物 (web/)
npm test              # 运行全量单元测试 (node --test test/*.test.js)
npm run doctor        # 检查 Node / TeX / Codex 运行环境
npm run release:pack  # 生成发布归档包及 SHA256SUMS
```

更多快捷键与内部接口详情见 [docs/workbench.md](docs/workbench.md) 与 [docs/qa-file-lifecycle.md](docs/qa-file-lifecycle.md)。

## 许可

[MIT](LICENSE) · 第三方依赖许可见 [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt)。inleaf 为独立开源项目，与 Overleaf、OpenAI / ChatGPT、DeepSeek 无隶属关系。
