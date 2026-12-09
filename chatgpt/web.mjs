import { realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import { startStandalone } from '../standalone.js';

let projectArg;
let autoPort = false;
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === '--chat-folder') {
    const dir = args[i + 1];
    if (!dir) throw new Error('--chat-folder 需要目录');
    process.env.INLEAF_CHAT_HOME = resolve(dir);
    i++;
  } else if (arg === '--auto-port') {
    autoPort = true;
  } else if (arg === '--help' || arg === '-h') {
    console.log(
      '用法：npm run chatgpt:web -- [/absolute/path/to/paper] [--chat-folder <dir>] [--auto-port]',
    );
    process.exit(0);
  } else if (!arg.startsWith('-') && !projectArg) {
    projectArg = arg;
  }
}

const projectPath = projectArg || process.env.INLEAF_PROJECT;
const basePort = Number(process.env.INLEAF_PORT || process.env.PORT || 4399);
let nativeTool;

async function startWithPort(port) {
  return startStandalone({
    port,
    assistant: 'chatgpt',
    quiet: true,
    onTool: (tool) => {
      nativeTool = tool;
    },
  });
}

let app;
if (autoPort) {
  const candidates = [];
  for (let offset = 0; offset <= 10; offset++) candidates.push(basePort + offset);
  candidates.push(0);
  for (let i = 0; i < candidates.length; i++) {
    try {
      app = await startWithPort(candidates[i]);
      break;
    } catch (error) {
      const portBusy = error?.code === 'EADDRINUSE' || error?.message?.includes('已被占用');
      if (!portBusy || i === candidates.length - 1) throw error;
    }
  }
} else {
  app = await startWithPort(basePort);
}

try {
  if (projectPath) {
    await nativeTool.execute({ action: 'open', path: await realpath(projectPath) });
  }
  console.log(
    `inleaf ${app.url}\n在本机浏览器打开即可聊天、编辑与编译，无需在 ChatGPT 客户端选择插件。`,
  );
} catch (error) {
  app.server.close();
  throw error;
}

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  const forceTimer = setTimeout(() => process.exit(0), 1500);
  forceTimer.unref();
  app.server.close(() => {
    clearTimeout(forceTimer);
    process.exit(0);
  });
}

for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, shutdown);
