export function projectName(value) {
  if (typeof value !== 'string') throw new Error('请输入项目名称');
  const name = value.trim();
  if (!name || name.length > 150 || /[\x00-\x1f\x7f/\\]/.test(name) || ['.', '..'].includes(name))
    throw new Error('项目名称需为 1–150 个字符，不能包含斜杠或控制字符');
  return name;
}

export function projectZipName(name) {
  return `${projectName(name)}.zip`;
}

export function nameFromZip(filename) {
  if (typeof filename !== 'string' || !/\.zip$/i.test(filename)) return null;
  try {
    return projectName(filename.replace(/\.zip$/i, ''));
  } catch {
    return null;
  }
}
