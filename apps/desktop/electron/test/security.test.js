import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadEncryptionKey } from '../encryption-key.js';
import { createChosenFiles } from '../chosen-files.js';
import { isTrustedSender, registerIpc } from '../ipc.js';
import { ORIGIN, createRendererHandler } from '../renderer-protocol.js';

describe('IPC', () => {
  const trusted = { senderFrame: { url: `${ORIGIN}/`, parent: null } };

  function register() {
    const handlers = {};
    const backend = { status: { state: 'ready' }, restart: vi.fn(), request: vi.fn(async () => ({ ok: true })) };
    const nativeTheme = { themeSource: 'system' };
    const saveFile = vi.fn(async () => true);
    registerIpc({
      ipcMain: { handle: (channel, handler) => (handlers[channel] = handler) },
      backend,
      nativeTheme,
      allowedOrigin: ORIGIN,
      saveFile,
    });
    return { handlers, backend, nativeTheme, saveFile };
  }

  it('exposes exactly the operations offered by the preload script', async () => {
    const preload = await readFile(new URL('../preload.js', import.meta.url), 'utf8');
    const offered = [...preload.matchAll(/operation\('([^']+)'\)/g)].map((match) => match[1]);
    expect(Object.keys(register().handlers).sort()).toEqual(offered.sort());
  });

  it('refuses ids that could change the path', () => {
    const { handlers, backend } = register();
    for (const id of ['../projects', 'a/b', '', null, { toString: () => 'x' }]) {
      expect(() => handlers['requests:get'](trusted, id)).toThrow('Invalid id');
    }
    expect(backend.request).not.toHaveBeenCalled();
  });

  it('asks for capture calls only by number', async () => {
    const { handlers, backend } = register();
    await handlers['capture:calls'](trusted, [3, 1]);
    expect(backend.request).toHaveBeenCalledWith('GET', '/api/capture/calls?ids=3,1');
    for (const ids of [['1&x=2'], [], [-1], '1,2', Array(1001).fill(1)]) {
      expect(() => handlers['capture:calls'](trusted, ids)).toThrow('Invalid');
    }
    await handlers['capture:frames'](trusted, 7);
    expect(backend.request).toHaveBeenLastCalledWith('GET', '/api/capture/calls/7/frames');
    expect(() => handlers['capture:frames'](trusted, '7/../x')).toThrow('Invalid');
    await handlers['capture:replay'](trusted, 7);
    expect(backend.request).toHaveBeenLastCalledWith('POST', '/api/capture/calls/7/replay');
    expect(() => handlers['capture:replay'](trusted, '7/../../projects')).toThrow('Invalid');
    await handlers['capture:set-rules'](trusted, [{ id: 'a', outcome: 'PASS' }]);
    expect(backend.request).toHaveBeenLastCalledWith('PUT', '/api/capture/rules', { rules: [{ id: 'a', outcome: 'PASS' }] });
    for (const rules of [null, {}, [1], [[]], Array(51).fill({})]) {
      expect(() => handlers['capture:set-rules'](trusted, rules)).toThrow('Invalid rules.');
    }
  });

  it('sends requests with only where they came from, by id', async () => {
    const { handlers, backend } = register();
    const projectId = '00000000-0000-0000-0000-000000000001';
    await handlers['requests:send'](trusted, null, { method: 'GET' }, { projectId, requestId: null, name: 7, extra: 1 });
    expect(backend.request).toHaveBeenCalledWith(
      'POST',
      '/api/requests/send',
      { environmentId: null, definition: { method: 'GET' }, projectId, requestId: null, name: '', sendId: null },
      { timeoutMs: 40_000 },
    );
    await expect(handlers['requests:send'](trusted, null, {}, { projectId: '../x' })).rejects.toThrow('Invalid id');
    await expect(handlers['requests:send'](trusted, null, {}, { sendId: 'a/b' })).rejects.toThrow('Invalid send id');
  });

  it('waits as long as the request may take, and cancels a send by its id', async () => {
    const { handlers, backend } = register();
    await handlers['requests:send'](trusted, null, { options: { timeoutSeconds: 120 } }, { sendId: 's-1' });
    expect(backend.request.mock.calls.at(-1)[3]).toEqual({ timeoutMs: 130_000 });
    await handlers['requests:send'](trusted, null, { options: { timeoutSeconds: 9999 } }, {});
    expect(backend.request.mock.calls.at(-1)[3]).toEqual({ timeoutMs: 310_000 });
    await handlers['requests:cancel'](trusted, 's-1');
    expect(backend.request).toHaveBeenLastCalledWith('POST', '/api/requests/send/s-1/cancel');
    expect(() => handlers['requests:cancel'](trusted, '../x')).toThrow('Invalid send id');
    await handlers['requests:cookies'](trusted, null);
    expect(backend.request).toHaveBeenLastCalledWith('GET', '/api/cookies');
    await handlers['requests:clearCookies'](trusted, '00000000-0000-0000-0000-000000000001');
    expect(backend.request).toHaveBeenLastCalledWith('DELETE', '/api/cookies?environmentId=00000000-0000-0000-0000-000000000001');
    expect(() => handlers['requests:cookies'](trusted, 'x&y=1')).toThrow('Invalid id');
  });

  it('uploads only files the user picked in the dialog, also after a restart', async () => {
    const folder = await mkdtemp(path.join(tmpdir(), 'reqo-files-'));
    const picked = path.join(folder, 'photo.png');
    const other = path.join(folder, 'secrets.txt');
    await writeFile(picked, 'png');
    const remembered = path.join(folder, 'chosen-files.json');
    const files = createChosenFiles({ file: remembered, showOpenDialog: async () => ({ canceled: false, filePaths: [picked] }) });
    const upload = (path) => ({ body: { type: 'MULTIPART', fields: [{ name: 'photo', value: path, enabled: true, file: true }] } });

    expect(await files.choose()).toEqual({ path: picked, name: 'photo.png', sizeBytes: 3 });
    await files.check(upload(picked));
    await expect(files.check(upload(other))).rejects.toThrow('Choose the file of "photo" again');
    await createChosenFiles({ file: remembered, showOpenDialog: null }).check(upload(picked));

    const { handlers, backend } = register();
    await expect(handlers['requests:send'](trusted, null, upload(picked), {})).rejects.toThrow('only in the app');
    await expect(handlers['requests:create'](trusted, '00000000-0000-0000-0000-000000000001', { definition: upload(picked) })).rejects.toThrow();
    expect(backend.request).not.toHaveBeenCalled();
    await rm(folder, { recursive: true });
  });

  it('starts and follows workflow runs by id', async () => {
    const { handlers, backend } = register();
    const workflowId = '00000000-0000-0000-0000-000000000002';
    await handlers['runs:start'](trusted, workflowId, undefined);
    expect(backend.request).toHaveBeenCalledWith('POST', `/api/workflows/${workflowId}/runs`, {
      environmentId: null,
      keepGoing: false,
      resetMocks: false,
      seed: null,
      iterations: null,
      data: '',
    });
    await handlers['runs:start'](trusted, workflowId, null, { keepGoing: 'yes', resetMocks: true, seed: 42, iterations: 3, data: 'a\n1', extra: 1 });
    expect(backend.request).toHaveBeenLastCalledWith('POST', `/api/workflows/${workflowId}/runs`, {
      environmentId: null,
      keepGoing: false,
      resetMocks: true,
      seed: 42,
      iterations: 3,
      data: 'a\n1',
    });
    expect(() => handlers['runs:start'](trusted, workflowId, null, { seed: 1.5 })).toThrow('Invalid seed');
    expect(() => handlers['runs:start'](trusted, workflowId, null, { iterations: 0 })).toThrow('Invalid iterations');
    expect(() => handlers['runs:start'](trusted, workflowId, null, { data: {} })).toThrow('Invalid data');
    expect(await handlers['runs:report'](trusted, workflowId, 'PDF')).toMatchObject({ ok: false, error: { message: 'Invalid report format.' } });
    for (const channel of ['runs:get', 'runs:cancel', 'runs:delete', 'history:get', 'history:delete']) {
      expect(() => handlers[channel](trusted, 'a/../b')).toThrow('Invalid id');
    }
  });

  it('imports and exports only through the pickers', async () => {
    const { handlers, backend } = register();
    // Without pickers, as for AI assistants, nothing is read or written.
    expect(await handlers['transfer:importProject'](trusted)).toMatchObject({ ok: false, error: { message: 'Projects can be imported only in the app.' } });
    backend.request.mockResolvedValueOnce({ ok: true, data: { port: 47321, pairingLink: null } });
    expect(await handlers['capture:connect-usb'](trusted, true)).toMatchObject({ ok: false, error: { message: 'Phones can be set up only in the app.' } });
    expect(await handlers['transfer:importApi'](trusted, 'a/../b')).toMatchObject({ ok: false, error: { message: expect.stringContaining('Invalid id') } });
    // A backend failure reaches the page as it came, with its fields.
    backend.request.mockResolvedValueOnce({ ok: false, error: { code: 'NOT_FOUND', message: 'Run not found.', fields: null } });
    expect(await handlers['runs:report'](trusted, '00000000-0000-0000-0000-000000000002', 'HTML')).toEqual({ ok: false, error: { code: 'NOT_FOUND', message: 'Run not found.', fields: null } });
  });

  it('saves a run report only where the user picks', async () => {
    const { handlers, backend, saveFile } = register();
    backend.request.mockResolvedValueOnce({ ok: true, data: { name: 'Sign-in-20261225-101010.xml', content: '<testsuites/>' } });
    await expect(handlers['runs:report'](trusted, '00000000-0000-0000-0000-000000000002', 'JUNIT')).resolves.toEqual({ ok: true, data: true });
    expect(backend.request).toHaveBeenCalledWith('GET', '/api/runs/00000000-0000-0000-0000-000000000002/report?format=JUNIT');
    expect(saveFile).toHaveBeenCalledWith(expect.objectContaining({ defaultName: 'Sign-in-20261225-101010.xml', content: '<testsuites/>' }));
  });

  it('forwards only known mock fields, and only plain scenario ids', async () => {
    const { handlers, backend } = register();
    const mockId = '00000000-0000-0000-0000-000000000003';
    await handlers['mocks:update'](trusted, mockId, { name: 'A', port: '4010', definition: { routes: [] }, extra: 1 });
    expect(backend.request).toHaveBeenCalledWith('PUT', `/api/mocks/${mockId}`, { name: 'A', port: 0, definition: { routes: [] } });
    await handlers['mocks:scenario'](trusted, mockId, { id: 'x' });
    expect(backend.request).toHaveBeenCalledWith('PUT', `/api/mocks/${mockId}/scenario`, { scenarioId: null });
    expect(() => handlers['mocks:activity'](trusted, mockId, -1)).toThrow('Invalid number');
    for (const channel of ['mocks:get', 'mocks:start', 'mocks:stop', 'mocks:reset', 'mocks:delete', 'mocks:clear-log']) {
      expect(() => handlers[channel](trusted, 'a/../b')).toThrow('Invalid id');
    }
  });

  it('accepts only known themes', () => {
    const { handlers, nativeTheme } = register();
    handlers['appearance:set-theme'](trusted, 'light');
    expect(nativeTheme.themeSource).toBe('light');
    expect(() => handlers['appearance:set-theme'](trusted, 'pink')).toThrow('Invalid theme');
  });

  it('forwards only known project fields, as text', async () => {
    const { handlers, backend } = register();
    await handlers['projects:create'](trusted, { name: 'A', description: { nested: 1 }, id: 'x' });
    expect(backend.request).toHaveBeenCalledWith('POST', '/api/projects', { name: 'A', description: '' });
  });

  it('blocks other pages and embedded frames', () => {
    const { handlers, backend } = register();
    expect(() => handlers['projects:list']({ senderFrame: { url: 'https://example.com/', parent: null } })).toThrow(
      'untrusted',
    );
    expect(backend.request).not.toHaveBeenCalled();
    expect(isTrustedSender({ url: `${ORIGIN}/`, parent: {} }, ORIGIN)).toBe(false);
    expect(isTrustedSender(null, ORIGIN)).toBe(false);
  });
});

describe('renderer protocol', () => {
  let base;
  let handler;

  beforeAll(async () => {
    base = await mkdtemp(path.join(tmpdir(), 'reqo-protocol-'));
    await mkdir(path.join(base, 'dist'));
    await writeFile(path.join(base, 'dist', 'index.html'), '<p>hi</p>');
    await writeFile(path.join(base, 'secret.txt'), 'secret');
    handler = createRendererHandler(path.join(base, 'dist'));
  });
  afterAll(() => rm(base, { recursive: true }));

  it('serves the page with a content security policy', async () => {
    const response = await handler({ url: `${ORIGIN}/` });
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Security-Policy')).toContain("default-src 'none'");
  });

  it('serves the preview in a sandbox, where scripts may run but reach nothing', async () => {
    await writeFile(path.join(base, 'dist', 'preview.html'), '<p>preview</p>');
    const policy = (await handler({ url: `${ORIGIN}/preview.html` })).headers.get('Content-Security-Policy');
    expect(policy).toContain('sandbox allow-scripts');
    expect(policy).toContain("default-src 'none'");
    expect(policy).not.toContain('connect-src');
    expect((await handler({ url: `${ORIGIN}/` })).headers.get('Content-Security-Policy')).not.toContain('sandbox');
  });

  it.each(['/..%2Fsecret.txt', '/..%5Csecret.txt', '/missing.js'])('does not serve %s', async (file) => {
    expect((await handler({ url: ORIGIN + file })).status).toBe(404);
  });
});

describe('encryption key', () => {
  let dir;
  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'reqo-key-'));
  });
  afterAll(() => rm(dir, { recursive: true }));

  // Reversible stand-in for the operating system's encryption.
  const safeStorage = {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (text) => Buffer.from(text).reverse(),
    decryptStringAsync: async (data) => ({ result: Buffer.from(data).reverse().toString(), shouldReEncrypt: false }),
  };

  it('creates a key once, stores it encrypted and reuses it', async () => {
    const file = path.join(dir, 'nested', 'credentials.key');
    const key = await loadEncryptionKey(file, safeStorage);
    expect(Buffer.from(key, 'base64')).toHaveLength(32);
    expect((await readFile(file)).toString()).not.toContain(key);
    expect(await loadEncryptionKey(file, safeStorage)).toBe(key);
  });

  it('keeps an unreadable key file and explains the problem', async () => {
    const file = path.join(dir, 'foreign.key');
    await writeFile(file, 'other user');
    const failing = { ...safeStorage, decryptStringAsync: async () => Promise.reject(new Error('bad')) };
    await expect(loadEncryptionKey(file, failing)).rejects.toThrow('cannot be read');
    expect((await readFile(file)).toString()).toBe('other user');
  });

  it('refuses to work without operating system encryption', async () => {
    const unavailable = { ...safeStorage, isAsyncEncryptionAvailable: async () => false };
    await expect(loadEncryptionKey(path.join(dir, 'x'), unavailable)).rejects.toThrow('not available');
  });
});
