import { realpath, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, delimiter } from 'node:path';
const path = process.argv[2];
if (!path) throw new Error('用法：npm run chatgpt:configure -- /absolute/paper-folder');
const project = await realpath(path);
await writeFile(
  new URL('./mcp.json', import.meta.url),
  JSON.stringify(
    {
      $schema: 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json',
      mcpServers: {
        inleaf: {
          type: 'stdio',
          command: process.platform === 'win32' ? 'node.exe' : 'node',
          args: [fileURLToPath(new URL('./server.mjs', import.meta.url))],
          env: {
            INLEAF_PROJECT: project,
            PATH: dirname(process.execPath) + delimiter + (process.env.PATH || ''),
          },
        },
      },
    },
    null,
    2,
  ) + '\n',
);
console.log('已生成 chatgpt/mcp.json；仅此项目会暴露给 MCP 连接。');
