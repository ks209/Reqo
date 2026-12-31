import { vi } from 'vitest';

const ok = (data = null) => ({ ok: true, data });
export const fail = (message, fields) => ({ ok: false, error: { code: 'VALIDATION_FAILED', message, fields } });

const DEFAULT_DEFINITION = {
  method: 'GET',
  url: '',
  params: [],
  headers: [],
  auth: { type: 'NONE', token: '', username: '', password: '', keyName: '', keyValue: '', keyIn: 'HEADER' },
  body: { type: 'NONE', text: '', fields: [] },
  checks: [],
  options: { followRedirects: false, timeoutSeconds: null, keepCookies: false },
};

export const SHOP = { id: 'shop', name: 'Shop', description: '', createdAt: '2026-01-02T03:04:05Z' };

/** Installs a preload bridge that keeps its data in memory. Collections are not told apart by project. */
export function installWorkspaceBridge({
  projects = [],
  collections = [],
  requests = [],
  environments = [],
  workflows = [],
  mocks = [],
  captured = [],
  frames = {}, // the messages of captured WebSockets, by call id
  history = [],
  runs = [],
} = {}) {
  const state = {
    projects,
    collections,
    environments,
    workflows,
    mocks, // in full, as the backend gives one; `mockLog` is what reached them, `peeks` maps "id path" to an answer
    mockLog: [],
    peeks: {},
    captured,
    frames,
    history, // sent requests in full, newest first
    runs, // runs in full, newest first; `finishRun` decides how a started one ends
    finishRun: null,
    capture: {},
    requests: requests.map((request) => ({
      ...request,
      definition: { ...DEFAULT_DEFINITION, ...request.definition },
    })),
  };
  let nextId = 1;
  const newId = () => `new-${nextId++}`;
  const replace = (list, id, changes) => {
    state[list] = state[list].map((item) => (item.id === id ? { ...item, ...changes } : item));
    return ok(state[list].find((item) => item.id === id));
  };
  const without = (list, id) => {
    state[list] = state[list].filter((item) => item.id !== id);
    return ok();
  };

  const bridge = {
    state,
    backend: {
      getStatus: vi.fn(async () => ({ state: 'ready', version: '0.1.0', error: null })),
      onStatusChange: vi.fn(() => () => {}),
    },
    appearance: { setTheme: vi.fn(async () => {}) },
    projects: {
      list: vi.fn(async () => ok(state.projects)),
      create: vi.fn(async (input) => {
        state.projects = [{ ...SHOP, ...input, id: newId() }, ...state.projects];
        return ok(state.projects[0]);
      }),
    },
    collections: {
      list: vi.fn(async () => ok(state.collections)),
      create: vi.fn(async (_projectId, name) => {
        state.collections = [...state.collections, { id: newId(), name }];
        return ok(state.collections.at(-1));
      }),
      rename: vi.fn(async (id, name) => replace('collections', id, { name })),
      delete: vi.fn(async (id) => {
        state.requests = state.requests.filter(({ collectionId }) => collectionId !== id);
        return without('collections', id);
      }),
    },
    requests: {
      list: vi.fn(async () =>
        ok(state.requests.map(({ id, collectionId, name, definition }) => ({ id, collectionId, name, method: definition.method }))),
      ),
      get: vi.fn(async (id) => ok(state.requests.find((request) => request.id === id))),
      create: vi.fn(async (collectionId, { name, definition }) => {
        state.requests = [
          ...state.requests,
          { id: newId(), collectionId, name, definition: { ...DEFAULT_DEFINITION, ...definition } },
        ];
        return ok(state.requests.at(-1));
      }),
      update: vi.fn(async (id, input) => replace('requests', id, input)),
      delete: vi.fn(async (id) => without('requests', id)),
      send: vi.fn(),
      cancel: vi.fn(async () => ok(null)),
      progress: vi.fn(async () => ok(null)),
      cookies: vi.fn(async () => ok(state.cookies ?? [])),
      clearCookies: vi.fn(async () => {
        state.cookies = [];
        return ok(null);
      }),
    },
    environments: {
      list: vi.fn(async () => ok(state.environments)),
      create: vi.fn(async (_projectId, input) => {
        state.environments = [...state.environments, { id: newId(), ...input }];
        return ok(state.environments.at(-1));
      }),
      update: vi.fn(async (id, input) => replace('environments', id, input)),
      delete: vi.fn(async (id) => without('environments', id)),
    },
    workflows: {
      list: vi.fn(async () => ok(state.workflows.map(({ id, name }) => ({ id, name })))),
      get: vi.fn(async (id) => ok(state.workflows.find((workflow) => workflow.id === id))),
      create: vi.fn(async (_projectId, name) => {
        state.workflows = [...state.workflows, { id: newId(), name, nodes: [], edges: [], problems: [] }];
        return ok(state.workflows.at(-1));
      }),
      update: vi.fn(async (id, input) => replace('workflows', id, input)),
      delete: vi.fn(async (id) => without('workflows', id)),
    },
    mocks: {
      list: vi.fn(async () => ok(state.mocks.map(({ id, name, port, running }) => ({ id, name, port, running })))),
      get: vi.fn(async (id) => ok(state.mocks.find((mock) => mock.id === id))),
      create: vi.fn(async (projectId, input) => {
        state.mocks = [...state.mocks, { id: newId(), projectId, running: false, scenarioId: null, ...input }];
        return ok(state.mocks.at(-1));
      }),
      update: vi.fn(async (id, input) => replace('mocks', id, input)),
      delete: vi.fn(async (id) => without('mocks', id)),
      start: vi.fn(async (id) => replace('mocks', id, { running: true })),
      stop: vi.fn(async (id) => replace('mocks', id, { running: false })),
      scenario: vi.fn(async (id, scenarioId) => replace('mocks', id, { scenarioId })),
      reset: vi.fn(async () => ok()),
      activity: vi.fn(async (id, after) => {
        const mock = state.mocks.find((item) => item.id === id);
        return ok({ running: mock.running, log: state.mockLog.filter((entry) => entry.id > after), items: {} });
      }),
      peek: vi.fn(async (id, path) => ok(state.peeks[`${id} ${path}`] ?? { status: 404, body: '', matched: null })),
      clearLog: vi.fn(async () => {
        state.mockLog = [];
        return ok();
      }),
    },
    files: {
      choose: vi.fn(async () => ok(state.chosenFile ?? null)),
    },
    history: {
      list: vi.fn(async () => ok(state.history.map(({ definition, result, ...summary }) => summary))),
      get: vi.fn(async (id) => ok(state.history.find((entry) => entry.id === id))),
      delete: vi.fn(async (id) => without('history', id)),
      clear: vi.fn(async () => {
        state.history = [];
        return ok(null);
      }),
    },
    transfer: {
      // Adds one request in a new collection, like a small OpenAPI file.
      importApi: vi.fn(async () => {
        const collection = { id: newId(), name: 'Pet Store' };
        state.collections = [...state.collections, collection];
        const request = { id: newId(), collectionId: collection.id, name: 'List pets', definition: { ...DEFAULT_DEFINITION, url: '{{baseUrl}}/pets' } };
        state.requests = [...state.requests, request];
        return ok({ kind: 'OpenAPI 3.0.3', requests: 1, collectionIds: [collection.id], firstRequestId: request.id, environmentIds: ['env'], warnings: ['Some were left out.'], fileName: 'pets.yaml' });
      }),
      importProject: vi.fn(async () => {
        const project = { ...SHOP, id: newId(), name: 'Shop 2' };
        state.projects = [project, ...state.projects];
        return ok(project);
      }),
      exportProject: vi.fn(async () => ok('C:\\work\\shop')),
    },
    runs: {
      start: vi.fn(async (workflowId, environmentId) => {
        const workflow = state.workflows.find(({ id }) => id === workflowId);
        const run = {
          id: newId(),
          workflowId,
          projectId: 'shop',
          workflowName: workflow?.name ?? 'Workflow',
          environmentId: environmentId ?? null,
          status: 'RUNNING',
          message: null,
          steps: [],
          variables: {},
          startedAt: '2026-12-18T10:00:00Z',
          finishedAt: null,
        };
        state.runs = [run, ...state.runs];
        return ok(run);
      }),
      list: vi.fn(async () =>
        ok(
          state.runs.map(({ steps, variables, projectId, ...run }) => ({
            ...run,
            stepsTotal: steps.length,
            stepsPassed: steps.filter(({ status }) => status === 'PASSED').length,
            stepsFailed: steps.filter(({ status }) => status === 'FAILED').length,
          })),
        ),
      ),
      get: vi.fn(async (id) => {
        const run = state.runs.find((candidate) => candidate.id === id);
        if (run?.status === 'RUNNING' && state.finishRun) return replace('runs', id, state.finishRun(run));
        return ok(run);
      }),
      cancel: vi.fn(async (id) => replace('runs', id, { status: 'CANCELLED', message: 'Stopped.' })),
      report: vi.fn(async () => ok(true)),
      delete: vi.fn(async (id) => without('runs', id)),
      clear: vi.fn(async () => {
        state.runs = state.runs.filter(({ status }) => status === 'RUNNING');
        return ok(null);
      }),
    },
    capture: {
      // `state.captured` holds calls in full, as the backend gives them.
      state: vi.fn(async (after) => {
        const { running = false, wifi = false, phones = [], code = 'reqo:1:47321:secret' } = state.capture;
        const ids = state.captured.map(({ id }) => id);
        const latest = state.latestCall ?? Math.max(0, ...ids);
        return ok({
          running,
          wifi,
          port: 47321,
          pairingCode: running ? code : null,
          pairingLink: running ? `reqo://pair?c=${encodeURIComponent(code)}&n=DESK` : null,
          phones: running ? phones : [],
          first: Math.min(latest + 1, ...ids),
          latest,
          calls: state.captured
            .filter(({ id }) => id > after)
            .map(({ response, error, ...call }) => ({ ...call, status: response?.status ?? null, failed: error !== null })),
        });
      }),
      change: vi.fn(async (wanted) => {
        state.capture = { ...state.capture, ...wanted };
        return ok(null);
      }),
      resetPairing: vi.fn(async () => ok(null)),
      rules: vi.fn(async () => ok({ rules: state.captureRules ?? [] })),
      setRules: vi.fn(async (rules) => {
        state.captureRules = rules.map((rule) => ({ enabled: true, ...rule }));
        return ok({ rules: state.captureRules });
      }),
      replay: vi.fn(async () => ok(null)),
      frames: vi.fn(async (id) => ok(state.frames?.[id] ?? [])),
      connectUsb: vi.fn(async () => ok([{ serial: 'emulator-5554', name: 'Emulator', connected: true, problem: null }, { serial: 'ZY22', name: 'ZY22', connected: false, problem: 'Allow USB debugging on the phone, then try again.' }])),
      useCode: vi.fn(async (code) => {
        state.capture = { ...state.capture, code };
        return ok(null);
      }),
      connectAddress: vi.fn(async () => ok(null)),
      connectPhone: vi.fn(async () => ok(null)),
      disconnectPhone: vi.fn(async () => ok(null)),
      call: vi.fn(async (id) => ok(state.captured.find((call) => call.id === id))),
      calls: vi.fn(async (ids) => ok(state.captured.filter((call) => ids.includes(call.id)))),
      export: vi.fn(async () => ok(true)),
      clear: vi.fn(async () => {
        state.latestCall = Math.max(0, ...state.captured.map(({ id }) => id));
        state.captured = [];
        return ok(null);
      }),
    },
    agent: {
      state: vi.fn(async () => ({ ...state.agent })),
      setEnabled: vi.fn(async (enabled) => {
        state.agent.enabled = enabled;
        return { ...state.agent };
      }),
    },
    updates: {
      state: vi.fn(async () => ({ ...state.updates })),
      setEnabled: vi.fn(async (enabled) => {
        state.updates.enabled = enabled;
        return { ...state.updates };
      }),
      open: vi.fn(async () => undefined),
      onFound: () => () => {},
    },
    workspace: {
      onChange: (callback) => {
        state.workspaceListeners.add(callback);
        return () => state.workspaceListeners.delete(callback);
      },
    },
  };
  state.agent = { enabled: false, serverPath: 'C:\\Reqo\\mcp\\server.mjs', connectionFile: 'agent.json' };
  state.updates = { enabled: true, packaged: true, current: '0.1.0', latest: null };
  state.workspaceListeners = new Set();
  /** As an assistant would: the page hears that something changed. */
  state.changedByAssistant = (operation) => state.workspaceListeners.forEach((listener) => listener(operation));
  window.reqo = bridge;
  return bridge;
}
