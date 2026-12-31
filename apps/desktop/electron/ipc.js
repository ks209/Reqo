// Above the backend's own limit (reqo.send.timeout), so its explanation arrives instead of ours.
// The backend gives up after the request's own limit (30 s by default, 300 s at most); this waits a little longer.
const SEND_DEFAULT_SECONDS = 30;
const SEND_MAX_SECONDS = 300;
const SEND_GRACE_MS = 10_000;

/**
 * Registers the IPC handlers behind preload.js.
 *
 * @param ipcMain       Electron's ipcMain
 * @param backend       the BackendManager
 * @param nativeTheme   Electron's nativeTheme
 * @param allowedOrigin the only origin whose top-level page may call these handlers
 * @param saveFile      asks where to save a file and writes it there: ({ title, defaultName, filters, content }) => saved
 * @param agent         AI assistants' access: { state(), setEnabled(enabled) }
 * @param files         the files the user picked to upload: { choose(), check(definition) } (see chosen-files.js)
 * @param transfer      the folder and file pickers for importing and exporting (see project-folder.js)
 * @param usb           sets up phones on USB with adb: { connect({ port, pairingLink }) } (see adb.js)
 * @param updates       looks for newer releases: { state(), setEnabled(enabled), open() } (see updates.js)
 */
function registerIpc({ ipcMain, backend, nativeTheme, allowedOrigin, saveFile, agent, files, transfer, usb, updates = NO_UPDATES }) {
  const handlers = {
    ...createHandlers(backend, nativeTheme, saveFile, files, transfer, usb),
    'agent:state': () => agent.state(),
    'agent:set-enabled': (enabled) => agent.setEnabled(enabled === true),
    'updates:state': () => updates.state(),
    'updates:set-enabled': (enabled) => updates.setEnabled(enabled === true),
    'updates:open': () => updates.open(),
  };
  for (const [channel, handler] of Object.entries(handlers)) {
    ipcMain.handle(channel, (event, ...args) => {
      if (!isTrustedSender(event.senderFrame, allowedOrigin)) {
        throw new Error(`Blocked ${channel} from an untrusted page.`);
      }
      return handler(...args);
    });
  }
}

/** Without a file dialog, no request may upload a file. */
const NO_FILES = {
  choose: async () => null,
  check: async (definition) => {
    if (definition?.body?.type === 'MULTIPART' && definition.body.fields?.some?.((field) => field?.file === true)) {
      throw new Error('Files can be chosen only in the app.');
    }
  },
};

/** Without folder and file pickers, nothing is imported or exported. */
const NO_TRANSFER = {
  exportProject: async () => {
    throw new Error('Projects can be exported only in the app.');
  },
  importProject: async () => {
    throw new Error('Projects can be imported only in the app.');
  },
  readApiFile: async () => {
    throw new Error('Files can be imported only in the app.');
  },
};

/** Without a release to look for, as in tests. */
const NO_UPDATES = {
  state: () => ({ enabled: false, packaged: false, current: null, latest: null }),
  setEnabled: async () => NO_UPDATES.state(),
  open: async () => {
    throw new Error('No newer version was found.');
  },
};

/** Without adb, no phone is set up. */
const NO_USB = {
  connect: async () => {
    throw new Error('Phones can be set up only in the app.');
  },
};

/**
 * A channel the main process answers itself, such as one with a dialog. The page reads every answer as
 * { ok, data } or { ok, error }, as backend calls give, so this wraps the value, and turns a failure into an error the
 * page can show without Electron's prefix.
 */
function local(handler) {
  return async (...args) => {
    try {
      return { ok: true, data: (await handler(...args)) ?? null };
    } catch (error) {
      return error.result ?? { ok: false, error: { code: 'FAILED', message: error.message, fields: null } };
    }
  };
}

/** The data of a backend answer, or a throw that carries the failure. */
async function dataOf(pending) {
  const result = await pending;
  if (!result.ok) throw Object.assign(new Error(result.error.message), { result });
  return result.data;
}

