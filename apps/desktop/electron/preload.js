const { contextBridge, ipcRenderer } = require('electron');

const operation = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);

// The renderer's whole view of the system. Each entry is one fixed operation: there is no way to
// name a channel, URL or file from the page, and the backend address and token never reach it.
contextBridge.exposeInMainWorld('reqo', {
  backend: {
    getStatus: operation('backend:status'),
    restart: operation('backend:restart'),
    onStatusChange: (callback) => {
      const listener = (_event, status) => callback(status);
      ipcRenderer.on('backend:status-changed', listener);
      return () => ipcRenderer.removeListener('backend:status-changed', listener);
    },
  },
  appearance: {
    setTheme: operation('appearance:set-theme'),
  },
  // Whether AI assistants such as Claude may use Reqo through its MCP server.
  agent: {
    state: operation('agent:state'),
    setEnabled: operation('agent:set-enabled'),
  },
  // Whether a newer Reqo is out, from GitHub's releases. open() shows the release page in the browser.
  updates: {
    state: operation('updates:state'),
    setEnabled: operation('updates:set-enabled'),
    open: operation('updates:open'),
    onFound: (callback) => {
      const listener = (_event, latest) => callback(latest);
      ipcRenderer.on('updates:found', listener);
      return () => ipcRenderer.removeListener('updates:found', listener);
    },
  },
  // Something else changed the projects, such as an assistant, so what is shown should be read again.
  workspace: {
    onChange: (callback) => {
      const listener = (_event, operation) => callback(operation);
      ipcRenderer.on('workspace:changed', listener);
      return () => ipcRenderer.removeListener('workspace:changed', listener);
    },
  },
  projects: {
    list: operation('projects:list'),
    create: operation('projects:create'),
  },
  collections: {
    list: operation('collections:list'),
    create: operation('collections:create'),
    rename: operation('collections:rename'),
    delete: operation('collections:delete'),
  },
  requests: {
    list: operation('requests:list'),
    get: operation('requests:get'),
    create: operation('requests:create'),
    update: operation('requests:update'),
    delete: operation('requests:delete'),
    send: operation('requests:send'),
    cancel: operation('requests:cancel'),
    progress: operation('requests:progress'),
    cookies: operation('requests:cookies'),
    clearCookies: operation('requests:clearCookies'),
  },
  files: {
    choose: operation('files:choose'),
  },
  history: {
    list: operation('history:list'),
    get: operation('history:get'),
    delete: operation('history:delete'),
    clear: operation('history:clear'),
  },
  environments: {
    list: operation('environments:list'),
    create: operation('environments:create'),
    update: operation('environments:update'),
    delete: operation('environments:delete'),
  },
  workflows: {
    list: operation('workflows:list'),
    get: operation('workflows:get'),
    create: operation('workflows:create'),
    update: operation('workflows:update'),
    delete: operation('workflows:delete'),
  },
  mocks: {
    list: operation('mocks:list'),
    get: operation('mocks:get'),
    create: operation('mocks:create'),
    update: operation('mocks:update'),
    delete: operation('mocks:delete'),
    start: operation('mocks:start'),
    stop: operation('mocks:stop'),
    scenario: operation('mocks:scenario'),
    reset: operation('mocks:reset'),
    activity: operation('mocks:activity'),
    peek: operation('mocks:peek'),
    clearLog: operation('mocks:clear-log'),
  },
  transfer: {
    exportProject: operation('transfer:exportProject'),
    importProject: operation('transfer:importProject'),
    importApi: operation('transfer:importApi'),
  },
  runs: {
    start: operation('runs:start'),
    list: operation('runs:list'),
    get: operation('runs:get'),
    cancel: operation('runs:cancel'),
    delete: operation('runs:delete'),
    clear: operation('runs:clear'),
    report: operation('runs:report'),
  },
  capture: {
    state: operation('capture:state'),
    change: operation('capture:change'),
    resetPairing: operation('capture:reset-pairing'),
    connectUsb: operation('capture:connect-usb'),
    rules: operation('capture:rules'),
    setRules: operation('capture:set-rules'),
    replay: operation('capture:replay'),
    frames: operation('capture:frames'),
    useCode: operation('capture:use-code'),
    connectAddress: operation('capture:connect-address'),
    connectPhone: operation('capture:connect-phone'),
    disconnectPhone: operation('capture:disconnect-phone'),
    call: operation('capture:call'),
    clear: operation('capture:clear'),
    calls: operation('capture:calls'),
    export: operation('capture:export'),
  },
});
