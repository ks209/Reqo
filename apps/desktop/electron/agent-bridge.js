const http = require('node:http');
const { randomBytes, timingSafeEqual } = require('node:crypto');
const { rm, writeFile } = require('node:fs/promises');

/** Stands for a secret that an assistant is not shown. Sent back unchanged, it keeps the stored value. */
const MASK = '••••••••';
const CREDENTIAL = /authorization|cookie|token|secret|password|api-?key/i;
const MAX_BODY_BYTES = 16 * 1024 * 1024;

/**
 * What an AI assistant may do through Reqo, and whether it changes something. Anything else is refused: no deleting of
 * projects, collections, environments or history, and no files.
 */
const OPERATIONS = {
  'projects:list': 'read',
  'projects:create': 'change',
  'collections:list': 'read',
  'collections:create': 'change',
  'collections:rename': 'change',
  'requests:list': 'read',
  'requests:get': 'read',
  'requests:create': 'change',
  'requests:update': 'change',
  'requests:delete': 'change',
  'requests:send': 'change', // it adds to the history
  'environments:list': 'read',
  'environments:create': 'change',
  'environments:update': 'change',
  'workflows:list': 'read',
  'workflows:get': 'read',
  'workflows:create': 'change',
  'workflows:update': 'change',
  'workflows:delete': 'change',
  'runs:start': 'change',
  'runs:list': 'read',
  'runs:get': 'read',
  'runs:cancel': 'change',
  'mocks:list': 'read',
  'mocks:get': 'read',
  'mocks:create': 'change',
  'mocks:update': 'change',
  'mocks:start': 'change',
  'mocks:stop': 'change',
  'mocks:scenario': 'change',
  'mocks:reset': 'change',
  'mocks:activity': 'read',
  'history:list': 'read',
  'history:get': 'read',
  'capture:state': 'read',
  'capture:call': 'read',
  'capture:calls': 'read',
};

/**
 * Lets AI assistants, through Reqo's MCP server, use the operations above while the user allows it. It listens on
 * 127.0.0.1 with a token of its own, made at each start, and writes both to `file` for the MCP server to read. The file
 * is deleted when it stops. Secrets are never shown: secret variables, credentials and credential headers are masked.
 *
 * @param handlers the IPC handlers, by channel, which check their arguments
 * @param onChange called with the operation after something was changed, so the page can show it
 */
function createAgentBridge({ handlers, file, onChange = () => {}, log = () => {} }) {
  let server = null;
  let token = null;

  const run = (operation, args) => perform(handlers, operation, args);

  async function handle(request, response) {
    const reply = (status, body) => {
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    const given = Buffer.from(String(request.headers.authorization ?? ''));
    const expected = Buffer.from(`Bearer ${token}`);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      return reply(401, { ok: false, error: { code: 'UNAUTHORIZED', message: 'Not allowed.' } });
    }
    if (request.method !== 'POST' || request.url !== '/call') {
      return reply(404, { ok: false, error: { code: 'NOT_FOUND', message: 'Unknown address.' } });
    }
    let text = '';
    for await (const chunk of request) {
      text += chunk;
      if (text.length > MAX_BODY_BYTES) return reply(413, { ok: false, error: { code: 'TOO_LARGE', message: 'Too large.' } });
    }
    let operation;
    let args;
    try {
      ({ operation, args = [] } = JSON.parse(text));
    } catch {
      return reply(400, { ok: false, error: { code: 'BAD_REQUEST', message: 'Send JSON: { operation, args }.' } });
    }
    if (!Object.hasOwn(OPERATIONS, operation) || !Array.isArray(args)) {
      return reply(404, { ok: false, error: { code: 'UNKNOWN_OPERATION', message: `Reqo does not offer “${operation}”.` } });
    }
    try {
      const result = await run(operation, args);
      if (result?.ok && OPERATIONS[operation] === 'change') onChange(operation);
      reply(200, result ?? { ok: true, data: null });
    } catch (error) {
      reply(200, { ok: false, error: { code: 'INVALID', message: error.message } });
    }
  }

  return {
    get running() {
      return server !== null;
    },
    async start() {
      if (server) return;
      token = randomBytes(32).toString('hex');
      const created = http.createServer((request, response) =>
        handle(request, response).catch((error) => {
          log(`Agent call failed: ${error.message}`);
          if (!response.headersSent) response.writeHead(500).end();
        }),
      );
      await new Promise((resolve, reject) => {
        created.once('error', reject);
        created.listen(0, '127.0.0.1', resolve);
      });
      server = created;
      const { port } = server.address();
      await writeFile(file, JSON.stringify({ port, token, pid: process.pid }), { encoding: 'utf8', mode: 0o600 });
      log(`AI assistants can use Reqo on port ${port}`);
    },
    async stop() {
      const closing = server;
      server = null;
      token = null;
      await rm(file, { force: true });
      if (closing) await new Promise((resolve) => closing.close(() => resolve()));
    },
  };
}

