import { realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import { startStandalone } from '../standalone.js';
const folderFlag = process.argv.indexOf('--chat-folder');
if (folderFlag !== -1) {
  if (!process.argv[folderFlag + 1]) throw new Error('--chat-folder 需要目录');
  process.env.INLEAF_CHAT_HOME = resolve(process.argv[folderFlag + 1]);
}
const path = process.argv[2] || process.env.INLEAF_PROJECT;
if (!path) throw new Error('用法：npm run chatgpt:web -- /absolute/path/to/paper');
let nativeTool;
const app = await startStandalone({
  port: Number(process.env.INLEAF_PORT || 4399),
  assistant: 'chatgpt',
  quiet: true,
  onTool: (tool) => {
    nativeTool = tool;
  },
});
try {
  await nativeTool.execute({ action: 'open', path: await realpath(path) });
  console.log(
    `inleaf ${app.url}\n在本机浏览器打开即可聊天、编辑与编译，无需在 ChatGPT 客户端选择插件。`,
  );
} catch (error) {
  app.server.close();
  throw error;
}
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, () => app.server.close(() => process.exit()));
