import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { connectionFiles, createClient } from '../connection.mjs';
import { createServer } from '../server.mjs';

const require = createRequire(import.meta.url);
const { createAgentBridge, MASK } = require('../../desktop/electron/agent-bridge.js');

const PROJECT = '00000000-0000-4000-8000-000000000001';
const REQUEST = '00000000-0000-4000-8000-000000000002';
const ENVIRONMENT = '00000000-0000-4000-8000-000000000003';
const WORKFLOW = '00000000-0000-4000-8000-000000000004';
const RUN = '00000000-0000-4000-8000-000000000005';

const ok = (data) => ({ ok: true, data });
let folder;
let bridge;
let client;
const sent = [];
const changes = [];
let stored;

function fakeHandlers() {
  stored = {
    request: {
      id: REQUEST,
      name: 'Login',
      definition: {
        method: 'POST',
        url: '{{baseUrl}}/login',
        params: [],
        headers: [{ name: 'X-Api-Key', value: 'real-key', enabled: true }],
        body: { type: 'NONE', text: '', fields: [] },
        auth: { type: 'BEARER', token: 'real-token', oauth2: { tokenUrl: 'https://id.test/token', clientId: 'app', clientSecret: 'real-client-secret' } },
      },
    },
    environment: { id: ENVIRONMENT, name: 'Local', variables: [
        { name: 'password', value: 'hunter2', secret: true },
        { name: 'baseUrl', value: 'http://shop.test', secret: false },
      ],
    },
  };
  let polls = 0;
  return {
    'projects:list': async () => ok([{ id: PROJECT, name: 'Shop' }]),
    'projects:delete': async () => assert.fail('never offered'),
    'requests:get': async () => ok(structuredClone(stored.request)),
    'requests:update': async (_id, request) => {
      stored.request = { ...stored.request, ...request };
      return ok(structuredClone(stored.request));
    },
    'requests:send': async (environmentId, definition, from) => {
      sent.push({ environmentId, definition, from });
      return ok({
        url: 'http://shop.test/login?p=hunter2',
        safeUrl: 'http://shop.test/login?p=***',
        response: { status: 200, reason: 'OK', headers: [{ name: 'Set-Cookie', value: 'sid=1' }], body: '{"echo":"hunter2"}' },
        error: null,
      });
    },
    'history:list': async () => ok([{ id: RUN, method: 'GET', url: 'http://shop.test/a?p=hunter2&api_key=typed', status: 200 }]),
    'history:get': async () =>
      ok({
        id: RUN,
        definition: { ...structuredClone(stored.request.definition), url: '{{baseUrl}}/a?p={{password}}' },
        result: {
          url: 'http://shop.test/a?p=hunter2',
          response: { status: 200, headers: [], body: JSON.stringify({ form: 'p=hunter2', basic: Buffer.from('hunter2').toString('base64') }) },
        },
      }),
    'environments:list': async () => ok([structuredClone(stored.environment)]),
    'environments:update': async (_id, environment) => {
      stored.environment = { ...stored.environment, ...environment };
      return ok(structuredClone(stored.environment));
    },
    'runs:start': async () => ok({ id: RUN, workflowName: 'Order', status: 'RUNNING', steps: [] }),
    'runs:get': async () =>
      ok(
        ++polls < 2
          ? { id: RUN, workflowName: 'Order', status: 'RUNNING', steps: [] }
          : {
              id: RUN,
              workflowName: 'Order',
              status: 'FAILED',
              message: '“Check” failed.',
              variables: { token: 'abc-def', userId: 'user-77' },
              steps: [
                {
                  name: 'Login',
                  type: 'HTTP_REQUEST',
                  status: 'PASSED',
                  request: { method: 'POST', url: 'http://shop.test/login/user-77' },
                  response: { status: 200, reason: 'OK', headers: [], body: '{"token":"abc-def"}' },
                },
                { name: 'Is it', type: 'CONDITION', status: 'PASSED', branch: 'TRUE', message: 'True: “7” equals “7”' },
                {
                  name: 'Check',
                  type: 'ASSERTION',
                  status: 'FAILED',
                  checks: [{ description: 'Status equals 201', passed: false, actual: '200' }],
                },
              ],
            },
      ),
    'workflows:create': async (projectId, name) => ok({ id: WORKFLOW, name }),
    'workflows:update': async (workflowId, workflow) => ok({ id: workflowId, ...workflow, problems: [] }),
  };
}

