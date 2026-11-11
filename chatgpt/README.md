# inleaf for ChatGPT · 本地版

复用 inleaf 的编辑、PDF、编译、公式、文献面板、版本和 ZIP 协作工作台。ChatGPT 通过本地 MCP 工具理解论文、编译排错和提出修改，不再套一层 DSH 聊天。

## 配置

在 inleaf 仓库根目录运行（Node.js 22+）：

```sh
npm ci --ignore-scripts
npm run build
npm run setup:tex
npm run chatgpt:configure -- /absolute/path/to/paper
```

请保留完整 inleaf 安装目录；生成配置会指向它，插件缓存不包含另一份论文工作台。最后一条命令生成 `chatgpt/mcp.json`，写入当前 Node、服务器及项目的绝对路径。它不进入 Git，也不包含密钥。只向插件暴露这个项目，切换项目需要重新配置和启动。

这是本地 stdio MCP 插件，供支持本地 MCP 的 ChatGPT 桌面／Codex 环境安装。插件目录为 `chatgpt/`，包含 `plugin.json`、生成的 `mcp.json` 和写作 skill。可通过本地 marketplace 加载；参考 [官方本地插件配置](https://developers.openai.com/plugins/build/plugins#install-a-local-plugin-manually)。所用客户端必须支持该功能，普通网页聊天不能直接启动本机进程。公开本地插件的商店提交另有准入要求，见 [Desktop-only plugins](https://developers.openai.com/plugins/deploy/desktop-only)。

也可在支持 MCP 的客户端直接使用生成文件中的 `command`、`args`、`env` 配置。手动启动与诊断：

```sh
INLEAF_PROJECT=/absolute/path/to/paper npm run chatgpt
```

MCP 服务器使用标准输入输出，日志和工作台地址打印到标准错误，不在标准输出混入日志。调用 `project_tree` 也会返回本机工作台地址；在同一电脑浏览器中打开即可编辑、查看 PDF 和确认修改。当前界面是本地浏览器工作台，没有宣称已在 ChatGPT 内嵌全屏编辑器。

## 工具与确认

- `project_tree`：项目文件树与工作台地址。
- `read_file`：读取源码，拒绝越出项目的路径。
- `compile`、`diagnostics`：本地编译及错误日志。
- `propose_edit`：提供完整修改内容，生成 Diff。
- `pending_edits`：待审阅修改。

没有远程 `apply`、`save` 或 `delete` 工具。用户在本地工作台查看 Diff、应用片段和创建备份；用户确认前论文不变。ChatGPT 检索与模型由宿主提供，不需要额外 OpenAI API key；独立工作台中的文献面板可使用 Crossref，无法直接调用 DSH 内置搜索。

本地源文件只在调用读取工具时发送给连接的宿主。此版本不默认开公网端口或隧道，也未提交商店。MCP 协议、真实编译与 Diff/ZIP 集成已自动化验证；最终 ChatGPT 账号内的安装、权限和 UI 装载需要在相应客户端验证。
