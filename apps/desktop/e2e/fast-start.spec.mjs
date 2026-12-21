import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { backendPid, backendState, launch } from './app.mjs';

/** The command line a process was started with. */
function commandLine(pid) {
  return execFileSync('powershell', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`]).toString();
}

test.skip(process.platform !== 'win32', 'Reads command lines the Windows way');

test('records a class cache after the first start, and starts from it the next time', async ({}, testInfo) => {
  test.setTimeout(240_000);
  const userDataDir = testInfo.outputPath('user-data');
  const cacheDir = path.join(userDataDir, 'backend-cache');
  const on = { REQO_FAST_START: 'on' };

  const first = await launch(userDataDir, on);
  let ready;
  try {
    await expect(backendState(first.page)).toHaveText('Backend ready', { timeout: 60_000 });
    expect(commandLine(backendPid(first.pid))).not.toContain('SharedArchiveFile');
    // Recorded in the background, while Reqo is in use.
    await expect
      .poll(() => fs.existsSync(cacheDir) && fs.readdirSync(cacheDir).some((name) => fs.existsSync(path.join(cacheDir, name, 'done'))), {
        timeout: 180_000,
        intervals: [2000],
      })
      .toBe(true);
  } finally {
    await first.app.close();
  }

  const second = await launch(userDataDir, on);
  try {
    const started = Date.now();
    await expect(backendState(second.page)).toHaveText('Backend ready', { timeout: 60_000 });
    ready = Date.now() - started;
    const line = commandLine(backendPid(second.pid));
    expect(line).toContain('-XX:SharedArchiveFile=');
    expect(line).toContain(cacheDir);
    testInfo.annotations.push({ type: 'second start', description: `${ready} ms after the window opened` });
  } finally {
    await second.app.close();
  }
});
