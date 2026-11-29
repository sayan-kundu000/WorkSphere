import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function launch(name, command, args, cwd) {
  const child = spawn(command, args, {
    cwd,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  child.on('exit', (code) => {
    if (code && code !== 0) {
      console.error(`[${name}] exited with code ${code}`);
    }
  });
  return child;
}

const apiProc = launch('api', 'npm', ['run', 'dev'], path.join(rootDir, 'apps/api'));
const analyticsProc = launch(
  'analytics',
  'uv',
  ['run', 'uvicorn', 'app.main:app', '--host', '0.0.0.0', '--port', '8000'],
  path.join(rootDir, 'apps/analytics'),
);
const webProc = launch('web', 'npm', ['run', 'dev'], path.join(rootDir, 'apps/web'));

function shutdown() {
  apiProc.kill();
  analyticsProc.kill();
  webProc.kill();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
