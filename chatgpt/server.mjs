import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { fileURLToPath } from 'node:url';
import { realpath } from 'node:fs/promises';
import { startStandalone } from '../standalone.js';

/** The stdio connection grants access to exactly one locally configured project. */
export async function createChatGPT({ projectPath, port = Number(process.env.INLEAF_PORT || 4399) }) {
  if (!projectPath) throw new Error('请先设置 INLEAF_PROJECT 为允许访问的论文目录');
  const root = await realpath(projectPath);
  let nativeTool;
  const workbench = await startStandalone({
    port,
    quiet: true,
    assistant: 'chatgpt',
    onTool: (tool) => {
      nativeTool = tool;
    },
  });
  const opened = await nativeTool.execute({ action: 'open', path: root });
  const id = opened.data.project.id;
  const server = new McpServer(
    { name: 'inleaf', version: '0.8.6' },
    {
      instructions:
        'Use inleaf for the configured local LaTeX project. Read before editing. propose_edit only queues a Diff; the person applies it in the local workbench. Never claim a proposal has already been saved. Use ChatGPT search for research; verify sources before citing.',
    },
  );
  const wrap = (action) => async (args) => {
    try {
      const result = await nativeTool.execute({ ...args, action, projectId: id });
      const images = Array.isArray(result.data?.images) ? result.data.images : [];
      const content = [
        { type: 'text', text: [result.summary, result.detail].filter(Boolean).join('\n\n') },
      ];
      for (const img of images) {
        const match =
          typeof img?.dataUrl === 'string' &&
          img.dataUrl.match(/^data:([^;]+);base64,(.+)$/);
        if (match) {
          content.push({ type: 'image', mimeType: img.mimeType || match[1], data: match[2] });
        }
      }
      const cleanData = images.length
        ? {
            ...result.data,
            images: images.map(({ dataUrl: _omit, ...meta }) => ({
              ...meta,
              attachedAsImage: true,
            })),
          }
        : result.data;
      return {
        content,
        structuredContent: { ...cleanData, workbenchUrl: workbench.url },
      };
    } catch (error) {
      return { isError: true, content: [{ type: 'text', text: error.message }] };
    }
  };
  for (const [name, action, description, inputSchema, readOnlyHint] of [
    [
      'project_tree',
      'tree',
      'List the configured local paper project. Open workbenchUrl locally for editing, PDF preview and Diff approval.',
      {},
      true,
    ],
    [
      'read_file',
      'read',
      'Read a local source, image, or PDF file (PDF pages and images are returned visually).',
      {
        path: z.string().min(1),
        page: z.number().int().min(1).optional(),
        pages: z.array(z.number().int().min(1)).optional(),
      },
      true,
    ],
    [
      'inspect_pdf',
      'inspect_pdf',
      'Render and visually inspect pages of the compiled PDF (or a specified PDF file).',
      {
        path: z.string().min(1).optional(),
        page: z.number().int().min(1).optional(),
        pages: z.array(z.number().int().min(1)).optional(),
        dpi: z.number().int().min(72).max(300).optional(),
      },
      true,
    ],
    [
      'compile',
      'compile',
      'Compile the local paper and inspect diagnostics. Creates local build files.',
      {},
      false,
    ],
    [
      'diagnostics',
      'diagnostics',
      'Inspect the latest local compile errors and warnings.',
      {},
      true,
    ],
    [
      'propose_edit',
      'propose_edit',
      'Propose complete new source content. Does not write files. Ask the person to review and Apply in the local workbench.',
      { path: z.string().min(1), content: z.string(), summary: z.string() },
      false,
    ],
    [
      'pending_edits',
      'proposals',
      'List pending file Diffs. Approval and writing happen only in the local workbench.',
      {},
      true,
    ],
  ])
    server.registerTool(
      name,
      {
        description,
        inputSchema,
        annotations: { readOnlyHint, destructiveHint: false, openWorldHint: false },
      },
      wrap(action),
    );
  return {
    server,
    workbench,
    close: async () => {
      await server.close();
      await new Promise((resolve) => workbench.server.close(resolve));
    },
  };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const app = await createChatGPT({
    projectPath: process.env.INLEAF_PROJECT,
    port: Number(process.env.INLEAF_PORT || 4399),
  });
  console.error(`inleaf 工作台：${app.workbench.url}`);
  await app.server.connect(new StdioServerTransport());
  process.on('SIGINT', () => app.close().then(() => process.exit()));
  process.on('SIGTERM', () => app.close().then(() => process.exit()));
}
