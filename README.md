<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://github.com/user-attachments/assets/40d5a676-db65-4b71-914d-c643f0ba4e21">
    <img src="https://github.com/user-attachments/assets/ea12d65d-0a30-49ed-9e7d-a90b6b186531" width="100" alt="inleaf logo">
  </picture>
</p>

<h1 align="center">inleaf</h1>
<p align="center">把熟悉的 LaTeX 在线写作体验，带回本地工作台。</p>

[安装](#安装) · [使用说明](docs/workbench.md) · [English](#english) · [MIT](LICENSE)

inleaf 是 DeepSeek Harness（DSH）中的本地 LaTeX 写作工作台，借鉴 Overleaf 与 Prism 的简洁布局，把编辑、编译、PDF 预览与 DSH 对话连接在同一个工作流中。打开普通文件夹就能开始写作，源文件保存在自己电脑上；日常编辑和本地编译无需登录云端服务。

一个人写作时，专注本地；需要多人协作时，把项目交给 Overleaf，完成后再把修改带回来。

![inleaf 写作工作台](https://github.com/user-attachments/assets/55f63bec-88ac-4df5-8299-20b7b5fc2897)

## 写作所需，放在一起

- **编辑与预览**：多文件标签、LaTeX 语法高亮与补全、搜索替换、章节大纲和自动保存。
- **AI 对话**：左侧内嵌 DSH 对话，和 DSH 对话面板共享同一会话；也可在 DSH 面板打开。Agent 通过 inleaf 工具读取和编译论文，修改以 Diff 回到工作台审阅，应用前创建恢复点。
- **编译与公式**：支持本机 LaTeX 工具链。编译出错时，在预览区域查看日志、定位错误并请 AI 协助修复；公式面板可对照 LaTeX 源码与渲染效果。
- **版本与笔记**：为阶段性进展保存命名快照，对文件或选区添加自己的修改笔记。
- **简洁界面**：界面基本与 prism 功能相同，上手即用。

## 添加核查幻觉引用功能

AI 生成的参考文献（参考文献编辑建议自行完成）可能看似完整，却存在虚构 DOI、题名拼接或作者年份不匹配，google scholar查找的也有时会有问题。inleaf 的文献面板让核验回到可追溯的来源：

1. 从 BibTeX 选区、当前文件或外部 `.bib` 文件导入参考文献，勾选需要核验的条目。
2. 在文献页单独选择核验模型与思考强度；使用 DeepSeek Search/Fetch API、Crossref 和 DOI 注册记录搜索并读取来源，优先核对出版社、期刊或会议官方页面，Google Scholar 只是补充来源。
3. 逐条查看“已核实”“信息不一致”“暂未核实”或“核验失败”的结果、字段对比和来源链接。

模型结合来源给出最终结论，允许作者缩写、姓名顺序、中间名省略，以及有证据支持的预印本与正式发表版本差异；不会因为纯格式差异把真实文献留在“暂未核实”。每个 AI 结论都附带引用的来源编号。

DeepSeek 新接口复用 DSH 凭据服务或启动环境中的 `DEEPSEEK_API_KEY`，密钥不进入网页或项目文件。没有可用密钥或接口暂不可用时自动回退到 DSH 已配置的网页服务；未配置模型时仍可执行元数据核验。接口说明见 [DeepSeek Search & Fetch](https://api-docs.deepseek.com/guides/search/)。

**检索不到不等于文献虚构。** 核验用于发现疑似幻觉引用和书目信息错误，保留证据供作者判断。运行核验需要联网，所选书目信息会发送到相应检索服务及 DSH 配置的模型。

## 本地写作，Overleaf 协作

需要与导师或合作者一起修改时，无需改变平时的本地写作方式：

1. **带出去**：预览待发布文件清单，排除构建产物、缓存和敏感配置后生成 ZIP，在浏览器中导入 Overleaf；也可下载 ZIP 手动上传。确认创建成功后保存发布基准。
2. **一起修改**：在 Overleaf 中使用原有的在线协作流程。
3. **带回来**：从 Overleaf 下载 source ZIP，在 inleaf 中导入。工作台比较发布基准、当前本地版本和导入版本，展示新增、修改、删除与冲突。
4. **接着写**：选择应用的文件、解决冲突，确认后备份并更新本地项目。导入时也可选择同步项目名称，然后重新编译继续写作。

这是可预览、可确认的 **ZIP 往返同步**，不是后台实时同步。同步内容是项目源文件；inleaf 的本地笔记与 Overleaf 评论不会互相同步。

## 安装

需要 DeepSeek Harness Desktop。当前在 **macOS / DSH 0.2.2-rc.1** 上验证；独立模式及安装代码支持 macOS、Linux 与 Windows x64，其他平台尚需更多实机验证。

### 下载即用包（推荐）

在 [Releases](https://github.com/gaffeyn03/inleaf/releases/latest) 下载 `dsh-inleaf-*.tgz`，解压并保留文件夹。包内包含已构建的界面，无需安装前端依赖。

- **macOS**：双击 `install.command`；也可以在该目录运行 `sh install.sh`。
- **Linux**：在该目录运行 `sh install.sh`。
- **Windows x64**：安装 [Node.js 22+](https://nodejs.org/)，在 PowerShell 中运行 `./install.ps1`。

安装入口会显示计划，确认后自动：

1. 检查并复用现有完整 LaTeX 环境。
2. 缺失时从 [TinyTeX 官方发布](https://github.com/rstudio/tinytex-releases) 下载对应平台的发行版，核验 SHA-256，安装到用户目录。
3. 配置 XeLaTeX、pdfLaTeX、latexmk、BibTeX/Biber，以及中文、数学、常用字体和文献基础包。
4. 验证环境并将插件注册到 DSH 的 `desktop` profile。

安装后在 DSH 插件页启用 **inleaf**。请保留安装目录；DSH 使用本地链接加载它。macOS 安装器可使用 DSH 自带 Node 运行时，其他情况需要 Node.js 22+。网络下载可能需要几分钟及数百 MB 空间。

**下载文件本身不会执行程序；运行安装入口后才配置环境。** 无需管理员权限，不修改系统 PATH，不覆盖现有 TeX。TinyTeX 位于 `~/.dsh/inleaf/runtime/TinyTeX`，其路径记录在 `~/.dsh/inleaf/environment.json`；设置 `DSH_HOME` 可更换位置。后续本地编辑与已安装宏包的编译可离线使用。特定模板的额外宏包仍需安装。

### 从源码安装

```sh
git clone https://github.com/gaffeyn03/inleaf.git
cd inleaf
npm run setup
```

源码安装需要 Node.js 22+ 和 npm。安装器会使用锁定依赖构建界面，再配置环境和 DSH。可重复运行，完整环境会复用。

```sh
npm run doctor                         # 只检查，不下载
npm run setup:tex                       # 只配置 LaTeX
npm run setup -- --yes                  # 接受计划，自动安装
npm run setup -- --skip-tex             # 使用自己的 LaTeX
npm run setup -- --standalone           # 配置独立模式，不注册 DSH
npm start                              # http://127.0.0.1:3210
```

独立模式支持本地写作、编译和 ZIP 工作流；DSH Agent 对话、AI 模型与内置搜索在 DSH 内使用。完整功能、快捷键和数据保存位置见 [使用说明](docs/workbench.md)。

## ChatGPT 本地版

另提供 [ChatGPT 本地工作台](chatgpt/README.md)。运行 `npm run chatgpt:web -- /absolute/paper-folder`，打开本机地址，即可在左侧直接聊天、选择模型、编译排错和提出 Diff；通过官方 Codex App Server 使用本机已登录的账号能力，无需每次到客户端选择插件。聊天可指定独立工作目录，记录默认留在 Codex 数据目录。网页可读取历史，但客户端左栏归组目前仍需在客户端确认，不能仅靠 App Server projectId 自动完成。修改仍在工作台确认。

需要支持 App Server 的 Codex CLI 或 ChatGPT 桌面客户端；普通网页聊天不能启动本机进程。喜欢在客户端聊天中使用的用户，也可选择 `npm run chatgpt:install -- /absolute/paper-folder` 安装本地插件。此版本未上架公开商店。

ChatGPT 版共用相同的编辑器与 Tools 界面。文献页支持独立选择 Codex 模型及思考强度，通过内置网页检索与 Crossref、DOI 来源取得证据，再由模型给出核验结论；核验任务使用临时会话，论文聊天历史单独保留。

[写作演练记录](docs/qa-writing-rehearsal.md) 覆盖分文件论文、公式、BibTeX、真实编译、Diff 确认与 ZIP 往返。

[文件与安装验收](docs/qa-file-lifecycle.md) 记录新建、导入、重命名、复制、移动、系统废纸篓恢复，以及本地插件安装和 MCP 到工作台的验证结果。

## 开发

```sh
npm ci --ignore-scripts
npm run build
npm test
npm run release:pack
```

Node.js 22+。Host 入口是 `index.js`，React 界面在 `src/`，编译、合并、文件安全和安装逻辑在 `lib/`。`client.js` 和 `web/` 是构建产物，只随 Release 包分发。CI 覆盖三种操作系统；检测到本机 TeX 时会执行真实编译测试。提交前请阅读 [CONTRIBUTING.md](CONTRIBUTING.md)。

## English

inleaf brings an Overleaf- and Prism-inspired writing experience to a local LaTeX workbench inside DeepSeek Harness. Keep ordinary source files on your computer, edit alongside a live PDF preview, and use DSH's models for writing assistance with reviewable diffs. It includes formula previews, local versions and personal notes, six themes, and DSH's built-in Agent conversation for writing assistance.

Choose a bibliography verification model and reasoning effort independently. inleaf retrieves Crossref and DOI metadata, searches and reads pages through DeepSeek's Search/Fetch APIs (falling back to DSH's web services), and prioritizes publisher, journal and conference records. The model makes the final evidence-backed decision, accepting normal author-name variations and supported publication-version differences. Results retain source links and field comparisons. Missing search results are not proof of fabrication.

When collaboration is needed, export the project to Overleaf and save a baseline. Download the edited source ZIP afterward, preview a three-way comparison, resolve conflicts, and bring the changes back into your local project. This is an explicit ZIP round trip, not live background synchronization; notes are local to each workspace.

Download the prebuilt `.tgz` from [Releases](https://github.com/gaffeyn03/inleaf/releases/latest), extract it, then run `sh install.sh` on macOS/Linux or `./install.ps1` on Windows x64. The installer reuses an existing complete TeX installation or downloads an official TinyTeX release, verifies its SHA-256, installs common English/Chinese/math/bibliography packages in a user-owned directory, and registers the DSH plugin. It needs network access during setup. A downloaded file cannot configure your computer until you run its installer.

For a source checkout, use Node.js 22+ and run `npm run setup`. AI functionality uses DSH's configured models; standalone mode does not include a model backend. Native desktop behavior has been verified on macOS with DSH 0.2.2-rc.1; Linux/Windows need further end-to-end field testing.

## License & credits

MIT for inleaf code and original logo. Bundled dependencies retain their licenses in [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt). TinyTeX/TeX Live are downloaded separately and retain their own licenses. inleaf is an independent project; it is not affiliated with OpenAI/Prism, Overleaf, or DeepSeek. Theme references and feature boundaries are documented in [使用说明](docs/workbench.md#配色).
