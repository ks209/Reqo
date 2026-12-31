import { createServer } from 'node:net';
import { expect, test } from '@playwright/test';
import { backendState, createProject, launch, openSection } from './app.mjs';

/** A port that nothing listens on now. */
function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

/** Like fetch, but says which call failed. */
async function call(url, init) {
  try {
    return await fetch(url, init);
  } catch (cause) {
    throw new Error(`${init?.method ?? 'GET'} ${url} failed: ${cause.cause?.code ?? cause.message}`, { cause });
  }
}

test('runs a mock server that keeps state, switches scenarios, and resets', async ({}, testInfo) => {
  const { app, page } = await launch(testInfo.outputPath('user-data'));
  const errors = [];
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  try {
    await expect(backendState(page)).toHaveText('Backend ready');
    await createProject(page, 'Shop', '');
    await openSection(page, 'Mock Servers');
    await page.getByRole('button', { name: 'Create a mock server' }).click();
    const port = await freePort();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Name').fill('Shop API');
    await dialog.getByLabel('Port').fill(String(port));
    await dialog.getByRole('button', { name: 'Create' }).click();
    await expect(page.getByLabel('Mock name')).toHaveValue('Shop API');

    // Nothing listens until it is started.
    const base = `http://127.0.0.1:${port}`;
    await expect(call(`${base}/users`)).rejects.toThrow();
    await page.keyboard.press('Control+Enter');
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();

    const created = await call(`${base}/users`, { method: 'POST', body: JSON.stringify({ name: 'Grace' }) });
    expect(created.status).toBe(201);
    expect(await created.json()).toEqual({ name: 'Grace', id: 3 });
    expect((await (await call(`${base}/users`)).json()).map(({ name }) => name)).toEqual(['Ada', 'Linus', 'Grace']);

    const log = page.getByRole('region', { name: 'Requests' });
    await expect(log.getByRole('button', { name: /POST.*\/users/ })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Routes and resources' }).getByText('3', { exact: true })).toBeVisible();

    // The example's scenario makes /health fail.
    expect((await call(`${base}/health`)).status).toBe(200);
    await page.getByLabel('Scenario', { exact: true }).selectOption({ label: 'Server down' });
    await expect.poll(async () => (await call(`${base}/health`)).status).toBe(503);

    await page.getByRole('button', { name: 'Reset resources' }).click();
    await expect.poll(async () => (await (await call(`${base}/users`)).json()).length).toBe(2);

    // A change answers at once, without a restart.
    await page.getByRole('button', { name: 'GET /health', exact: true }).click();
    await page.getByRole('tab', { name: 'Usual' }).click();
    await page.getByLabel('Status', { exact: true }).fill('202');
    await page.getByLabel('Scenario', { exact: true }).selectOption({ label: 'Usual answers' });
    await expect.poll(async () => (await call(`${base}/health`)).status).toBe(202);

    await page.getByRole('button', { name: 'Stop', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeVisible();
    await expect(call(`${base}/users`)).rejects.toThrow();
    expect(errors).toEqual([]);
  } finally {
    await app.close();
  }
});
