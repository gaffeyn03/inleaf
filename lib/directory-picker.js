import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { realpath, stat } from 'node:fs/promises';

const execute = promisify(execFile);

/** Local host picker: fixed scripts only; no user path is interpolated into code. */
export function createDirectoryPicker({ platform = process.platform, run = execute } = {}) {
  let pending;
  async function pick() {
    let output;
    const options = { timeout: 300_000, maxBuffer: 64 * 1024, windowsHide: true };
    try {
      if (platform === 'darwin') {
        output = await run(
          '/usr/bin/osascript',
          [
            '-e',
            'activate\ntry\nreturn POSIX path of (choose folder with prompt "选择论文工作文件夹")\non error number -128\nreturn ""\nend try',
          ],
          options,
        );
      } else if (platform === 'win32') {
        output = await run(
          'powershell.exe',
          [
            '-NoProfile',
            '-STA',
            '-Command',
            '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); Add-Type -AssemblyName System.Windows.Forms; $dialog = New-Object System.Windows.Forms.FolderBrowserDialog; $dialog.Description = "inleaf"; try { if ($dialog.ShowDialog() -eq "OK") { [Console]::Write($dialog.SelectedPath) } } finally { $dialog.Dispose() }',
          ],
          options,
        );
      } else {
        try {
          output = await run(
            'zenity',
            ['--file-selection', '--directory', '--title=inleaf'],
            options,
          );
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
          output = await run(
            'kdialog',
            ['--getexistingdirectory', '.', '--title', 'inleaf'],
            options,
          );
        }
      }
    } catch (error) {
      if (error.code === 1) return null; // User cancelled a Linux picker.
      throw new Error(
        error.code === 'ENOENT'
          ? '系统文件夹选择器不可用；Linux 请安装 zenity 或 kdialog'
          : '无法打开系统文件夹选择器，请重试',
      );
    }
    const path = String(output.stdout || '').replace(/\r?\n$/, '');
    if (!path) return null;
    const folder = await realpath(path);
    if (!(await stat(folder)).isDirectory()) throw new Error('请选择文件夹');
    return folder;
  }
  return () => {
    if (!pending)
      pending = pick().finally(() => {
        pending = undefined;
      });
    return pending;
  };
}