before(async () => {
  folder = await mkdtemp(path.join(os.tmpdir(), 'reqo-mcp-'));
  const file = path.join(folder, 'agent.json');
  bridge = createAgentBridge({ handlers: fakeHandlers(), file, onChange: (operation) => changes.push(operation) });
  await bridge.start();
  const server = createServer(createClient({ files: [file] }));
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  client = new Client({ name: 'test', version: '1' });
  await client.connect(clientSide);
});

after(async () => {
  await client?.close();
  await bridge?.stop();
  await rm(folder, { recursive: true, force: true });
});

const use = async (name, args = {}) => {
  const result = await client.callTool({ name, arguments: args });
  return { text: result.content[0].text, isError: result.isError === true };
};

test('offers tools for every part of Reqo, and marks those that only read', async () => {
  const { tools } = await client.listTools();
  const names = tools.map(({ name }) => name);
  for (const name of ['list_projects', 'send_request', 'save_workflow', 'run_workflow', 'list_history', 'list_captured_calls', 'save_mock', 'run_mock']) {
    assert.ok(names.includes(name), name);
  }
  assert.equal(tools.find(({ name }) => name === 'list_projects').annotations.readOnlyHint, true);
  assert.equal(tools.find(({ name }) => name === 'delete_workflow').annotations.destructiveHint, true);
});

test('reads Reqo through the bridge', async () => {
  const { text } = await use('list_projects');
  assert.deepEqual(JSON.parse(text), [{ id: PROJECT, name: 'Shop' }]);
});

test('never shows credentials, and keeps them when the mask is sent back', async () => {
  const read = JSON.parse((await use('get_request', { requestId: REQUEST })).text);
  assert.equal(read.definition.auth.token, MASK);
  assert.equal(read.definition.headers[0].value, MASK);
  assert.doesNotMatch(JSON.stringify(read), /real-/);

  read.definition.url = '{{baseUrl}}/sign-in';
  await use('save_request', { requestId: REQUEST, name: 'Login', definition: read.definition });
  assert.equal(stored.request.definition.auth.token, 'real-token');
  assert.equal(stored.request.definition.headers[0].value, 'real-key');
  assert.equal(stored.request.definition.auth.oauth2.clientSecret, 'real-client-secret');
  assert.equal(stored.request.definition.url, '{{baseUrl}}/sign-in');
  assert.ok(changes.includes('requests:update'));

  const environments = JSON.parse((await use('list_environments', { projectId: PROJECT })).text);
  assert.equal(environments[0].variables[0].value, MASK);
  await use('save_environment', {
    projectId: PROJECT,
    environmentId: ENVIRONMENT,
    name: 'Local',
    variables: [...environments[0].variables, { name: 'page', value: '2', secret: false }],
  });
  assert.equal(stored.environment.variables[0].value, 'hunter2');
  assert.equal(stored.environment.variables[1].value, 'http://shop.test');
});

test('sets variables but never shows their values, whatever is asked', async () => {
  const save = (variables) => use('save_environment', { projectId: PROJECT, environmentId: ENVIRONMENT, name: 'Local', variables });
  const kept = [{ name: 'baseUrl', value: MASK }];

  // Asking for a secret as if it were a plain variable.
  const { text } = await save([{ name: 'password', value: MASK, secret: false }, ...kept]);
  assert.doesNotMatch(text, /hunter2|shop\.test/);
  assert.deepEqual(stored.environment.variables[0], { name: 'password', value: 'hunter2', secret: true });
  assert.doesNotMatch((await use('list_environments', { projectId: PROJECT })).text, /hunter2|shop\.test/);

  // Under another name there is nothing to keep, and nothing is lost.
  const renamed = await save([{ name: 'other', value: MASK }, ...kept]);
  assert.equal(renamed.isError, true);
  assert.equal(stored.environment.variables[0].value, 'hunter2');

  for (const [tool, args] of [
    ['list_history', {}],
    ['get_history_entry', { entryId: RUN }],
    ['send_request', { requestId: REQUEST, environmentId: ENVIRONMENT }],
  ]) {
    const result = await use(tool, args);
    assert.equal(result.isError, false, result.text);
    assert.doesNotMatch(result.text, /hunter2|shop\.test|typed|real-|aHVudGVyMg/, tool);
  }

  // A value that was replaced is still in the History.
  await save([{ name: 'password', value: 'new-value', secret: true }, ...kept]);
  assert.doesNotMatch((await use('get_history_entry', { entryId: RUN })).text, /hunter2/);
  await save([{ name: 'password', value: 'hunter2', secret: true }, ...kept]);
});

