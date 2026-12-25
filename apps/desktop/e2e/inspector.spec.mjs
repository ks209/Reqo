import { spawn } from 'node:child_process';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { requireJavaHome } from '../../../scripts/java.mjs';
import { backendState, launch, openSection } from './app.mjs';

// Not the usual port, so that a Reqo in use is left alone.
const CAPTURE_PORT = '47399';
const sampleDir = path.resolve(import.meta.dirname, '../../../packages/inspector/sample/target');

/** A real OkHttp app that makes HTTPS calls with a pinned certificate. `output` has what it received itself. */
function startSampleApp(pairingCode) {
  const classpath = [path.join(sampleDir, 'classes'), path.join(sampleDir, 'lib', '*')].join(path.delimiter);
  const java = path.join(requireJavaHome(), 'bin', 'java');
  const app = spawn(java, ['-cp', classpath, 'com.reqo.inspector.sample.SampleApp', pairingCode]);
  const sample = { output: '', stop: () => app.kill() };
  app.stdout.on('data', (data) => (sample.output += data));
  app.stderr.on('data', (data) => (sample.output += data));
  return sample;
}

test('shows the HTTPS calls of an app live, and opens one as a request', async ({}, testInfo) => {
  const { app, page } = await launch(testInfo.outputPath('user-data'), { REQO_CAPTURE_PORT: CAPTURE_PORT });
  await expect(backendState(page)).toHaveText('Backend ready');
  await openSection(page, 'Network Inspector');
  await page.screenshot({ path: testInfo.outputPath('inspector-off.png') });
  await page.getByRole('button', { name: 'Start capture' }).click();
  await expect(page.getByText('Waiting for an app…')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('inspector-steps.png') });
  await expect(page.getByRole('img', { name: 'QR code to pair a phone' })).toBeVisible();
  await page.getByText('For developers').click();
  const snippet = await page.getByText(/^npm run inspector:sample/).textContent();
  const pairingCode = /"(reqo:[^"]+)"/.exec(snippet)[1];
  expect(pairingCode.split(':')[2]).toBe(CAPTURE_PORT);

  const sample = startSampleApp(pairingCode);
  try {
    await expect(page.getByText(/^Connected: Sample shop/)).toBeVisible();
    const rows = page.getByRole('list', { name: 'Calls' }).getByRole('button');
    await expect(rows.filter({ hasText: '/v1/orders?page=1' })).toBeVisible();
    await rows.filter({ hasText: '/v1/orders?page=1' }).click();
    await expect(page.getByTestId('response-status')).toContainText('200');
    await expect(page.locator('.monaco-editor').getByText('"tea"')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('inspector.png') });
    await page.getByRole('button', { name: 'Tree' }).click();
    await page.getByRole('button', { name: 'Open 0' }).click();
    await expect(page.getByRole('tree', { name: 'Response body' }).getByText('"tea"')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('inspector-tree.png') });
    // A picture the app received is shown.
    await rows.filter({ hasText: '/v1/avatar.png' }).first().click();
    await expect(page.getByRole('img', { name: 'Response image' })).toBeVisible();
    await expect(page.getByText('image/png · 1 × 1')).toBeVisible();
    // The messages of a WebSocket, as they come.
    await rows.filter({ hasText: '/v1/live' }).click();
    const messages = page.getByRole('list', { name: 'Messages' });
    await expect(messages.getByRole('listitem').filter({ hasText: '"subscribe":"prices"' }).first()).toBeVisible();
    await expect(messages.getByRole('listitem').filter({ hasText: '"tea":4.5' }).first()).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('inspector-websocket.png') });
    await rows.filter({ hasText: '/v1/orders?page=1' }).click();
    await page.getByRole('button', { name: 'By endpoint' }).click();
    await expect(page.getByRole('tree', { name: 'Calls by endpoint' })).toContainText('/v1/orders');
    await page.screenshot({ path: testInfo.outputPath('inspector-endpoints.png') });
    await page.getByRole('button', { name: 'As a list' }).click();
    await page.getByRole('button', { name: 'Formatted' }).click();

    // The app answers the orders itself once a rule says so, and makes a call again when asked.
    await page.getByRole('button', { name: 'Change on the phone' }).click();
    await page.getByRole('menuitem', { name: 'Mock this call…' }).click();
    await page.getByRole('spinbutton', { name: 'Status' }).fill('503');
    await page.getByRole('textbox', { name: 'Body' }).fill('{"down":true}');
    await page.getByRole('textbox', { name: 'URL contains' }).fill('/v1/orders');
    await page.getByRole('button', { name: 'Save the rule' }).click();
    await expect(page.getByRole('list', { name: 'Rules' })).toContainText('marked Mocked 503');
    await page.screenshot({ path: testInfo.outputPath('inspector-rules.png') });
    await page.getByRole('button', { name: 'Done' }).click();
    await expect.poll(() => sample.output).toContain('503 {"down":true}');
    const mocked = rows.filter({ hasText: 'Mocked 503' }).first();
    await expect(mocked).toBeVisible();
    await mocked.click();
    await expect(page.getByTestId('response-status')).toContainText('503');
    await page.getByRole('button', { name: 'Rules, 1 on' }).click();
    await page.getByRole('checkbox', { name: /^Use the rule/ }).uncheck();
    await page.getByRole('button', { name: 'Done' }).click();

    await rows.filter({ hasText: '/v1/missing/1' }).click();
    await page.getByRole('button', { name: 'Change on the phone' }).click();
    await page.getByRole('menuitem', { name: 'Replay on the phone' }).click();
    await expect(rows.filter({ hasText: 'Replayed' }).filter({ hasText: '/v1/missing/1' })).toBeVisible();
    await rows.filter({ hasText: '/v1/orders?page=1' }).click();

    await page.getByRole('tab', { name: 'Request' }).click();
    await expect(page.getByText('Bearer sample-token')).toHaveCount(0);
    await page.getByRole('button', { name: 'Show credentials' }).click();
    await expect(page.getByText('Bearer sample-token')).toBeVisible();

    // The app carries on while capture is off, and is back on its own afterwards.
    await page.getByRole('button', { name: 'Stop' }).click();
    await expect(page.getByRole('button', { name: 'Start capture' })).toBeVisible();
    const before = sample.output.length;
    await expect.poll(() => sample.output.slice(before)).toContain('404');
    expect(sample.output).not.toContain('failed');
    await page.getByRole('button', { name: 'Clear the list' }).click();
    await page.getByRole('button', { name: 'Start capture' }).click();
    await expect(page.getByText(/^Connected: Sample shop/)).toBeVisible();

    const login = rows.filter({ hasText: '/v1/login' }).first();
    await expect(login).toBeVisible();
    await login.click();
    await page.getByRole('button', { name: 'Open as request' }).click();
    await expect(page.getByRole('textbox', { name: 'URL', exact: true })).toHaveValue(/^https:\/\/localhost:\d+\/v1\/login$/);
    await expect(page.locator('.monaco-editor').getByText('"not-a-real-one"')).toBeVisible();
  } finally {
    sample.stop();
  }

  // Closing asks about the opened call, because it is an unsaved request now.
  await page.keyboard.press('Control+W');
  await page.getByRole('dialog').getByRole('button', { name: /Don.t save|Discard/ }).click();
  await app.close();
});
