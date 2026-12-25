import { readdirSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { backendState, copiedBy, createProject, launch, openSection } from './app.mjs';

const SECRET = 'e2e-secret-token-value';

let server;
let baseUrl;
let received;

// A small API that needs a token, as a stand-in for the developer's own backend.
test.beforeAll(async () => {
  server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    received.push({ method: request.method, url: request.url, headers: request.headers, body });
    if (request.url === '/moved') {
      response.writeHead(302, { Location: '/v1/orders' }).end();
      return;
    }
    if (request.url === '/slow') return; // never answers
    if (request.url === '/events') {
      // An event stream that stays open.
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      response.write('data: {"tick": 1}\n\n');
      return;
    }
    const allowed = request.headers.authorization === `Bearer ${SECRET}`;
    response.writeHead(allowed ? 201 : 401, { 'Content-Type': 'application/json', 'X-Trace': 'abc' });
    response.end(allowed ? '{"orderId":12345678901234567890,"status":"PENDING"}' : '{"error":"no token"}');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
test.beforeEach(() => {
  received = [];
});
test.afterAll(() => {
  server.closeAllConnections();
  server.close();
});

const openTabs = (page) => page.getByRole('list', { name: 'Open requests' }).getByRole('listitem');
const requestPart = (page, name) => page.getByRole('region', { name: 'Request', exact: true }).getByRole('tab', { name });

/** Pastes into the focused element without touching the clipboard of the person at the computer. */
const paste = (page, text) =>
  page.evaluate((value) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', value);
    document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  }, text);

function filesUnder(directory) {
  return readdirSync(directory, { recursive: true })
    .map((name) => path.join(directory, name))
    .filter((file) => statSync(file).isFile());
}

test('tests a pasted cURL command at once, then asks where to keep it when the tab closes', async ({}, testInfo) => {
  const userDataDir = testInfo.outputPath('user-data');
  const { app, page } = await launch(userDataDir);
  await expect(backendState(page)).toHaveText('Backend ready');
  await page.screenshot({ path: testInfo.outputPath('start.png') });

  await page.getByRole('textbox', { name: 'URL', exact: true }).click();
  await paste(page, `curl '${baseUrl}/v1/orders?dry%20run=a%26b' \\
  -H 'Authorization: Bearer ${SECRET}' \\
  -H 'Content-Type: application/json' \\
  -H 'X-Note: it'\\''s here' \\
  --compressed \\
  --data-raw '{"item": "tea", "count": 2}'`);
  await expect(page.getByLabel('Method')).toHaveValue('POST');
  await expect(page.getByRole('textbox', { name: 'URL', exact: true })).toHaveValue(`${baseUrl}/v1/orders`);

  await page.keyboard.press('Control+Enter');
  await expect(page.getByTestId('response-status')).toHaveText('201 Created');
  await expect(page.getByRole('region', { name: 'Response' }).locator('.view-lines')).toContainText('12345678901234567890');
  expect(received[0]).toMatchObject({
    method: 'POST',
    url: '/v1/orders?dry%20run=a%26b',
    body: '{"item": "tea", "count": 2}',
    headers: { authorization: `Bearer ${SECRET}`, 'x-note': "it's here", 'content-type': 'application/json' },
  });
  await requestPart(page, 'Body').click();
  await page.screenshot({ path: testInfo.outputPath('quick-test.png') });

  await requestPart(page, 'Code').click();
  await expect(page.getByLabel('Code to copy')).toContainText(`--data-raw '{"item": "tea", "count": 2}'`);
  const copied = await copiedBy(app, async () => {
    await page.getByRole('button', { name: 'Copy' }).click();
    await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
  });
  expect(copied).toContain(`curl '${baseUrl}/v1/orders?dry%20run=a%26b'`);
  await page.screenshot({ path: testInfo.outputPath('curl.png') });

  await page.keyboard.press('Control+W');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Save “orders” before closing?')).toBeVisible();
  await dialog.getByLabel('Name', { exact: true }).fill('Create order');
  await dialog.getByLabel('New project name').fill('Shop');
  await dialog.getByLabel('New collection name').fill('Orders');
  await page.screenshot({ path: testInfo.outputPath('save.png') });
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).toHaveCount(0);

  const tree = page.getByRole('navigation', { name: 'Collections' });
  await expect(tree.getByRole('combobox', { name: 'Project' })).toHaveText(/Shop/);
  await tree.getByRole('button', { name: 'POST Create order' }).click();
  await expect(page.getByLabel('Request name')).toHaveValue('Create order');
  await app.close();

  for (const file of filesUnder(path.join(userDataDir, 'data'))) {
    expect(readFileSync(file).includes(SECRET), `${file} contains the secret`).toBe(false);
  }
});

test('builds, sends, saves and reopens a request that uses an environment', async ({}, testInfo) => {
  const userDataDir = testInfo.outputPath('user-data');
  const { app, page } = await launch(userDataDir);
  await expect(backendState(page)).toHaveText('Backend ready');
  await createProject(page, 'Shop', '');
  await page.getByRole('button', { name: 'Shop' }).click();

  await page.getByRole('button', { name: 'Environments' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name', { exact: true }).fill('Local');
  await dialog.getByLabel('Variable 1').fill('baseUrl');
  await dialog.getByLabel('Value 1').fill(baseUrl);
  await dialog.getByLabel('Variable 2').fill('token');
  await dialog.getByLabel('Value 2').fill(SECRET);
  await dialog.getByLabel('Secret 2').check();
  await dialog.getByRole('button', { name: 'Create environment' }).click();
  await expect(dialog.getByRole('button', { name: 'Local' })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('environments.png') });
  const variable = await copiedBy(app, async () => {
    await page.getByRole('button', { name: 'Copy {{baseUrl}}' }).click();
    await expect(page.getByRole('button', { name: 'Copied {{baseUrl}}' })).toBeVisible();
  });
  expect(variable).toBe('{{baseUrl}}');
  await page.keyboard.press('Escape');

  await page.getByLabel('Method').selectOption('POST');
  await page.getByRole('textbox', { name: 'URL', exact: true }).fill('{{baseUrl}}/orders');
  await page.getByLabel('Name 1').fill('page');
  await page.getByLabel('Value 1').fill('2');
  await requestPart(page, 'Headers & Auth').click();
  await page.getByLabel('Auth type').selectOption('BEARER');
  await page.getByLabel('Token').fill('{{token}}');
  await requestPart(page, 'Body').click();
  await page.getByLabel('Body type').selectOption('JSON');
  await page.locator('.monaco-editor').first().click();
  await page.keyboard.insertText('{"item": "tea"}');

  // Without an environment nothing is sent, and the missing names are listed.
  await page.keyboard.press('Control+Enter');
  await expect(page.getByText('not defined in the selected environment: baseUrl, token')).toBeVisible();
  expect(received).toHaveLength(0);

  await page.getByRole('combobox', { name: 'Environment' }).selectOption('Local');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByTestId('response-status')).toHaveText('201 Created');
  expect(received[0]).toMatchObject({ method: 'POST', url: '/orders?page=2', body: '{"item": "tea"}' });

  await page.keyboard.press('Control+S');
  await dialog.getByLabel('New collection name').fill('Orders');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByLabel('Request name')).toHaveValue('orders');
  await expect(page.getByRole('img', { name: 'Unsaved changes' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Show the response below the request' }).click();
  await openSection(page, 'Settings');
  await page.getByLabel('Light').check();
  await openSection(page, 'API Client');
  await expect(page.getByTestId('response-status')).toHaveText('201 Created');
  await page.screenshot({ path: testInfo.outputPath('light.png') });
  await app.close();

  for (const file of filesUnder(path.join(userDataDir, 'data'))) {
    expect(readFileSync(file).includes(SECRET), `${file} contains the secret`).toBe(false);
  }

  const second = await launch(userDataDir);
  await second.page.getByRole('button', { name: 'POST orders' }).click();
  await expect(second.page.getByRole('textbox', { name: 'URL', exact: true })).toHaveValue('{{baseUrl}}/orders');
  await expect(second.page.getByRole('combobox', { name: 'Environment' })).toHaveValue(/.+/);
  await second.page.getByRole('button', { name: 'Send' }).click();
  await expect(second.page.getByTestId('response-status')).toHaveText('201 Created');
  await second.app.close();
});

test('follows a redirect, runs checks and cancels a request that hangs', async ({}, testInfo) => {
  const { app, page } = await launch(testInfo.outputPath('user-data'));
  await expect(backendState(page)).toHaveText('Backend ready');

  await page.getByRole('textbox', { name: 'URL', exact: true }).click();
  await paste(page, `curl -L -H 'Authorization: Bearer ${SECRET}' ${baseUrl}/moved`);
  await requestPart(page, 'Checks').click();
  await page.getByRole('button', { name: 'Add check' }).click();
  await page.keyboard.press('Control+Enter');

  await expect(page.getByTestId('response-status')).toHaveText('201 Created');
  expect(received.map(({ url }) => url)).toEqual(['/moved', '/v1/orders']);
  expect(received[1].headers.authorization).toBe(`Bearer ${SECRET}`);
  await expect(page.getByTestId('check-summary')).toHaveText('1 of 1 failed');
  await page.getByTestId('check-summary').click();
  await expect(page.getByRole('list', { name: 'Checks' })).toContainText('Status equals 200');
  await page.screenshot({ path: testInfo.outputPath('checks.png') });

  // Sent again, the response can be compared with the one before, in Monaco's diff view.
  await page.keyboard.press('Control+Enter');
  await page.getByRole('tab', { name: 'Compare' }).click();
  await expect(page.getByTestId('diff-summary')).toHaveText('The same');
  await expect(page.getByLabel('Differences').locator('.monaco-diff-editor')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('compare.png') });

  await requestPart(page, 'Code').click();
  await page.getByLabel('Language').selectOption('okhttp');
  await expect(page.getByLabel('Code to copy')).toContainText(`.header("Authorization", "Bearer ${SECRET}")`);

  await page.getByRole('textbox', { name: 'URL', exact: true }).fill(`${baseUrl}/slow`);
  await page.keyboard.press('Control+Enter');
  await expect(page.getByText('Waiting for the response…')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByText('The request was cancelled.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send' })).toBeEnabled();

  // An event stream shows as it arrives, and stopping keeps what came.
  await page.getByRole('textbox', { name: 'URL', exact: true }).fill(`${baseUrl}/events`);
  await page.keyboard.press('Control+Enter');
  await expect(page.getByLabel('Arriving response')).toContainText('"tick": 1');
  await page.screenshot({ path: testInfo.outputPath('event-stream.png') });
  await page.keyboard.press('Escape');
  await expect(page.getByText('Stopped by you. This is what had arrived.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Response' })).toContainText('tick');

  // A quick test with content asks to be saved when the window closes.
  await page.getByRole('button', { name: 'Close events' }).click();
  await page.getByRole('button', { name: 'Don’t save' }).click();
  await app.close();
});

