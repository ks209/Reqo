/** A failed backend call. `fields` maps field names to messages when validation failed. */
export class ApiError extends Error {
  constructor({ code, message, fields }) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.fields = fields ?? {};
  }
}

/** Wraps a group of bridge operations so that each returns its data or throws an ApiError. */
function wrap(group, names) {
  return Object.fromEntries(
    names.map((name) => [
      name,
      async (...args) => {
        const result = await window.reqo[group][name](...args);
        if (!result.ok) throw new ApiError(result.error);
        return result.data;
      },
    ]),
  );
}

// window.reqo is the restricted bridge defined in electron/preload.js.
export const api = {
  projects: wrap('projects', ['list', 'create']),
  collections: wrap('collections', ['list', 'create', 'rename', 'delete']),
  requests: wrap('requests', ['list', 'get', 'create', 'update', 'delete', 'send', 'cancel', 'progress', 'cookies', 'clearCookies']),
  files: wrap('files', ['choose']),
  environments: wrap('environments', ['list', 'create', 'update', 'delete']),
  workflows: wrap('workflows', ['list', 'get', 'create', 'update', 'delete']),
  mocks: wrap('mocks', ['list', 'get', 'create', 'update', 'delete', 'start', 'stop', 'scenario', 'reset', 'activity', 'peek', 'clearLog']),
  transfer: wrap('transfer', ['exportProject', 'importProject', 'importApi']),
  runs: wrap('runs', ['start', 'list', 'get', 'cancel', 'delete', 'clear', 'report']),
  history: wrap('history', ['list', 'get', 'delete', 'clear']),
  agent: {
    state: () => window.reqo.agent.state(),
    setEnabled: (enabled) => window.reqo.agent.setEnabled(enabled),
  },
  updates: {
    state: () => window.reqo.updates.state(),
    setEnabled: (enabled) => window.reqo.updates.setEnabled(enabled),
    open: () => window.reqo.updates.open(),
    onFound: (callback) => window.reqo.updates?.onFound(callback) ?? (() => {}),
  },
  capture: wrap('capture', ['state', 'change', 'resetPairing', 'connectUsb', 'rules', 'setRules', 'replay', 'frames', 'useCode', 'connectAddress', 'connectPhone', 'disconnectPhone', 'call', 'clear', 'calls', 'export']),
};
