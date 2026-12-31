import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { backendPid, backendState, createProject, isRunning, launch, openSection } from './app.mjs';

test('creates a project that survives a restart, and shuts the backend down gracefully', async ({}, testInfo) => {
  const userDataDir = testInfo.outputPath('user-data');
  const first = await launch(userDataDir);
  await expect(backendState(first.page)).toHaveText('Backend ready');
  await openSection(first.page, 'Projects');
  await expect(first.page.getByRole('main').getByText('Create one to get started.')).toBeVisible();

  await first.page.getByRole('button', { name: 'New project' }).click();
  await first.page.getByRole('button', { name: 'Create project' }).click();
  await expect(first.page.getByText('Enter a project name.')).toBeVisible();
  await first.page.getByRole('button', { name: 'Cancel' }).click();

  await createProject(first.page, 'Checkout flow', 'Login, create order, pay');
  await first.page.screenshot({ path: testInfo.outputPath('projects.png') });

  const pid = backendPid(first.pid);
  await first.app.close();
  expect(isRunning(pid)).toBe(false);

  const dataDir = path.join(userDataDir, 'data');
  expect(readFileSync(path.join(dataDir, 'logs', 'backend.log'), 'utf8')).toContain('closed the control pipe');
  // SQLite removes its write-ahead log only when the database is closed cleanly.
  expect(existsSync(path.join(dataDir, 'reqo.db'))).toBe(true);
  expect(existsSync(path.join(dataDir, 'reqo.db-wal'))).toBe(false);

  const second = await launch(userDataDir);
  await openSection(second.page, 'Projects');
  await expect(second.page.getByRole('cell', { name: 'Checkout flow' })).toBeVisible();
  await second.app.close();
});

test('recovers from a backend crash without losing data', async ({}, testInfo) => {
  const { app, page, pid } = await launch(testInfo.outputPath('user-data'));
  await expect(backendState(page)).toHaveText('Backend ready');
  await createProject(page, 'Survivor', '');

  const crashed = backendPid(pid);
  process.kill(crashed, 'SIGKILL');
  await expect(backendState(page)).toHaveText('Backend starting');
  await expect(backendState(page)).toHaveText('Backend ready');
  await expect(page.getByRole('cell', { name: 'Survivor' })).toBeVisible();
  expect(backendPid(pid)).not.toBe(crashed);
  await app.close();
});

test('leaves no backend behind when Electron is killed', async ({}, testInfo) => {
  const { page, pid } = await launch(testInfo.outputPath('user-data'));
  await expect(backendState(page)).toHaveText('Backend ready');
  const orphan = backendPid(pid);
  expect(isRunning(orphan)).toBe(true);

  process.kill(pid, 'SIGKILL');
  await expect.poll(() => isRunning(orphan), { timeout: 20_000 }).toBe(false);
});

test('isolates the page from Node and the backend token', async ({}, testInfo) => {
  const { app, page } = await launch(testInfo.outputPath('user-data'));
  await expect(backendState(page)).toHaveText('Backend ready');
  const exposed = await page.evaluate(() => ({
    require: typeof window.require,
    process: typeof window.process,
    bridge: Object.keys(window.reqo).sort(),
  }));
  expect(exposed).toMatchObject({ require: 'undefined', process: 'undefined', bridge: ['agent', 'appearance', 'backend', 'capture', 'collections', 'environments', 'files', 'history', 'mocks', 'projects', 'requests', 'runs', 'transfer', 'updates', 'workflows', 'workspace'] });
  const blocked = await page.evaluate(() => fetch('http://127.0.0.1:1/').then(() => false, () => true));
  expect(blocked).toBe(true);
  await app.close();
});