/** Runs an operation, hiding secrets in what it gives and keeping stored ones where the assistant sent the mask. */
async function perform(handlers, operation, args) {
  const call = (name, ...rest) => handlers[name](...rest);
  switch (operation) {
    case 'requests:get':
      return mapData(await call(operation, ...args), maskRequest);
    case 'requests:update': {
      const [requestId, request] = args;
      const stored = await call('requests:get', requestId);
      if (!stored.ok) return stored;
      return mapData(
        await call(operation, requestId, { ...request, definition: unmaskDefinition(request?.definition, stored.data.definition) }),
        maskRequest,
      );
    }
    case 'requests:create':
      return mapData(await call(operation, ...args), maskRequest);
    case 'requests:send': {
      // A saved request can be sent by its id alone, so its credentials never leave Reqo.
      const [environmentId, definition, from] = args;
      let sent = definition;
      if (from?.requestId) {
        const stored = await call('requests:get', from.requestId);
        if (!stored.ok) return stored;
        sent = definition ? unmaskDefinition(definition, stored.data.definition) : stored.data.definition;
      }
      if (!sent) throw new Error('Give a request definition, or the id of a saved request.');
      return mapData(await call(operation, environmentId, sent, from), maskResult);
    }
    case 'environments:list':
    case 'environments:create':
      return mapData(await call(operation, ...args), (data) => (Array.isArray(data) ? data.map(maskEnvironment) : maskEnvironment(data)));
    case 'environments:update': {
      // The project is needed to read what is stored.
      const [environmentId, environment, projectId] = args;
      let variables = environment?.variables;
      if (Array.isArray(variables) && variables.some(({ value }) => value === MASK)) {
        if (!projectId) throw new Error('Give the project id, to keep secret values that were sent masked.');
        const listed = await call('environments:list', projectId);
        if (!listed.ok) return listed;
        const stored = listed.data.find(({ id }) => id === environmentId)?.variables ?? [];
        variables = variables.map((variable) =>
          variable.value === MASK ? { ...variable, value: stored.find(({ name }) => name === variable.name)?.value ?? '' } : variable,
        );
      }
      return mapData(await call(operation, environmentId, { ...environment, variables }), maskEnvironment);
    }
    case 'history:get':
      return mapData(await call(operation, ...args), (entry) => ({
        ...entry,
        definition: maskDefinition(entry.definition),
        result: entry.result && maskResult(entry.result),
      }));
    case 'runs:get':
    case 'runs:start':
      return mapData(await call(operation, ...args), maskRun);
    case 'capture:state':
      // The pairing code lets a phone connect, so it stays in Reqo.
      return mapData(await call(operation, ...args), ({ pairingCode, pairingLink, ...state }) => state);
    case 'capture:call':
      return mapData(await call(operation, ...args), maskCall);
    case 'mocks:activity':
      // Apps that call a mock may send their real credentials.
      return mapData(await call(operation, ...args), (activity) => ({
        ...activity,
        log: activity.log.map((entry) => ({ ...entry, requestHeaders: maskRows(entry.requestHeaders) })),
      }));
    case 'capture:calls':
      return mapData(await call(operation, ...args), (calls) => calls.map(maskCall));
    default:
      return call(operation, ...args);
  }
}

function mapData(result, change) {
  return result?.ok && result.data != null ? { ...result, data: change(result.data) } : result;
}

const maskRequest = (request) => ({ ...request, definition: maskDefinition(request.definition) });

/** A value that only names variables shows nothing secret, so it stays. */
const hidden = (value) => (value && !/^\s*(?:Bearer\s+|Basic\s+)?\{\{[^}]+\}\}\s*$/i.test(value) ? MASK : value);

function maskRows(rows) {
  return rows?.map((row) => (CREDENTIAL.test(row.name) ? { ...row, value: hidden(row.value) } : row));
}

function maskDefinition(definition) {
  if (!definition) return definition;
  const auth = definition.auth && {
    ...definition.auth,
    token: hidden(definition.auth.token),
    password: hidden(definition.auth.password),
    keyValue: hidden(definition.auth.keyValue),
    oauth2: definition.auth.oauth2 && { ...definition.auth.oauth2, clientSecret: hidden(definition.auth.oauth2.clientSecret) },
  };
  return { ...definition, auth, headers: maskRows(definition.headers), params: maskRows(definition.params) };
}

/** Puts stored values back where the assistant sent the mask. */
function unmaskDefinition(next, stored) {
  if (!next) return next;
  const keep = (value, storedValue) => (value === MASK ? (storedValue ?? '') : value);
  const rows = (list, storedList = []) =>
    list?.map((row) => (row.value === MASK ? { ...row, value: storedList.find(({ name }) => name === row.name)?.value ?? '' } : row));
  return {
    ...next,
    auth: next.auth && {
      ...next.auth,
      token: keep(next.auth.token, stored?.auth?.token),
      password: keep(next.auth.password, stored?.auth?.password),
      keyValue: keep(next.auth.keyValue, stored?.auth?.keyValue),
      oauth2: next.auth.oauth2 && {
        ...next.auth.oauth2,
        clientSecret: keep(next.auth.oauth2.clientSecret, stored?.auth?.oauth2?.clientSecret),
      },
    },
    headers: rows(next.headers, stored?.headers),
    params: rows(next.params, stored?.params),
  };
}

function maskResponse(response) {
  return response && { ...response, headers: maskRows(response.headers) };
}

function maskResult(result) {
  return { ...result, response: maskResponse(result.response) };
}

/** Variables named like credentials, such as a token taken from a login, are hidden. */
function maskVariables(variables) {
  if (!variables) return variables;
  return Object.fromEntries(Object.entries(variables).map(([name, value]) => [name, CREDENTIAL.test(name) ? MASK : value]));
}

function maskRun(run) {
  return {
    ...run,
    variables: maskVariables(run.variables),
    steps: run.steps?.map((step) => ({ ...step, response: maskResponse(step.response), variables: maskVariables(step.variables) })),
  };
}

function maskEnvironment(environment) {
  return {
    ...environment,
    variables: environment.variables?.map((variable) => (variable.secret ? { ...variable, value: MASK } : variable)),
  };
}

function maskCall(call) {
  return { ...call, requestHeaders: maskRows(call.requestHeaders), ...(call.response !== undefined && { response: maskResponse(call.response) }) };
}

module.exports = { createAgentBridge, MASK, OPERATIONS };
