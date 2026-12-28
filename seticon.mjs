// Ставит иконку на dist\GeckotouchCMS.exe. Работает во временной папке с обычным путём
// (русские буквы в пути и синхронизация Яндекс.Диска мешают rcedit). Ошибка не критична.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xds-'));
const exe = path.join(tmp, 'GeckotouchCMS.exe');
const exe2 = path.join(tmp, 'GeckotouchCMS2.exe');
const ico = path.join(tmp, 'icon.ico');
const rc = path.resolve('node_modules', 'rcedit', 'bin', 'rcedit-x64.exe');

function run(target, args) {
  const r = spawnSync(rc, [target, ...args], { encoding: 'utf8' });
  console.log('rcedit', args[0], '-> код', r.status);
  if (r.stdout) console.log(r.stdout);
  if (r.stderr) console.log(r.stderr);
  if (r.error) console.log(r.error.message);
  return r.status === 0;
}

try {
  fs.copyFileSync('dist/GeckotouchCMS.exe', exe);
  fs.copyFileSync('icon.ico', ico);
  try { fs.chmodSync(exe, 0o666); } catch {}
  if (!run(exe, ['--set-icon', ico])) throw new Error('rcedit не смог записать иконку (сообщение выше)');
  let result = exe;
  fs.copyFileSync(exe, exe2);
  if (run(exe2, ['--set-version-string', 'ProductName', 'Geckotouch CMS', '--set-version-string', 'FileDescription', 'Geckotouch CMS', '--set-version-string', 'CompanyName', 'Geckotouch'])) result = exe2;
  fs.copyFileSync(result, 'dist/GeckotouchCMS.exe');
  console.log('Иконка записана в dist/GeckotouchCMS.exe');
} catch (e) {
  console.error('ОШИБКА иконки:', e && e.message ? e.message : e);
  process.exitCode = 1;
} finally {
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
}
