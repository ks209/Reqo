import { createServer } from 'node:http';
import { expect, test } from '@playwright/test';
import { backendState, launch, openSection } from './app.mjs';

let server;
let baseUrl;

test.beforeAll(async () => {
  server = createServer((request, response) => {
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end('{"token":"abc","orders":[{"id":12345678901234567890,"item":"tea"}]}');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
test.afterAll(() => server.close());

const settings = (page) => page.getByRole('complementary', { name: 'Step settings' });
const add = (page, name) => page.getByRole('list', { name: 'Steps' }).getByRole('button', { name, exact: true }).click();

test('runs a workflow, and keeps it with the sent requests in History', async ({}, testInfo) => {
  const { app, page } = await launch(testInfo.outputPath('user-data'));
  await expect(backendState(page)).toHaveText('Backend ready');

  // A request sent from the API client, and saved for the workflow.
  await page.getByRole('textbox', { name: 'URL', exact: true }).fill(`${baseUrl}/login`);
  await page.keyboard.press('Control+Enter');
  await expect(page.getByTestId('response-status')).toHaveText('200 OK');
  await page.keyboard.press('Control+S');
  await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await openSection(page, 'Workflow Builder');
  await page.getByRole('button', { name: 'Create a workflow' }).click();
  await page.getByRole('dialog').getByLabel('Name').fill('Sign in');
  await page.getByRole('dialog').getByRole('button', { name: 'Create workflow' }).click();
  await add(page, 'Request');
  await settings(page).getByLabel('Request').selectOption({ label: 'GET login' });
  await add(page, 'Extract');
  await settings(page).getByLabel('Variable name').fill('token');
  await settings(page).getByLabel('Path').fill('$.token');
  await add(page, 'Check');
  await page.keyboard.press('Escape');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Run', exact: true }).click();
  const run = page.getByRole('region', { name: 'Run' });
  await expect(run.getByText('Passed').first()).toBeVisible();
  await expect(run.getByRole('list', { name: 'Run steps' }).getByRole('listitem')).toHaveCount(4); // and the variables
  await run.getByRole('button', { name: /Variables/ }).click();
  await expect(run.getByRole('table', { name: 'Variables at the end of the run' })).toContainText('abc');
  await page.screenshot({ path: testInfo.outputPath('workflow-run.png') });

  // The same workflow over a data table: one iteration for each row.
  await page.getByRole('button', { name: 'Run options' }).click();
  await page.getByRole('dialog', { name: 'Run options' }).getByLabel('Data', { exact: true }).fill('user\nann\nbo\ncy');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(run.getByText('0 of 3 failed')).toBeVisible();
  await expect(run.getByRole('list', { name: 'Iterations' }).getByRole('button')).toHaveCount(3);
  await expect(run.getByRole('button', { name: 'Iteration 2, passed: user=bo' })).toBeVisible();
  await expect(run.getByRole('button', { name: 'Save a report' })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('workflow-iterations.png') });

  await openSection(page, 'History');
  await expect(page.getByRole('list', { name: 'Sent requests' })).toContainText('/login');
  await page.getByRole('list', { name: 'Sent requests' }).getByRole('button').first().click();
  await expect(page.getByTestId('response-status')).toHaveText('200 OK');
  await page.screenshot({ path: testInfo.outputPath('history-requests.png') });

  await page.getByRole('tab', { name: 'Workflow runs' }).click();
  await page.getByRole('list', { name: 'Runs' }).getByRole('button', { name: /Sign in/ }).last().click();
  await expect(page.getByRole('list', { name: 'Run steps' })).toContainText('Check');
  await page.getByRole('button', { name: 'Run again' }).click();
  await expect(page.getByRole('list', { name: 'Runs' }).getByRole('button')).toHaveCount(3);
  await page.screenshot({ path: testInfo.outputPath('history-runs.png') });
  await app.close();
});
