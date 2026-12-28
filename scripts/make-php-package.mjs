// Builds deploy/php-package/: the PHP version of the server plus the built web app, ready to upload to a web
// folder (see docs/DEPLOY-PHP.md). Then zips it when a zip tool is installed. Run: npm run bundle:php
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'deploy', 'php-package');
const run = (cmd, args, cwd = root) => execFileSync(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });

console.log('Building the web app...');
run('npm', ['run', 'build', '-w', 'web']);

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

// The PHP side, without tests, any local data, or a local config.
fs.cpSync(path.join(root, 'php'), out, {
  recursive: true,
  filter: (file) => {
    const rel = path.relative(path.join(root, 'php'), file);
    if (rel.startsWith('tests') || rel === 'README.md') return false;
    if (rel.startsWith(path.join('_car', 'storage')) && !rel.endsWith('.htaccess') && rel !== path.join('_car', 'storage')) return false;
    return rel !== path.join('_car', 'config.php');
  },
});
// The web app next to index.php.
fs.cpSync(path.join(root, 'web', 'dist'), out, { recursive: true });
fs.mkdirSync(path.join(out, '.well-known'), { recursive: true });
fs.writeFileSync(
  path.join(out, '.well-known', 'tensorpass-site.txt.example'),
  '# Rename this file to tensorpass-site.txt and replace the line below with your key.\ntensorpass-key=tpk_REPLACE_ME\n',
);

const zip = path.join(root, 'deploy', 'carassist-php.zip');
fs.rmSync(zip, { force: true });
try {
  run('zip', ['-rq', zip, '.', '-x', '.DS_Store'], out);
  console.log(`\nReady: ${path.relative(root, zip)}`);
} catch {
  console.log(`\nReady: ${path.relative(root, out)} (zip it, or upload its contents as they are)`);
}
console.log('Upload and extract into the web folder of the domain. See docs/DEPLOY-PHP.md.');
