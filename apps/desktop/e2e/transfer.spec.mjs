import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { backendState, createProject, launch, openSection } from './app.mjs';

const OPENAPI = `openapi: 3.0.3
info: {title: Pet Store, version: "1"}
servers: [{url: "https://pets.test/v1"}]
components:
  securitySchemes: {bearer: {type: http, scheme: bearer}}
security: [{bearer: []}]
paths:
  /pets:
    get:
      summary: List pets
      parameters: [{name: limit, in: query, required: true, schema: {type: integer, default: 20}}]
      responses: {"200": {description: ok}}
  /pets/{petId}:
    delete:
      summary: Remove a pet
      responses: {"204": {description: gone}}
`;

/** Makes the next folder or file dialog answer with `chosen`, as if the person picked it. */
const choose = (app, chosen) =>
  app.evaluate(({ dialog }, picked) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] });
  }, chosen);

test('imports an OpenAPI file, exports the project as files and opens them again', async ({}, testInfo) => {
  const { app, page } = await launch(testInfo.outputPath('user-data'));
  await expect(backendState(page)).toHaveText('Backend ready');
  await createProject(page, 'Pets', 'From OpenAPI');

  const spec = testInfo.outputPath('pets.yaml');
  writeFileSync(spec, OPENAPI);
  await openSection(page, 'API');
  const tree = page.getByRole('navigation', { name: 'Collections' });
  await choose(app, spec);
  await tree.getByRole('button', { name: 'Import OpenAPI or Postman' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Imported 2 requests and an environment from pets.yaml (OpenAPI 3.0.3).' })).toBeVisible();
  await expect(page.getByLabel('Request name')).toHaveValue('List pets');
  await expect(page.getByRole('textbox', { name: 'URL', exact: true })).toHaveValue('{{baseUrl}}/pets');
  await expect(tree.getByRole('region', { name: 'Pet Store' })).toContainText('Remove a pet');
  await page.screenshot({ path: testInfo.outputPath('openapi-import.png') });

  const folder = testInfo.outputPath('exported');
  mkdirSync(folder);
  await openSection(page, 'Projects');
  await choose(app, folder);
  await page.getByRole('row', { name: /Pets/ }).getByRole('button', { name: 'Export as files' }).click();
  await expect(page.getByRole('status')).toContainText(`Exported “Pets” to ${folder}.`);
  expect(readdirSync(path.join(folder, 'collections', 'pet-store')).sort()).toEqual(['collection.json', 'list-pets.json', 'remove-a-pet.json']);
  const request = JSON.parse(readFileSync(path.join(folder, 'collections', 'pet-store', 'list-pets.json'), 'utf8'));
  expect(request).toMatchObject({ name: 'List pets', definition: { url: '{{baseUrl}}/pets', auth: { type: 'BEARER', token: '{{token}}' } } });
  expect(readdirSync(path.join(folder, 'environments'))).toEqual(['pet-store.json']);

  await choose(app, folder);
  await page.getByRole('button', { name: 'Open from files' }).click();
  await expect(page.getByRole('cell', { name: 'Pets 2', exact: true })).toBeVisible();
  await expect(page.getByRole('status')).toContainText('Opened “Pets 2” from its files.');
  await page.screenshot({ path: testInfo.outputPath('projects-from-files.png') });
  await app.close();
});

test('hands what the main process picked or saved to the page', async ({}, testInfo) => {
  const { app, page } = await launch(testInfo.outputPath('user-data'));
  await expect(backendState(page)).toHaveText('Backend ready');
  const picked = testInfo.outputPath('photo.png');
  writeFileSync(picked, 'png');
  await choose(app, picked);
  expect(await page.evaluate(() => window.reqo.files.choose())).toEqual({ ok: true, data: { path: picked, name: 'photo.png', sizeBytes: 3 } });

  const saved = testInfo.outputPath('calls.har');
  await app.evaluate(({ dialog }, file) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
  }, saved);
  expect(await page.evaluate(() => window.reqo.capture.export('{"log":{}}'))).toEqual({ ok: true, data: true });
  expect(readFileSync(saved, 'utf8')).toBe('{"log":{}}');
  await app.close();
});
