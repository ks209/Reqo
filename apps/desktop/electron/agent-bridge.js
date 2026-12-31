const http = require('node:http');
const { randomBytes, timingSafeEqual } = require('node:crypto');
const { rm, writeFile } = require('node:fs/promises');

/** Stands for a secret that an assistant is not shown. Sent back unchanged, it keeps the stored value. */
const MASK = '••••••••';
/** The backend (CredentialNames.java) and the page (lib/credentials.js) use the same names. Change them together. */
const CREDENTIAL =
  /authorization|cookie|token|secret|passw|pwd|api[-_]?key|access[-_]?key|credential|signature|session[-_]?id|^x-auth|^(?:auth|key|sig|jwt|pin|otp)$/i;
/** Shorter values are only hidden where they stand alone. Inside other text they match by chance. */
const MIN_HIDDEN_LENGTH = 4;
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
 * is deleted when it stops. An assistant can set variables but never read their values, wherever these turn up, and
 * credentials and credential headers are masked.
 *
 * @param handlers the IPC handlers, by channel, which check their arguments
 * @param onChange called with the operation after something was changed, so the page can show it
 */
function createAgentBridge({ handlers, file, onChange = () => {}, log = () => {} }) {
  let server = null;
  let token = null;
  // Values seen so far. One that was changed or removed since may still be in the History.
  const known = { all: new Set(), secret: new Set() };

  const run = (operation, args) => perform(handlers, operation, args, known);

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
async function perform(handlers, operation, args, known) {
  const call = (name, ...rest) => handlers[name](...rest);
  /** Runs it, then hides the values of variables in what it gives. Without knowing them, it does not run. */
  const guarded = async (change, ...rest) => {
    const problem = await learnVariables(call, known);
    return problem ?? mapData(await call(operation, ...rest), change);
  };
  switch (operation) {
    case 'requests:list':
      return mapData(await call(operation, ...args), (requests) => requests.map((request) => ({ ...request, url: maskUrl(request.url) })));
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
    case 'requests:create': {
      const [collectionId, request] = args;
      return mapData(await call(operation, collectionId, { ...request, definition: unmaskDefinition(request?.definition, null) }), maskRequest);
    }
    case 'requests:send': {
      // A saved request can be sent by its id alone, so its credentials never leave Reqo.
      const [environmentId, definition, from] = args;
      let sent = unmaskDefinition(definition, null, !from?.requestId);
      if (from?.requestId) {
        const stored = await call('requests:get', from.requestId);
        if (!stored.ok) return stored;
        sent = definition ? unmaskDefinition(definition, stored.data.definition) : stored.data.definition;
      }
      if (!sent) throw new Error('Give a request definition, or the id of a saved request.');
      return guarded((result) => hideValues(maskResult(result), known), environmentId, sent, from);
    }
    case 'environments:list':
      return mapData(await call(operation, ...args), (list) => list.map(maskEnvironment));
    case 'environments:create': {
      const [projectId, environment] = args;
      const variables = keepVariables(environment?.variables, []);
      return mapData(await call(operation, projectId, { ...environment, variables }), maskEnvironment);
    }
    case 'environments:update': {
      // What is stored tells which values to keep, and which must stay secret.
      const [environmentId, environment, projectId] = args;
      if (!projectId) throw new Error('Give the project id too.');
      const listed = await call('environments:list', projectId);
      if (!listed.ok) return listed;
      const stored = listed.data.find(({ id }) => id === environmentId)?.variables ?? [];
      learn(stored, known);
      const variables = keepVariables(environment?.variables, stored);
      return mapData(await call(operation, environmentId, { ...environment, variables }), maskEnvironment);
    }
    case 'history:list':
      return guarded((entries) => hideValues(entries.map((entry) => ({ ...entry, url: maskUrl(entry.url) })), known), ...args);
    case 'history:get':
      return guarded(
        (entry) =>
          hideValues({ ...entry, definition: maskDefinition(entry.definition), result: entry.result && maskResult(entry.result) }, known),
        ...args,
      );
    case 'runs:get':
    case 'runs:start':
      return guarded((run) => maskRun(run, known), ...args);
    case 'runs:list':
      return guarded((runs) => hideValues(runs, known), ...args);
    case 'capture:state':
      // The pairing code lets a phone connect, so it stays in Reqo.
      return guarded(
        ({ pairingCode, pairingLink, ...state }) => hideSecrets({ ...state, ...(state.calls && { calls: state.calls.map(maskCall) }) }, known),
        ...args,
      );
    case 'capture:call':
      return guarded((captured) => hideSecrets(maskCall(captured), known), ...args);
    case 'capture:calls':
      return guarded((calls) => hideSecrets(calls.map(maskCall), known), ...args);
    case 'mocks:activity':
      // Apps that call a mock may send their real credentials.
      return guarded(
        (activity) =>
          hideSecrets(
            {
              ...activity,
              log: activity.log.map((entry) => ({ ...entry, path: maskUrl(entry.path), requestHeaders: maskRows(entry.requestHeaders) })),
            },
            known,
          ),
        ...args,
      );
    default:
      return call(operation, ...args);
  }
}

function mapData(result, change) {
  return result?.ok && result.data != null ? { ...result, data: change(result.data) } : result;
}

// --- variables: an assistant sets them, and never reads them

function learn(variables, known) {
  for (const { value, secret } of variables ?? []) {
    if (!value) continue;
    known.all.add(value);
    if (secret) known.secret.add(value);
  }
}

/** Reads the variables of every environment. Gives the failed result if it cannot, and otherwise nothing. */
async function learnVariables(call, known) {
  const projects = await call('projects:list');
  if (!projects.ok) return projects;
  for (const { id } of projects.data) {
    const environments = await call('environments:list', id);
    if (!environments.ok) return environments;
    environments.data.forEach(({ variables }) => learn(variables, known));
  }
  return null;
}

/** Puts stored values back where the assistant sent the mask. A secret variable stays secret. */
function keepVariables(variables, stored) {
  if (!Array.isArray(variables)) return variables;
  return variables.map((variable) => {
    const former = stored.find(({ name }) => name === variable.name);
    if (variable.value === MASK && !former) {
      throw new Error(`No value is stored for “${variable.name}”, so give one. To rename a variable, set its value again.`);
    }
    return {
      ...variable,
      value: variable.value === MASK ? former.value : variable.value,
      secret: variable.secret === true || former?.secret === true,
    };
  });
}

function maskEnvironment(environment) {
  return { ...environment, variables: environment.variables?.map((variable) => ({ ...variable, value: variable.value && MASK })) };
}

/** What names or classifies something is never a value. */
const NOT_TEXT = /^(?:id|.*Id|status|type|method|branch|source|operator|code|errorCode|.*At|at)$/;
/** Texts in which Reqo fills in variables, so that values of plain ones are hidden there too. */
const FILLED_IN = new Set(['url', 'message', 'errorMessage', 'description']);

/** How a value may be written in a URL, a form, JSON or a header. */
function spellings(values) {
  const all = new Set();
  for (const value of values) {
    if (value.length < MIN_HIDDEN_LENGTH) continue;
    all.add(value).add(new URLSearchParams([['', value]]).toString().slice(1));
    all.add(JSON.stringify(value).slice(1, -1)).add(Buffer.from(value).toString('base64'));
    all.add(encodeURIComponent(value.toWellFormed()));
  }
  return [...all].sort((a, b) => b.length - a.length);
}

function hide(data, { all, secret }) {
  const everywhere = spellings(secret);
  const filledIn = spellings(all);
  const walk = (value, key) => {
    if (Array.isArray(value)) return value.map((item) => walk(item, key));
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, walk(item, name)]));
    if (typeof value !== 'string' || NOT_TEXT.test(key ?? '')) return value;
    if (secret.has(value)) return MASK;
    return (FILLED_IN.has(key) ? filledIn : everywhere).reduce((text, spelling) => text.replaceAll(spelling, MASK), value);
  };
  return walk(data);
}