test('asks about every unsaved request, every time the window closes', async ({}, testInfo) => {
  const userDataDir = testInfo.outputPath('user-data');
  const { app, page } = await launch(userDataDir);
  await expect(backendState(page)).toHaveText('Backend ready');
  // Later, so that closing the window does not cut off the answer to this call.
  const closeWindow = () =>
    app.evaluate(({ BrowserWindow }) => void setTimeout(() => BrowserWindow.getAllWindows()[0].close(), 0));
  const dialog = page.getByRole('dialog');
  const url = page.getByRole('textbox', { name: 'URL', exact: true });

  for (const name of ['first', 'second', 'third']) {
    await url.fill(`127.0.0.1:1/${name}`);
    await page.keyboard.press('Control+T');
    await expect(url).toHaveValue('');
  }
  await expect(openTabs(page)).toHaveCount(4);

  for (let time = 0; time < 3; time += 1) {
    await closeWindow();
    await expect(dialog.getByText('Save 3 requests before closing?')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  }
  await closeWindow();
  await dialog.getByRole('checkbox', { name: 'first' }).uncheck();
  await page.screenshot({ path: testInfo.outputPath('save-many.png') });
  const closed = app.waitForEvent('close');
  await dialog.getByRole('button', { name: 'Save 2' }).click();
  await closed;

  const second = await launch(userDataDir);
  const tree = second.page.getByRole('navigation', { name: 'Collections' });
  await expect(tree.getByRole('button', { name: 'GET second' })).toBeVisible();
  await expect(tree.getByRole('button', { name: 'GET third' })).toBeVisible();
  await expect(tree.getByRole('button', { name: 'GET first' })).toHaveCount(0);
  await second.app.close(); // The empty request it starts with must not hold this up.
});

test('turns a tested request into an environment', async ({}, testInfo) => {
  const { app, page } = await launch(testInfo.outputPath('user-data'));
  await expect(backendState(page)).toHaveText('Backend ready');
  const url = page.getByRole('textbox', { name: 'URL', exact: true });
  await url.click();
  await paste(page, `curl ${baseUrl}/v1/orders -H 'Authorization: Bearer ${SECRET}' -H 'X-Trace: 1'`);
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByTestId('response-status')).toHaveText('201 Created');
  await requestPart(page, 'Headers & Auth').click();
  await page.screenshot({ path: testInfo.outputPath('suggestion.png') });
  await page.getByRole('button', { name: 'Set up', exact: true }).click();
  await page.screenshot({ path: testInfo.outputPath('suggestion-dialog.png') });
  await page.getByRole('button', { name: 'Create environment' }).click();

  await expect(url).toHaveValue('{{baseUrl}}/v1/orders');
  await expect(page.getByLabel('Token')).toHaveValue('{{token}}');
  await expect(page.getByRole('combobox', { name: 'Environment' })).toHaveValue(/.+/);
  await page.getByRole('button', { name: 'Send' }).click();
  await expect.poll(() => received.length).toBe(2);
  expect(received[1].headers.authorization).toBe(`Bearer ${SECRET}`);
  await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => {});
});

