<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://github.com/user-attachments/assets/05d8f517-60e8-41ff-ae38-3fe51617cf1c">
    <img src="https://github.com/user-attachments/assets/64f7b4e0-c938-4d7b-b959-8d9e986b351d" width="88" alt="inleaf">
  </picture>
</p>

<h1 align="center">inleaf</h1>
<p align="center">把 Overleaf 与 Prism 的 LaTeX 写作体验带到本地。</p>

[下载](https://github.com/gaffeyn03/inleaf/releases/latest) · [使用说明](docs/workbench.md) · [GPT / Codex 版](chatgpt/README.md)

inleaf 是一个本地 LaTeX 写作工作台，支持 DeepSeek Harness（DSH）和 GPT / Codex。打开普通论文文件夹，在同一界面编辑源码、预览 PDF、与 Agent 对话。源文件保存在本机，日常编辑和编译可离线完成。

![当前工作台：文件树、LaTeX 编辑与本地 PDF 预览](https://github.com/user-attachments/assets/f43b55e5-824f-439c-a385-da03cbc2fc54)

## 功能

| 功能          | 内容                                                                                   |
| ------------- | -------------------------------------------------------------------------------------- |
| 文件管理      | 系统文件夹选择器，新建文件和文件夹，✓ / Enter 创建、× / Esc 取消，导入、重命名、复制、剪切、粘贴、移到系统废纸篓     |
| 编辑器        | 多文件标签、语法高亮与补全、自动保存、搜索替换、跨文件搜索、章节大纲、常用快捷键       |
| 编译预览      | 本地 LaTeX 编译、实时编译开关、PDF 缩放与 SyncTeX 双向定位，预览页内查看日志和修复错误 |
| AI 写作       | 项目对话与历史、模型和思考强度选择，读取论文、解释公式、修改格式、润色和编译排错       |
| 修改确认      | AI 修改先展示 Diff，可选择片段应用或拒绝，应用前创建恢复点                             |
| 文献核验      | 逐条或批量检查疑似幻觉引用，独立选择核验模型，查看字段对照和来源                       |
| Overleaf 协作 | 导出 ZIP 上传，下载 source ZIP 后导回，三方比较、处理冲突并更新本地项目                |
| 写作工具      | 公式源码与渲染对照、版本快照、本地笔记、六种主题，可调整和收起左侧栏                   |
| 资源预览      | 图片和 PDF 在中间文件标签打开，图片支持滚轮缩放与拖动平移                              |

## Agent 对话

在左侧“对话”中选择模型和思考强度，直接提问、查看历史或新建会话。Agent 可按需读取项目、解释公式、调整格式和编译排错，修改通过 Diff 确认。DSH 版连接宿主 Agent，GPT 版连接本机 Codex 账号。拖动边界调整侧栏宽度，左上角可整体收起。

![当前对话界面：项目历史、模型选择、思考强度与聊天输入框](https://github.com/user-attachments/assets/cbf70679-67d6-434b-858c-7cd5b1822568)

## 逐条核验参考文献

在 Tools → 文献中导入 BibTeX 选区、当前 `.bib` 或外部文件，选择模型与思考强度，核验所选条目。

- 综合 Crossref、DOI 注册记录和网页检索，优先核对出版社、期刊、会议等官方来源。
- 由模型结合来源判读题名、作者、年份和 DOI，识别作者缩写、姓名顺序及预印本与正式发表版本差异。
- 每条结果保留字段对照、判断依据和来源链接。支持批量核验，已展开的详情保持展开。

DSH 版可使用 DeepSeek Search / Fetch 或 DSH 网页服务，GPT 版使用 Codex 内置网页检索，也可复用 DeepSeek 接口。Google Scholar 是补充复核入口。检索不到来源不等于文献虚构，核验结论供作者复核。

![当前文献面板：独立模型与思考强度选择、核验结论和字段对照](https://github.com/user-attachments/assets/8403bb57-e32e-4d6a-83be-5363aba8f4c6)

## 与 Overleaf 往返协作

1. **上传**：点击“Overleaf 协作”，预览文件清单并生成 ZIP，打开 Overleaf 导入，也可下载 ZIP 手动上传。确认创建成功后保存基准。
2. **协作**：在 Overleaf 中与导师、合作者编辑，完成后下载 source ZIP。
3. **导回**：在同一入口导入 ZIP，对比发布基准、本地修改和 Overleaf 修改。选择文件、解决冲突，确认后备份并更新本地项目，可选择同步项目名称。

同步通过手动 ZIP 往返完成。本地笔记和 Overleaf 评论分别保留。

## 安装 DSH 版

从 [Releases](https://github.com/gaffeyn03/inleaf/releases/latest) 下载 `dsh-inleaf-*.tgz`，解压并保留目录，运行安装入口。

| 系统        | 安装入口                                             |
| ----------- | ---------------------------------------------------- |
| macOS       | 双击 `install.command` 或运行 `sh install.sh`        |
| Linux       | 运行 `sh install.sh`                                 |
| Windows x64 | 安装 Node.js 22+，在 PowerShell 运行 `./install.ps1` |

安装器检查并复用现有 LaTeX。缺失时自动下载官方 TinyTeX、核验 SHA-256，安装常用中文、数学、字体和文献宏包，再注册 DSH 插件。安装后在 DSH 插件页启用 inleaf。

运行安装入口才会配置环境。安装到用户目录，无需管理员权限，不修改系统 PATH。首次安装需要联网，特殊模板的额外宏包仍需另装。macOS 可复用 DSH 自带的 Node，其他情况需要 Node.js 22+。

从源码安装：

```sh
git clone https://github.com/gaffeyn03/inleaf.git
cd inleaf
npm run setup
```

## 启动 GPT / Codex 版

需要 Node.js 22+、已登录且支持 App Server 的 Codex CLI 或桌面客户端。源码目录中运行：

```sh
npm ci --ignore-scripts
npm run build
npm run setup:tex
npm run chatgpt:web -- /absolute/path/to/paper
```

打开 **[http://127.0.0.1:4399](http://127.0.0.1:4399)**，可直接在工作台聊天、切换模型、查看历史、编译和审阅 Diff。Release 包已包含运行依赖和界面，配置 LaTeX 后可直接运行最后一条命令。

也可运行 `npm run chatgpt:install -- /absolute/path/to/paper`，在客户端聊天中选择本地插件。聊天工作目录可单独设置，原始会话由 Codex 管理。客户端侧栏项目归组仍可能需要手动调整。详见 [GPT / Codex 使用说明](chatgpt/README.md)。

## 开发与说明

```sh
npm ci --ignore-scripts
npm run build
npm test
npm run release:pack
```

- `npm run doctor` 检查环境，`npm run setup:tex` 单独配置 LaTeX。
- `npm start` 启动基础独立工作台，默认同样使用 **4399**，AI 对话使用 DSH 或 GPT 入口。
- 当前主要在 macOS + DSH / Codex 上实机验证，Linux 和 Windows 仍需更多实机测试。
- 编辑与本地编译无需云服务，AI 对话和文献检索需要联网，并将相关输入发送给所选服务。

[快捷键与数据位置](docs/workbench.md) · [文件与聊天验收](docs/qa-file-lifecycle.md) · [写作演练](docs/qa-writing-rehearsal.md) · [贡献指南](CONTRIBUTING.md)

[MIT](LICENSE)。依赖许可见 [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt)。inleaf 为独立项目，与 Overleaf、OpenAI / Prism、DeepSeek 无隶属关系。