/** Hides secret variables everywhere, and plain ones where Reqo filled them in. */
const hideValues = (data, known) => hide(data, known);
/** Hides secret variables only: for what other programs sent, where a plain value is there by chance. */
const hideSecrets = (data, { secret }) => hide(data, { all: secret, secret });

// --- credentials

const maskRequest = (request) => ({ ...request, definition: maskDefinition(request.definition) });

/** A value that only names variables shows nothing secret, so it stays. */
const hidden = (value) => (value && !/^\s*(?:Bearer\s+|Basic\s+)?\{\{[^}]+\}\}\s*$/i.test(value) ? MASK : value);

function maskRows(rows) {
  return rows?.map((row) => (CREDENTIAL.test(row.name) ? { ...row, value: hidden(row.value) } : row));
}

/** Hides the password in an address, and parameters named like credentials. */
function maskUrl(url) {
  if (typeof url !== 'string') return url;
  return url
    .replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/?#@]*@/i, `$1${MASK}@`)
    .replace(/([?&])([^=&#]+)=([^&#]*)/g, (pair, separator, name, value) =>
      CREDENTIAL.test(decode(name)) ? `${separator}${name}=${hidden(value)}` : pair,
    );
}

function decode(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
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
  return { ...definition, url: maskUrl(definition.url), auth, headers: maskRows(definition.headers), params: maskRows(definition.params) };
}

/** The part of a URL that decides where it goes, as typed. */
const destination = (url) => /^(?:[a-z][a-z0-9+.-]*:\/\/)?[^/?#]*/i.exec(String(url ?? '').trim())[0].toLowerCase();

/**
 * Puts stored values back where the assistant sent the mask. They only go where they were saved to go: otherwise an
 * assistant could have them sent to any server.
 */
function unmaskDefinition(next, stored, refuse = true) {
  if (!next) return next;
  let used = false;
  const keep = (value, storedValue, what) => {
    if (value !== MASK) return value;
    if (!storedValue) {
      if (!refuse) return value;
      throw new Error(`No value is stored for ${what}, so give one, such as a {{variable}}.`);
    }
    used = true;
    return storedValue;
  };
  const rows = (list, storedList = []) =>
    list?.map((row) => ({ ...row, value: keep(row.value, storedList.find(({ name }) => name === row.name)?.value, `“${row.name}”`) }));
  let { url } = next;
  if (typeof url === 'string' && url.includes(MASK)) {
    if (url === maskUrl(stored?.url)) url = stored.url;
    else if (refuse) throw new Error('The URL holds a hidden credential. Send it unchanged, or put a {{variable}} in its place.');
  }
  const definition = {
    ...next,
    url,
    auth: next.auth && {
      ...next.auth,
      token: keep(next.auth.token, stored?.auth?.token, 'the token'),
      password: keep(next.auth.password, stored?.auth?.password, 'the password'),
      keyValue: keep(next.auth.keyValue, stored?.auth?.keyValue, 'the API key'),
      oauth2: next.auth.oauth2 && {
        ...next.auth.oauth2,
        clientSecret: keep(next.auth.oauth2.clientSecret, stored?.auth?.oauth2?.clientSecret, 'the client secret'),
      },
    },
    headers: rows(next.headers, stored?.headers),
    params: rows(next.params, stored?.params),
  };
  if (used && destination(url) !== destination(stored.url)) {
    throw new Error('Stored credentials only go to the address they were saved with. Keep the start of the URL, or give other credentials.');
  }
  return definition;
}

function maskResponse(response) {
  return response && { ...response, headers: maskRows(response.headers) };
}

/** Shows the address without secrets that the backend gives, never the one that was sent. */
function maskResult({ safeUrl, ...result }) {
  return { ...result, url: maskUrl(safeUrl ?? result.url), response: maskResponse(result.response) };
}

/** Variables of a run are hidden like those of an environment, and what they hold is hidden in its texts. */
function maskRun(run, known) {
  const values = { all: new Set(known.all), secret: new Set(known.secret) };
  for (const variables of [run.variables, ...(run.steps ?? []).map((step) => step.variables)]) {
    learn(Object.entries(variables ?? {}).map(([name, value]) => ({ value, secret: CREDENTIAL.test(name) })), values);
  }
  const maskAll = (variables) => variables && Object.fromEntries(Object.keys(variables).map((name) => [name, MASK]));
  return {
    ...hideValues(
      {
        ...run,
        steps: run.steps?.map((step) => ({
          ...step,
          // A condition tells both of its values.
          message: step.type === 'CONDITION' ? step.message?.replace(/^(True|False): .*$/s, '$1') : step.message,
          request: step.request && { ...step.request, url: maskUrl(step.request.url) },
          response: maskResponse(step.response),
          variables: maskAll(step.variables),
        })),
      },
      values,
    ),
    variables: maskAll(run.variables),
  };
}

function maskCall(call) {
  return {
    ...call,
    url: maskUrl(call.url),
    ...(call.requestHeaders && { requestHeaders: maskRows(call.requestHeaders) }),
    ...(call.response !== undefined && { response: maskResponse(call.response) }),
  };
}

module.exports = { createAgentBridge, MASK, OPERATIONS };