test('stays responsive with 100,000 open requests', async ({}, testInfo) => {
  test.setTimeout(120_000);
  const { app, page } = await launch(testInfo.outputPath('user-data'));
  await expect(backendState(page)).toHaveText('Backend ready');
  const memory = () =>
    app.evaluate(({ app: electron }) => Math.round(electron.getAppMetrics().reduce((sum, { memory: m }) => sum + m.workingSetSize, 0) / 1024));
  const before = await memory();

  await page.evaluate(() => {
    for (let i = 1; i < 100_000; i += 1) {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 't', ctrlKey: true, cancelable: true }));
    }
  });
  await expect(page.getByText((100_000).toLocaleString('en-US')).or(page.getByText('1,00,000'))).toBeVisible();
  expect(await openTabs(page).count()).toBeLessThan(60);

  const url = page.getByRole('textbox', { name: 'URL', exact: true });
  await url.click();
  const started = Date.now();
  await page.keyboard.type('http://127.0.0.1/typing');
  await expect(url).toHaveValue('http://127.0.0.1/typing');
  const typing = Date.now() - started;
  const after = await memory();
  console.log(`100,000 open requests: typing 23 characters took ${typing} ms, memory ${before} MB before and ${after} MB after`);
  expect(typing).toBeLessThan(3000);
  await page.screenshot({ path: testInfo.outputPath('many.png') });
  await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => {});
});
