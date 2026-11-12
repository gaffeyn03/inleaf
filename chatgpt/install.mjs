import { fileURLToPath } from 'node:url';
import { runCommand } from '../lib/setup.js';
import { findCodex } from '../lib/codex-runtime.js';
const project = process.argv[2];
if (!project || project === '--help') {
  console.log(
    '用法：npm run chatgpt:install -- /absolute/path/to/paper\n生成配置、注册本地来源并安装 inleaf；不修改其他插件。',
  );
  if (!project) process.exitCode = 1;
} else {
  const root = fileURLToPath(new URL('../', import.meta.url));
  await runCommand(
    process.execPath,
    [fileURLToPath(new URL('./configure.mjs', import.meta.url)), project],
    { cwd: root, stdio: 'inherit' },
  );
  const codex = await findCodex();
  await runCommand(codex, ['plugin', 'marketplace', 'add', root, '--json'], {
    cwd: root,
    stdio: 'inherit',
  });
  await runCommand(codex, ['plugin', 'add', 'inleaf@inleaf-local', '--json'], {
    cwd: root,
    stdio: 'inherit',
  });
  console.log(
    '已安装 inleaf@inleaf-local。刷新插件页并选择 inleaf 来源；若客户端缓存列表，请重开插件页或重启客户端。在新会话中启用 inleaf。',
  );
}
