// Launches the real app: Electron, the built renderer and the Spring Boot JAR, with a throwaway data folder.
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { _electron, expect } from '@playwright/test';
import { requireJavaHome } from '../../../scripts/java.mjs';

const desktopDir = path.resolve(import.meta.dirname, '..');

export async function launch(userDataDir, extraEnv = {}) {
  const env = { ...process.env, REQO_FAST_START: 'off', ...extraEnv, REQO_JAVA_HOME: requireJavaHome(), REQO_USER_DATA_DIR: userDataDir };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await _electron.launch({ args: [desktopDir], env, colorScheme: null });
  const page = await app.firstWindow();
  // Ask Electron itself: app.process() can be a launcher rather than the main process.
  return { app, page, pid: await app.evaluate(() => process.pid) };
}

export const backendState = (page) => page.getByTestId('backend-state');

/** Process id of the one backend owned by the given Electron process. */
export function backendPid(electronPid) {
  const output =
    process.platform === 'win32'
      ? execFileSync('powershell', [
          '-NoProfile',
          '-Command',
          `Get-CimInstance Win32_Process -Filter "ParentProcessId=${electronPid} AND Name='java.exe'" | ForEach-Object ProcessId`,
        ])
      : execFileSync('sh', ['-c', `pgrep -P ${electronPid} java || true`]);
  const pids = output.toString().split(/\s+/).filter(Boolean).map(Number);
  expect(pids).toHaveLength(1);
  return pids[0];
}

export function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Goes to a section by its name in the main navigation. */
export const openSection = (page, name) =>
  page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name }).click();

export async function createProject(page, name, description) {
  await openSection(page, 'Projects');
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByRole('dialog').getByLabel('Name').fill(name);
  await page.getByLabel('Description').fill(description);
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByRole('cell', { name, exact: true })).toBeVisible();
}

/** Gives the text that an action copies, and then puts back what the person at the computer had on the clipboard. */
export async function copiedBy(app, action) {
  await app.evaluate(async ({ clipboard }) => {
    globalThis.clipboardBefore = await Promise.all(
      (await clipboard.read()).map(async (item) =>
        Object.fromEntries(await Promise.all(item.types.map(async (type) => [type, await item.getType(type)]))),
      ),
    );
    clipboard.clear();
  });
  try {
    await action();
    return await app.evaluate(({ clipboard }) => clipboard.readText());
  } finally {
    await app.evaluate(async ({ clipboard, ClipboardItem }) => {
      const items = globalThis.clipboardBefore.filter((item) => Object.keys(item).length > 0);
      if (items.length > 0) await clipboard.write(items.map((item) => new ClipboardItem(item)));
      else clipboard.clear();
    });
  }
}