/** One fixed backend call per channel. Ids are checked because they become part of a path. */
function createHandlers(backend, nativeTheme, saveFile, files = NO_FILES, transfer = NO_TRANSFER, usb = NO_USB) {
  const inProject = (projectId, resource) => `/api/projects/${id(projectId)}/${resource}`;
  return {
    'backend:status': () => backend.status,
    'backend:restart': () => backend.restart(),

    // Also decides the title bar and the page's prefers-color-scheme.
    'appearance:set-theme': (theme) => {
      if (!['system', 'light', 'dark'].includes(theme)) throw new Error('Invalid theme.');
      nativeTheme.themeSource = theme;
    },

    'projects:list': () => backend.request('GET', '/api/projects'),
    'projects:create': (project) =>
      backend.request('POST', '/api/projects', {
        name: text(project?.name),
        description: text(project?.description),
      }),

    'collections:list': (projectId) => backend.request('GET', inProject(projectId, 'collections')),
    'collections:create': (projectId, name) =>
      backend.request('POST', inProject(projectId, 'collections'), { name: text(name) }),
    'collections:rename': (collectionId, name) =>
      backend.request('PUT', `/api/collections/${id(collectionId)}`, { name: text(name) }),
    'collections:delete': (collectionId) => backend.request('DELETE', `/api/collections/${id(collectionId)}`),

    'requests:list': (projectId) => backend.request('GET', inProject(projectId, 'requests')),
    'requests:get': (requestId) => backend.request('GET', `/api/requests/${id(requestId)}`),
    'requests:create': async (collectionId, request) =>
      (await files.check(request?.definition)) ??
      backend.request('POST', `/api/collections/${id(collectionId)}/requests`, requestInput(request)),
    'requests:update': async (requestId, request) =>
      (await files.check(request?.definition)) ??
      backend.request('PUT', `/api/requests/${id(requestId)}`, requestInput(request)),
    'requests:delete': (requestId) => backend.request('DELETE', `/api/requests/${id(requestId)}`),
    // `from` says where the request came from, for the history: { projectId, requestId, name }, and its sendId.
    'requests:send': async (environmentId, definition, from) =>
      (await files.check(definition)) ??
      backend.request(
        'POST',
        '/api/requests/send',
        {
          environmentId: optionalId(environmentId),
          definition,
          projectId: optionalId(from?.projectId),
          requestId: optionalId(from?.requestId),
          name: text(from?.name),
          sendId: from?.sendId == null ? null : sendId(from.sendId),
        },
        { timeoutMs: sendTimeoutMs(definition) },
      ),
    // What has arrived of a response that is still coming in, such as an event stream. Null when nothing has.
    'requests:progress': (id) => backend.request('GET', `/api/requests/send/${sendId(id)}/progress`),
    // Opens a dialog, so only a file the user picks can be sent. Gives { path, name, sizeBytes } or null.
    'files:choose': local(() => files.choose()),
    'requests:cookies': (environmentId) =>
      backend.request('GET', environmentId == null ? '/api/cookies' : `/api/cookies?environmentId=${id(environmentId)}`),
    'requests:clearCookies': (environmentId) =>
      backend.request('DELETE', environmentId == null ? '/api/cookies' : `/api/cookies?environmentId=${id(environmentId)}`),
    'requests:cancel': (id) => backend.request('POST', `/api/requests/send/${sendId(id)}/cancel`),

    'history:list': () => backend.request('GET', '/api/history'),
    'history:get': (entryId) => backend.request('GET', `/api/history/${id(entryId)}`),
    'history:delete': (entryId) => backend.request('DELETE', `/api/history/${id(entryId)}`),
    'history:clear': () => backend.request('DELETE', '/api/history'),

    'environments:list': (projectId) => backend.request('GET', inProject(projectId, 'environments')),
    'environments:create': (projectId, environment) =>
      backend.request('POST', inProject(projectId, 'environments'), environmentInput(environment)),
    'environments:update': (environmentId, environment) =>
      backend.request('PUT', `/api/environments/${id(environmentId)}`, environmentInput(environment)),
    'environments:delete': (environmentId) => backend.request('DELETE', `/api/environments/${id(environmentId)}`),

    'workflows:list': (projectId) => backend.request('GET', inProject(projectId, 'workflows')),
    'workflows:get': (workflowId) => backend.request('GET', `/api/workflows/${id(workflowId)}`),
    'workflows:create': (projectId, name) =>
      backend.request('POST', inProject(projectId, 'workflows'), { name: text(name) }),
    'workflows:update': (workflowId, workflow) =>
      backend.request('PUT', `/api/workflows/${id(workflowId)}`, workflowInput(workflow)),
    'workflows:delete': (workflowId) => backend.request('DELETE', `/api/workflows/${id(workflowId)}`),

    'mocks:list': (projectId) => backend.request('GET', inProject(projectId, 'mocks')),
    'mocks:get': (mockId) => backend.request('GET', `/api/mocks/${id(mockId)}`),
    'mocks:create': (projectId, mock) => backend.request('POST', inProject(projectId, 'mocks'), mockInput(mock)),
    'mocks:update': (mockId, mock) => backend.request('PUT', `/api/mocks/${id(mockId)}`, mockInput(mock)),
    'mocks:delete': (mockId) => backend.request('DELETE', `/api/mocks/${id(mockId)}`),
    'mocks:start': (mockId) => backend.request('POST', `/api/mocks/${id(mockId)}/start`),
    'mocks:stop': (mockId) => backend.request('POST', `/api/mocks/${id(mockId)}/stop`),
    'mocks:scenario': (mockId, scenarioId) =>
      backend.request('PUT', `/api/mocks/${id(mockId)}/scenario`, {
        scenarioId: typeof scenarioId === 'string' ? scenarioId : null,
      }),
    'mocks:reset': (mockId) => backend.request('POST', `/api/mocks/${id(mockId)}/reset`),
    'mocks:activity': (mockId, after) => backend.request('GET', `/api/mocks/${id(mockId)}/activity?after=${count(after ?? 0)}`),
    'mocks:peek': (mockId, path) =>
      backend.request('GET', `/api/mocks/${id(mockId)}/peek?path=${encodeURIComponent(text(path))}`),
    'mocks:clear-log': (mockId) => backend.request('DELETE', `/api/mocks/${id(mockId)}/log`),

    // options: { keepGoing, resetMocks, seed, iterations, data }, all optional.
    'runs:start': (workflowId, environmentId, options) =>
      backend.request('POST', `/api/workflows/${id(workflowId)}/runs`, {
        environmentId: optionalId(environmentId),
        ...runOptions(options),
      }),
    'runs:list': (projectId) => backend.request('GET', inProject(projectId, 'runs')),
    'runs:get': (runId) => backend.request('GET', `/api/runs/${id(runId)}`),
    'runs:cancel': (runId) => backend.request('POST', `/api/runs/${id(runId)}/cancel`),
    'runs:delete': (runId) => backend.request('DELETE', `/api/runs/${id(runId)}`),
    'runs:clear': (projectId) => backend.request('DELETE', inProject(projectId, 'runs')),
    // Saves a run that has ended as JUnit XML or an HTML page, where the user picks. Gives whether it was saved.
    'runs:report': local(async (runId, format) => {
      if (format !== 'JUNIT' && format !== 'HTML') throw new Error('Invalid report format.');
      const report = await dataOf(backend.request('GET', `/api/runs/${id(runId)}/report?format=${format}`));
      return saveFile({
        title: 'Save a report',
        defaultName: report.name,
        filters: format === 'JUNIT' ? [{ name: 'JUnit XML', extensions: ['xml'] }] : [{ name: 'Web page', extensions: ['html'] }],
        content: report.content,
      });
    }),

    'capture:state': (after) => backend.request('GET', `/api/capture?after=${count(after)}`),
    'capture:change': (wanted) =>
      backend.request('PUT', '/api/capture', { running: wanted?.running === true, wifi: wanted?.wifi === true }),
    // Runs adb for every phone and emulator on USB: forwards the capture port, and with pair, opens the pairing link.
    'capture:connect-usb': local(async (pair) => {
      const state = await dataOf(backend.request('GET', `/api/capture?after=${Number.MAX_SAFE_INTEGER}`));
      return usb.connect({ port: state.port, pairingLink: pair === true ? state.pairingLink : null });
    }),
    'capture:reset-pairing': () => backend.request('POST', '/api/capture/pairing'),
    'capture:use-code': (code) => backend.request('PUT', '/api/capture/pairing', { code: text(code) }),
    'capture:connect-address': (address) => backend.request('POST', '/api/capture/phones', { address: text(address) }),
    'capture:connect-phone': (phoneId) => backend.request('PUT', `/api/capture/phones/${phone(phoneId)}`),
    'capture:disconnect-phone': (phoneId) => backend.request('DELETE', `/api/capture/phones/${phone(phoneId)}`),
    'capture:call': (callId) => backend.request('GET', `/api/capture/calls/${count(callId)}`),
    'capture:frames': (callId) => backend.request('GET', `/api/capture/calls/${count(callId)}/frames`),
    'capture:clear': () => backend.request('DELETE', '/api/capture/calls'),
    // Rules that the connected apps apply to their calls. The backend checks each one.
    'capture:rules': () => backend.request('GET', '/api/capture/rules'),
    'capture:set-rules': (rules) => backend.request('PUT', '/api/capture/rules', { rules: ruleList(rules) }),
    'capture:replay': (callId) => backend.request('POST', `/api/capture/calls/${count(callId)}/replay`),
    'capture:calls': (callIds) => backend.request('GET', `/api/capture/calls?ids=${counts(callIds).join(',')}`),
    // The user picks the folder or file in a dialog each time, so the page names no path.
    // Gives the folder written to, or null when the user cancelled.
    'transfer:exportProject': local(async (projectId) => {
      const { files: projectFiles } = await dataOf(backend.request('GET', inProject(projectId, 'files')));
      const about = JSON.parse(projectFiles.find(({ path }) => path === 'reqo.json')?.content ?? '{}');
      return transfer.exportProject(projectFiles, about.name);
    }),
    // Gives the new project, or null.
    'transfer:importProject': local(async () => {
      const projectFiles = await transfer.importProject();
      if (!projectFiles) return null;
      return dataOf(backend.request('POST', '/api/projects/import', { files: projectFiles }, { timeoutMs: 120_000 }));
    }),
    // An OpenAPI, Swagger or Postman file, added to the project. Gives what was imported, or null.
    'transfer:importApi': local(async (projectId) => {
      const path = inProject(projectId, 'import');
      const file = await transfer.readApiFile();
      if (!file) return null;
      const result = await dataOf(backend.request('POST', path, { text: file.text }, { timeoutMs: 120_000 }));
      return { ...result, fileName: file.name };
    }),

    // The user picks the file in a dialog, so the page cannot name one. Gives whether it was saved.
    'capture:export': local((content) =>
      saveFile({
        title: 'Export calls',
        defaultName: `reqo-calls-${new Date().toISOString().slice(0, 10)}.har`,
        filters: [{ name: 'HTTP Archive', extensions: ['har'] }],
        content: text(content),
      }),
    ),
  };
}

