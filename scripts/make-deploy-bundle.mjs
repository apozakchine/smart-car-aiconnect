// Builds deploy/bundle/: one folder to upload to a Node.js host (see docs/DEPLOY-PLESK.md).
// It holds the server sources, the built web app (public/), and the files Plesk needs. Run: npm run bundle
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'deploy', 'bundle');
const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });

console.log('Building the web app (reads web/.env for VITE_TENSORPASS_SITE_KEY)...');
run('npm', ['run', 'build', '-w', 'web']);

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

// Server sources without tests.
fs.cpSync(path.join(root, 'server', 'src'), path.join(out, 'src'), {
  recursive: true,
  filter: (file) => !/\.test\.ts$/.test(file) && !file.endsWith('softAuthenticator.ts'),
});
fs.copyFileSync(path.join(root, 'server', 'start.mjs'), path.join(out, 'start.mjs'));
fs.copyFileSync(path.join(root, 'deploy', 'app.cjs'), path.join(out, 'app.cjs'));
fs.copyFileSync(path.join(root, 'server', '.env.example'), path.join(out, '.env.example'));
fs.cpSync(path.join(root, 'web', 'dist'), path.join(out, 'public'), { recursive: true });

// A package.json that installs only what the server needs.
const server = JSON.parse(fs.readFileSync(path.join(root, 'server', 'package.json'), 'utf8'));
const rootPkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
fs.writeFileSync(
  path.join(out, 'package.json'),
  JSON.stringify(
    {
      name: 'smart-car-bundle',
      version: server.version,
      private: true,
      type: 'module',
      engines: rootPkg.engines,
      scripts: { start: 'node start.mjs' },
      dependencies: server.dependencies,
    },
    null,
    2,
  ) + '\n',
);
fs.writeFileSync(path.join(out, '.npmrc'), 'engine-strict=true\n');

console.log(`\nBundle ready: ${path.relative(root, out)}`);
console.log('Upload its contents to the Node.js application root. See docs/DEPLOY-PLESK.md.');
