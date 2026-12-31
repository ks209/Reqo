// Starts the packaged app from apps/desktop/release with a throwaway data folder, and checks that its own Java runs the
// backend, that a secret can be stored and that its MCP server starts. For the installers workflow, after "npm run dist".
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const release = fileURLToPath(new URL('../apps/desktop/release', import.meta.url));
const { _electron } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');

const [unpacked, executable, resources] = {
  win32: [/^win.*-unpacked$/, 'Reqo.exe', 'resources'],
  linux: [/^linux.*-unpacked$/, 'reqo', 'resources'],
  darwin: [/^mac/, 'Reqo.app/Contents/MacOS/Reqo', 'Reqo.app/Contents/Resources'],
}[process.platform];
const folder = readdirSync(release).filter((name) => unpacked.test(name)).map((name) => path.join(release, name))
  .find((candidate) => existsSync(path.join(candidate, executable)));
assert.ok(folder, `No packaged app in ${release}. Run "npm run dist" first.`);

const userData = mkdtempSync(path.join(os.tmpdir(), 'reqo-smoke-'));
// Nothing of this computer's Java may be used.
const env = { ...process.env, REQO_FAST_START: 'off' };
for (const name of ['JAVA_HOME', 'REQO_JAVA_HOME', 'ELECTRON_RUN_AS_NODE']) delete env[name];
const args = [`--user-data-dir=${userData}`, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])];

const app = await _electron.launch({ executablePath: path.join(folder, executable), args, env });
try {
  assert.equal(await app.evaluate(({ app }) => app.isPackaged), true);
  assert.equal(path.resolve(await app.evaluate(({ app }) => app.getPath('userData'))), path.resolve(userData));
  const page = await app.firstWindow();
  await page.getByTestId('backend-state').getByText('Backend ready').waitFor({ timeout: 90_000 });
  const stored = await page.evaluate(async () => {
    const project = await window.reqo.projects.create({ name: 'Smoke', description: '' });
    return window.reqo.environments.create(project.data.id, { name: 'Local', variables: [{ name: 'a', value: 'b', secret: true }] });
  });
  assert.equal(stored.ok, true, JSON.stringify(stored));
} finally {
  await app.close();
}

const answer = await new Promise((resolve, reject) => {
  const server = spawn(process.execPath, [path.join(folder, resources, 'mcp', 'server.mjs')], { stdio: ['pipe', 'pipe', 'inherit'] });
  const timer = setTimeout(() => server.kill(), 15_000);
  let text = '';
  server.stdout.on('data', (chunk) => {
    text += chunk;
    if (text.includes('\n')) server.kill();
  });
  server.once('error', reject);
  server.once('exit', () => {
    clearTimeout(timer);
    resolve(text);
  });
  const params = { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } };
  server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params })}\n`);
});
assert.match(answer, /"name":"reqo"/, 'The MCP server did not answer.');
rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
console.log(`${path.basename(folder)} works: window, backend on its own Java, stored secret and MCP server.`);
