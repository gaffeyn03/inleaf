import { createDirectoryPicker } from './lib/directory-picker.js';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { apply } from './index.js';
import { createCodexChat } from './lib/codex-chat.js';
import { createCodexModels } from './lib/codex-models.js';

export function startStandalone({
  port = Number(process.env.INLEAF_PORT || process.env.PORT || 4399),
  hostname = '127.0.0.1',
  onTool,
  quiet = false,
  assistant = 'dsh',
} = {}) {
  const routes = [];
  const disposers = [];
  let nativeTool;
  const secret = randomBytes(32).toString('hex');
  let address;
  const context = {
    logger: console,
    connection: {
      requestRejection(request) {
        if (request.headers.host !== address) return 403;
        if (request.headers.origin && request.headers.origin !== `http://${address}`) return 403;
        return request.headers.cookie
          ?.split(';')
          .some((cookie) => cookie.trim() === `inleaf_session=${secret}`)
          ? undefined
          : 401;
      },
    },
    webServer: {
      register(route) {
        routes.push(route);
        return () => {};
      },
    },
    tools: {
      register(tool) {
        nativeTool = tool;
        onTool?.(tool);
        return () => {};
      },
    },
    inject(services, callback) {
      if (services.every((service) => this[service])) callback(this);
    },
    effect(callback) {
      const dispose = callback();
      if (typeof dispose === 'function') disposers.push(dispose);
    },
  };
  const chat = assistant === 'chatgpt' ? createCodexChat({ getTool: () => nativeTool }) : undefined;
  const models = assistant === 'chatgpt' ? createCodexModels() : undefined;
  if (models) disposers.push(() => models.dispose());
  apply(
    context,
    { assistant },
    {
      chat,
      llm: models,
      citationWeb: models?.citationWeb,
      pickDirectory: createDirectoryPicker(),
    },
  );
  const server = createServer(async (request, response) => {
    try {
      if (request.headers.host !== address) {
        response.writeHead(403);
        return response.end();
      }
      const path = new URL(request.url, `http://${address}`).pathname;
      if (path === '/' && request.method === 'GET') {
        response.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'set-cookie': `inleaf_session=${secret}; HttpOnly; SameSite=Strict; Path=/`,
          'cache-control': 'no-store',
        });
        return response.end(await readFile(new URL('./web/index.html', import.meta.url)));
      }
      const route =
        routes.find((route) => route.kind === 'exact' && route.path === path) ||
        routes.find((route) => route.kind === 'prefix' && path.startsWith(route.path + '/'));
      if (route) return route.handler(request, response);
      response.writeHead(404);
      response.end('Not found');
    } catch (error) {
      if (!response.headersSent) response.writeHead(500);
      response.end(error.message);
    }
  });
  server.on('close', () => {
    for (const dispose of disposers) Promise.resolve(dispose()).catch(() => {});
  });
  return new Promise((resolve, reject) => {
    server.listen(port, hostname, () => {
      address = `${hostname}:${server.address().port}`;
      if (!quiet) console.log(`inleaf http://${address}`);
      resolve({ server, url: `http://${address}` });
    });
    server.on('error', (error) => {
      if (error.code === 'EADDRINUSE')
        reject(
          new Error(`端口 ${port} 已被占用，请关闭已运行的工作台，或用 INLEAF_PORT 指定其他端口。`),
        );
      else reject(error);
    });
  });
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await startStandalone();
