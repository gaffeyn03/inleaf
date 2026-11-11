import { parseBib } from './bib.js';
export { parseBib } from './bib.js';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readProjectFile, scanProject } from './project.js';

export async function projectSymbols(root, mainFile) {
  const result = { headings: [], citations: [], labels: [] };
  const { files } = await scanProject(root, mainFile);
  for (const file of files.filter((file) => /\.(tex|ltx|bib)$/i.test(file.path))) {
    if (file.size > 2 * 1024 * 1024) continue;
    const source = await readProjectFile(root, file.path, 2 * 1024 * 1024);
    if (source.binary) continue;
    const text = source.text.replace(/(?<!\\)%[^\n]*/g, '');
    for (const match of text.matchAll(
      /\\(section|subsection|subsubsection|chapter|part)\*?(?:\[[^\]]*\])?\{([^\n]*?)\}/g,
    )) {
      result.headings.push({
        path: file.path,
        title: match[2].replace(/\\[a-zA-Z]+/g, ''),
        level: { part: 1, chapter: 1, section: 1, subsection: 2, subsubsection: 3 }[match[1]],
        line: text.slice(0, match.index).split('\n').length,
      });
    }
    for (const match of text.matchAll(/\\label\{([^}]+)\}/g))
      result.labels.push({ key: match[1], path: file.path });
    if (/\.bib$/i.test(file.path))
      result.citations.push(
        ...parseBib(source.text).map((entry) => ({ ...entry, path: file.path })),
      );
  }
  return result;
}
export async function searchProject(root, mainFile, query) {
  if (typeof query !== 'string' || query.trim().length < 2 || query.length > 200)
    return { matches: [] };
  const matches = [];
  const { files } = await scanProject(root, mainFile);
  for (const file of files.filter((file) => file.kind === 'text' && file.size <= 2 * 1024 * 1024)) {
    const source = await readProjectFile(root, file.path, 2 * 1024 * 1024);
    source.text.split('\n').forEach((text, index) => {
      if (matches.length < 200 && text.toLowerCase().includes(query.toLowerCase()))
        matches.push({ path: file.path, line: index + 1, text: text.slice(0, 250) });
    });
    if (matches.length >= 200) break;
  }
  return { matches };
}
export async function listBackups(root) {
  const directory = join(root, '.inleaf', 'backups');
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const result = [];
  for (const entry of entries
    .filter((entry) => entry.isDirectory())
    .sort((a, b) => b.name.localeCompare(a.name))
    .slice(0, 50)) {
    let manifest = {};
    try {
      manifest = JSON.parse(await readFile(join(directory, entry.name, 'manifest.json'), 'utf8'));
    } catch {}
    result.push({
      id: entry.name,
      createdAt: manifest.createdAt,
      label: manifest.label,
      files: manifest.files?.length,
    });
  }
  return result;
}
export const blankTemplate =
  '\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}\n\n\\end{document}\n';
export const chineseTemplate =
  '% !TEX program = xelatex\n\\documentclass[UTF8]{ctexart}\n\\usepackage{amsmath,amssymb}\n\\usepackage[a4paper,margin=2.5cm]{geometry}\n\\title{论文标题}\n\\author{作者}\n\\date{\\today}\n\\begin{document}\n\\maketitle\n\\begin{abstract}\n在这里撰写摘要。\n\\end{abstract}\n\\section{引言}\n从一个清晰的问题开始。\n\\section{方法}\n\\begin{equation}\nE = mc^2\n\\end{equation}\n\\section{结论}\n总结研究发现。\n\\end{document}\n';
