import { homedir } from 'node:os';
import { join, isAbsolute } from 'node:path';
import { readFile } from 'node:fs/promises';

export function inleafStateDir(env = process.env, home = homedir()) {
  return join(env.DSH_HOME || join(home, '.dsh'), 'inleaf');
}
export function environmentFile(env = process.env, home = homedir()) {
  return join(inleafStateDir(env, home), 'environment.json');
}
export async function configuredTexBin(env = process.env, home = homedir()) {
  try {
    const config = JSON.parse(await readFile(environmentFile(env, home), 'utf8'));
    return typeof config.texBin === 'string' && isAbsolute(config.texBin) ? config.texBin : null;
  } catch {
    return null;
  }
}