function isTrustedSender(frame, allowedOrigin) {
  if (!frame || frame.parent) return false;
  try {
    // URL.origin is "null" for custom schemes, so compare scheme and host.
    const url = new URL(frame.url);
    return `${url.protocol}//${url.host}` === allowedOrigin;
  } catch {
    return false;
  }
}

// The backend validates the nested content. These only fix which top-level fields can be sent.
const requestInput = (request) => ({ name: text(request?.name), definition: request?.definition });
const workflowInput = (workflow) => ({ name: text(workflow?.name), nodes: workflow?.nodes, edges: workflow?.edges });
const mockInput = (mock) => ({
  name: text(mock?.name),
  port: Number.isSafeInteger(mock?.port) ? mock.port : 0,
  definition: mock?.definition,
});
const environmentInput = (environment) => ({
  name: text(environment?.name),
  variables: environment?.variables,
});

function id(value) {
  if (typeof value !== 'string' || !/^[0-9a-f-]{36}$/.test(value)) throw new Error('Invalid id.');
  return value;
}

function sendId(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9-]{1,64}$/.test(value)) throw new Error('Invalid send id.');
  return value;
}

/** How a run goes, checked: true or false, and a whole-number seed or none. */
function runOptions(options) {
  const seed = options?.seed;
  if (seed != null && !Number.isSafeInteger(seed)) throw new Error('Invalid seed.');
  const iterations = options?.iterations;
  if (iterations != null && !(Number.isInteger(iterations) && iterations >= 1 && iterations <= 1000)) throw new Error('Invalid iterations.');
  const data = options?.data ?? '';
  if (typeof data !== 'string' || data.length > 1_000_000) throw new Error('Invalid data.');
  return {
    keepGoing: options?.keepGoing === true,
    resetMocks: options?.resetMocks === true,
    seed: seed ?? null,
    iterations: iterations ?? null,
    data,
  };
}

function sendTimeoutMs(definition) {
  const seconds = Number(definition?.options?.timeoutSeconds);
  const limit = Number.isInteger(seconds) && seconds >= 1 ? Math.min(seconds, SEND_MAX_SECONDS) : SEND_DEFAULT_SECONDS;
  return limit * 1000 + SEND_GRACE_MS;
}

function optionalId(value) {
  return value == null ? null : id(value);
}

function phone(value) {
  if (!/^[0-9a-f]{32}$/.test(value)) throw new Error('Invalid phone.');
  return value;
}

function count(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('Invalid number.');
  return value;
}

function counts(values) {
  if (!Array.isArray(values) || values.length === 0 || values.length > 1000) throw new Error('Invalid list.');
  return values.map(count);
}

function ruleList(rules) {
  if (!Array.isArray(rules) || rules.length > 50 || !rules.every((rule) => rule && typeof rule === 'object' && !Array.isArray(rule))) {
    throw new Error('Invalid rules.');
  }
  return rules;
}

function text(value) {
  return typeof value === 'string' ? value : '';
}

module.exports = { registerIpc, isTrustedSender, createHandlers };