test('never sends stored credentials to another address', async () => {
  const { definition } = JSON.parse((await use('get_request', { requestId: REQUEST })).text);
  const count = sent.length;
  for (const url of ['https://evil.test/login', '{{baseUrl}}.evil.test/login', '{{baseUrl}}@evil.test/login']) {
    const elsewhere = { ...definition, url };
    assert.match((await use('send_request', { requestId: REQUEST, definition: elsewhere })).text, /only go to the address/);
    assert.match((await use('save_request', { requestId: REQUEST, name: 'Login', definition: elsewhere })).text, /only go to the address/);
  }
  assert.equal(sent.length, count);
  assert.equal(stored.request.definition.auth.token, 'real-token');
});

test('sends a saved request by its id, with its stored credentials, and hides cookies it gets', async () => {
  const { text } = await use('send_request', { requestId: REQUEST, environmentId: ENVIRONMENT, projectId: PROJECT });
  assert.equal(sent.at(-1).definition.auth.token, 'real-token');
  assert.equal(sent.at(-1).from.requestId, REQUEST);
  const result = JSON.parse(text);
  assert.equal(result.response.status, 200);
  assert.equal(result.response.headers[0].value, MASK);
});

test('runs a workflow, waits for it to end, and tells what each step did', async () => {
  const { text } = await use('run_workflow', { workflowId: WORKFLOW });
  assert.match(text, /FAILED/);
  assert.match(text, /PASSED Login → 200 OK/);
  assert.match(text, /FAILED Status equals 201 \(got 200\)/);

  const whole = (await use('get_run', { runId: RUN })).text;
  assert.doesNotMatch(whole, /abc-def|user-77|shop\.test|“7”/);
  assert.deepEqual(JSON.parse(whole).variables, { token: MASK, userId: MASK });
});

test('creates a workflow with its steps in one call', async () => {
  const { text, isError } = await use('save_workflow', {
    projectId: PROJECT,
    name: 'Order',
    steps: [{ id: 'login', y: 0, config: { type: 'HTTP_REQUEST', requestId: REQUEST } }],
  });
  assert.equal(isError, false, text);
  assert.equal(JSON.parse(text).nodes[0].config.requestId, REQUEST);
});

test('explains what to do when Reqo is closed or does not offer something', async () => {
  const closed = createServer(createClient({ files: [path.join(folder, 'missing.json')] }));
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  await closed.connect(serverSide);
  const other = new Client({ name: 'test', version: '1' });
  await other.connect(clientSide);
  const result = await other.callTool({ name: 'list_projects', arguments: {} });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /Open Reqo/);
  await other.close();

  const { port, token } = JSON.parse(await readFile(path.join(folder, 'agent.json'), 'utf8'));
  const refused = await fetch(`http://127.0.0.1:${port}/call`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ operation: 'projects:delete', args: [PROJECT] }),
  });
  assert.equal(refused.status, 404);
  const unauthorized = await fetch(`http://127.0.0.1:${port}/call`, {
    method: 'POST',
    body: JSON.stringify({ operation: 'projects:list' }),
  });
  assert.equal(unauthorized.status, 401);
});

test('finds Reqo in the usual data folder of each system', () => {
  assert.equal(connectionFiles({ APPDATA: 'C:\\Users\\a\\AppData\\Roaming' }, 'win32', 'C:\\Users\\a')[0], path.join('C:\\Users\\a\\AppData\\Roaming', 'Reqo', 'agent.json'));
  assert.equal(connectionFiles({}, 'darwin', '/Users/a')[0], path.join('/Users/a', 'Library', 'Application Support', 'Reqo', 'agent.json'));
  assert.deepEqual(connectionFiles({ REQO_AGENT_FILE: '/x/agent.json' }), ['/x/agent.json']);
});
