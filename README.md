<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/inleaf-white.svg">
    <img src="assets/brand/inleaf-color.svg" width="100" alt="inleaf logo">
  </picture>
</p>

<h1 align="center">inleaf</h1>
<p align="center">Local LaTeX writing, PDF preview, and reviewable AI edits inside DeepSeek Harness.</p>

[English](#english) · [中文](#安装) · [MIT](LICENSE)

本地优先的 LaTeX 写作工作台。左侧文件与聊天，中间源码和模型输入框，右侧直接预览 PDF。支持六套配色，深色模式使用白色品牌图标。

- 本地项目、自动保存、源码补全、双向 PDF 定位、实时编译。
- 使用 DSH 配置的模型和搜索；修改先预览 Diff，确认后写入并备份。
- Tools 提供项目信息、版本、评论和有来源证据的文献核验。
- Overleaf ZIP 导出/导入、发布基准与三方比较。

![Prism 深色工作台](docs/workspace.jpg)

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

独立模式支持本地写作、编译和 ZIP 工作流；AI 模型与内置搜索由 DSH 提供。完整功能、快捷键和数据保存位置见 [使用说明](docs/workbench.md)。

## 开发

```sh
npm ci --ignore-scripts
npm run build
npm test
npm run release:pack
```

Node.js 22+。Host 入口是 `index.js`，React 界面在 `src/`，编译、合并、文件安全和安装逻辑在 `lib/`。`client.js` 和 `web/` 是构建产物，只随 Release 包分发。CI 覆盖三种操作系统；检测到本机 TeX 时会执行真实编译测试。提交前请阅读 [CONTRIBUTING.md](CONTRIBUTING.md)。

## English

inleaf is a local-first LaTeX workbench for DeepSeek Harness. It provides a source editor, live compilation, PDF preview with SyncTeX, model selection, reviewable AI diffs, local comments and versions, bibliography verification with evidence, and an Overleaf ZIP round trip with three-way comparison.

Download the prebuilt `.tgz` from [Releases](https://github.com/gaffeyn03/inleaf/releases/latest), extract it, then run `sh install.sh` on macOS/Linux or `./install.ps1` on Windows x64. The installer reuses an existing complete TeX installation or downloads an official TinyTeX release, verifies its SHA-256, installs common English/Chinese/math/bibliography packages in a user-owned directory, and registers the DSH plugin. It needs network access during setup. A downloaded file cannot configure your computer until you run its installer.

For a source checkout, use Node.js 22+ and run `npm run setup`. AI functionality uses DSH's configured models; standalone mode does not include a model backend. Native desktop behavior has been verified on macOS with DSH 0.2.2-rc.1; Linux/Windows need further end-to-end field testing.

## License & credits

MIT for inleaf code and original logo. Bundled dependencies retain their licenses in [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt). TinyTeX/TeX Live are downloaded separately and retain their own licenses. inleaf is an independent project; it is not affiliated with OpenAI/Prism, Overleaf, or DeepSeek. Theme references and feature boundaries are documented in [使用说明](docs/workbench.md#配色).
