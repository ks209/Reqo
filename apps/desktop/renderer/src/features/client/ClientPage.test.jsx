import { createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/App';
import { fail, installWorkspaceBridge, SHOP } from '@/test/fakeBridge';

const ORDERS = { id: 'orders', name: 'Orders' };
const LIST = { id: 'list', collectionId: 'orders', name: 'List orders', definition: { url: 'http://x.test/orders' } };
const CREATE = { id: 'create', collectionId: 'orders', name: 'Create order', definition: { method: 'POST' } };
const SAVED = { projects: [SHOP], collections: [ORDERS], requests: [LIST, CREATE] };

const RESPONSE = {
  status: 200,
  reason: 'OK',
  headers: [{ name: 'content-type', value: 'application/json' }],
  contentType: 'application/json',
  body: '{"id":12345678901234567890}',
  truncated: false,
  sizeBytes: 27,
  durationMs: 12,
};

describe('API client', () => {
  let user;
  beforeEach(() => {
    user = userEvent.setup();
  });

  async function start(data) {
    const bridge = installWorkspaceBridge(data);
    render(<App />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled());
    if (data) await screen.findByRole('heading', { name: 'Collections' });
    return bridge;
  }
  const url = () => screen.getByRole('textbox', { name: 'URL' });
  const request = () => within(screen.getByRole('region', { name: 'Request' }));
  const dialog = () => within(screen.getByRole('dialog'));
  const tabs = () => within(screen.getByRole('list', { name: 'Open requests' })).getAllByRole('listitem');
  const openRequest = async (label) => {
    await user.click(await within(screen.getByRole('navigation', { name: 'Collections' })).findByRole('button', { name: label.replace(' ', '') })); // jsdom puts no space between the method and the name
    await waitFor(() => expect(screen.getByLabelText('Request name')).toHaveValue(label.replace(/^\w+ /, '')));
  };
  const paste = (element, text) => {
    const event = createEvent.paste(element, { clipboardData: { getData: () => text } });
    fireEvent(element, event);
  };
  /** Asks the window to close, and says whether it would. */
  const closeWindow = () => {
    const event = new Event('beforeunload', { cancelable: true });
    fireEvent(window, event);
    return !event.defaultPrevented;
  };

  it('starts with an empty request that can be sent without a project', async () => {
    const bridge = await start();
    bridge.requests.send.mockResolvedValue({ ok: true, data: { url: 'http://x.test', response: RESPONSE, error: null } });
    await user.type(url(), 'x.test{Enter}');

    expect(await screen.findByTestId('response-status')).toHaveTextContent('200 OK');
    expect(bridge.requests.send).toHaveBeenCalledWith(null, expect.objectContaining({ url: 'x.test' }), {
      projectId: null,
      requestId: null,
      name: '',
      sendId: expect.any(String),
    });
    expect(screen.getByLabelText('Response body')).toHaveValue('{\n  "id": 12345678901234567890\n}');
    await user.click(screen.getByRole('button', { name: 'Raw' }));
    expect(screen.getByLabelText('Response body')).toHaveValue(RESPONSE.body);
  });

  it('explains a request that got no response', async () => {
    const bridge = await start();
    bridge.requests.send.mockResolvedValue({
      ok: true,
      data: { url: null, response: null, error: { code: 'UNKNOWN_VARIABLES', message: 'These variables are not defined: token.' } },
    });
    await user.type(url(), 'x.test{Enter}');
    expect(await screen.findByText('These variables are not defined: token.')).toBeInTheDocument();
  });

  it('runs the checks of a request and shows them beside the response', async () => {
    const bridge = await start();
    bridge.requests.send.mockResolvedValue({
      ok: true,
      data: {
        url: 'http://x.test',
        response: RESPONSE,
        error: null,
        checks: [
          { description: 'Status equals 200', passed: true, actual: '200' },
          { description: '$.name exists', passed: false, actual: null },
        ],
      },
    });
    await user.click(request().getByRole('tab', { name: 'Checks' }));
    await user.click(screen.getByRole('button', { name: 'Add check' }));
    await user.click(screen.getByRole('button', { name: 'Add check' }));
    expect(within(screen.getByRole('group', { name: 'Check 1' })).getByLabelText('Expected')).toHaveValue('200');
    await user.clear(within(screen.getByRole('group', { name: 'Check 2' })).getByLabelText('Path'));
    await user.type(within(screen.getByRole('group', { name: 'Check 2' })).getByLabelText('Path'), '$.name');
    await user.type(url(), 'x.test{Enter}');

    expect(bridge.requests.send.mock.calls[0][1].checks).toEqual([
      { source: 'STATUS', path: '', operator: 'EQUALS', expected: '200' },
      { source: 'BODY', path: '$.name', operator: 'EXISTS', expected: '' },
    ]);
    await user.click(await screen.findByTestId('check-summary'));
    expect(screen.getByTestId('check-summary')).toHaveTextContent('1 of 2 failed');
    expect(within(screen.getByRole('list', { name: 'Checks' })).getByText('nothing found')).toBeInTheDocument();
  });

  it('imports an OpenAPI or Postman file into the project and opens its first request', async () => {
    const bridge = await start(SAVED);
    await user.click(screen.getByRole('button', { name: 'Import OpenAPI or Postman' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Imported 1 request and an environment from pets.yaml (OpenAPI 3.0.3). Some were left out.');
    expect(bridge.transfer.importApi).toHaveBeenCalledWith('shop');
    expect(await within(screen.getByRole('navigation', { name: 'Collections' })).findByRole('region', { name: 'Pet Store' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText('Request name')).toHaveValue('List pets'));
  });

  it('offers a type list and a schema box for the checks that need them', async () => {
    const bridge = await start();
    await user.click(request().getByRole('tab', { name: 'Checks' }));
    await user.click(screen.getByRole('button', { name: 'Add check' }));
    const check = within(screen.getByRole('group', { name: 'Check 1' }));
    await user.selectOptions(check.getByLabelText('Comparison'), 'IS_TYPE');
    await user.selectOptions(check.getByLabelText('Expected'), 'array');
    await user.selectOptions(check.getByLabelText('Comparison'), 'NOT_EXISTS');
    expect(check.queryByLabelText('Expected')).not.toBeInTheDocument();
    await user.selectOptions(check.getByLabelText('Comparison'), 'MATCHES_SCHEMA');
    fireEvent.change(check.getByLabelText('Expected'), { target: { value: '{"type": "object"}' } });
    expect(check.getByLabelText('Expected').tagName).toBe('TEXTAREA');
    await user.type(url(), 'x.test{Enter}');
    expect(bridge.requests.send.mock.calls[0][1].checks[0]).toMatchObject({ operator: 'MATCHES_SCHEMA', expected: '{"type": "object"}' });
  });

  it('sets redirects and the time limit, and cancels a slow send with Esc', async () => {
    const bridge = await start();
    let answer;
    bridge.requests.send.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await user.click(request().getByRole('tab', { name: 'Options' }));
    await user.click(screen.getByLabelText(/Follow redirects/));
    await user.type(screen.getByLabelText(/Time limit/), '90');
    await user.type(url(), 'x.test{Enter}');

    const [, definition, from] = bridge.requests.send.mock.calls[0];
    expect(definition.options).toEqual({ followRedirects: true, timeoutSeconds: 90, keepCookies: false });
    await user.keyboard('{Escape}');
    expect(bridge.requests.cancel).toHaveBeenCalledWith(from.sendId);
    answer({ ok: true, data: { url: 'http://x.test', response: null, error: { code: 'CANCELLED', message: 'The request was cancelled.' } } });
    expect(await screen.findByText('The request was cancelled.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
  });

  it('sends a GraphQL query, a picked file and OAuth 2.0 settings', async () => {
    const bridge = await start();
    await user.click(request().getByRole('tab', { name: 'Body' }));
    await user.selectOptions(screen.getByLabelText('Body type'), 'GRAPHQL');
    fireEvent.change(screen.getByLabelText('GraphQL query'), { target: { value: 'query { me }' } });
    fireEvent.change(screen.getByLabelText('GraphQL variables'), { target: { value: '[1]' } });
    expect(screen.getByText(/JSON/, { selector: '.text-warning' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('GraphQL variables'), { target: { value: '{"id": 1}' } });
    await user.type(url(), 'x.test{Enter}');
    expect(bridge.requests.send.mock.calls[0][1].body).toMatchObject({ type: 'GRAPHQL', text: 'query { me }', variables: '{"id": 1}' });

    await user.selectOptions(screen.getByLabelText('Body type'), 'MULTIPART');
    bridge.files.choose.mockResolvedValue({ ok: true, data: { path: 'C:\\pics\\cat.png', name: 'cat.png', sizeBytes: 3 } });
    await user.click(screen.getByRole('button', { name: 'Choose a file for row 1' }));
    expect(await screen.findByLabelText('File 1')).toHaveTextContent('cat.png');
    expect(screen.getByLabelText('Name 1')).toHaveValue('cat');

    await user.click(request().getByRole('tab', { name: /Auth/ }));
    await user.selectOptions(screen.getByLabelText('Auth type'), 'OAUTH2');
    await user.type(screen.getByLabelText('Token URL'), 'https://id.test/token');
    await user.type(screen.getByLabelText('Client id'), 'app');
    await user.selectOptions(screen.getByLabelText('Grant'), 'PASSWORD');
    expect(screen.getByLabelText('Username')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Send' }));
    const [, definition] = bridge.requests.send.mock.calls[1];
    expect(definition.body.fields).toEqual([{ name: 'cat', value: 'C:\\pics\\cat.png', enabled: true, file: true }]);
    expect(definition.auth).toMatchObject({
      type: 'OAUTH2',
      oauth2: { grant: 'PASSWORD', tokenUrl: 'https://id.test/token', clientId: 'app', clientIn: 'HEADER' },
    });
  });

  it('shows an event stream as it arrives, and keeps it when stopped', async () => {
    const bridge = await start();
    let answer;
    bridge.requests.send.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    bridge.requests.progress.mockResolvedValue({ ok: true, data: { status: 200, contentType: 'text/event-stream', body: 'data: one\n\n', sizeBytes: 11 } });
    await user.type(url(), 'x.test/events{Enter}');
    expect(await screen.findByLabelText('Arriving response', {}, { timeout: 3000 })).toHaveTextContent('data: one');
    await user.click(screen.getByRole('button', { name: 'Stop' }));
    expect(bridge.requests.cancel).toHaveBeenCalled();
    answer({ ok: true, data: { url: 'http://x.test/events', response: { ...RESPONSE, body: 'data: one\n\n' }, error: null, checks: [], note: 'Stopped by you. This is what had arrived.' } });
    expect(await screen.findByText('Stopped by you. This is what had arrived.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Arriving response')).not.toBeInTheDocument();
  });

  it('keeps cookies on request, and shows and clears them', async () => {
    const bridge = await start();
    bridge.requests.cookies.mockResolvedValue({ ok: true, data: [{ domain: 'x.test', path: '/', name: 'session', value: 's3cret', expiresInSeconds: -1, secure: false, httpOnly: true }] });
    await user.click(request().getByRole('tab', { name: 'Options' }));
    await user.click(screen.getByLabelText(/Keep cookies/));
    const jar = within(await screen.findByRole('region', { name: 'Kept cookies' }));
    expect(await jar.findByText('1 kept')).toBeInTheDocument();
    expect(jar.queryByText('s3cret')).not.toBeInTheDocument();
    await user.click(jar.getByRole('button', { name: 'Show values' }));
    expect(jar.getByText('s3cret')).toBeInTheDocument();
    await user.click(jar.getByRole('button', { name: 'Clear cookies' }));
    expect(bridge.requests.clearCookies).toHaveBeenCalledWith(null);
    expect(await jar.findByText('0 kept')).toBeInTheDocument();
  });

  it('compares a response with the one before', async () => {
    const bridge = await start();
    const answer = (body) => ({ ok: true, data: { url: 'http://x.test', response: { ...RESPONSE, body }, error: null } });
    bridge.requests.send.mockResolvedValueOnce(answer('{"total":1}')).mockResolvedValueOnce(answer('{"total":2}'));
    await user.type(url(), 'x.test{Enter}');
    await screen.findByTestId('response-status');
    expect(screen.queryByRole('tab', { name: 'Compare' })).not.toBeInTheDocument();
    await user.keyboard('{Control>}{Enter}{/Control}');
    await user.click(await screen.findByRole('tab', { name: 'Compare' }));
    expect(screen.getByTestId('diff-summary')).toHaveTextContent('1 lines removed, 1 added');
    expect(screen.getByTestId('diff-left')).toHaveTextContent('"total": 1');
  });

  describe('cURL', () => {
    it('fills in an empty request from a pasted command, and opens another tab otherwise', async () => {
      await start();
      paste(url(), "curl -k http://x.test/a -H 'X-A: 1' -d '{\"b\":2}'");
      expect(url()).toHaveValue('http://x.test/a');
      expect(screen.getByLabelText('Method')).toHaveValue('POST');
      expect(screen.getByLabelText('Request body')).toHaveValue('{"b":2}');
      expect(screen.getByText(/without -k \(certificates are always checked/)).toBeInTheDocument();

      paste(document.body, 'curl http://x.test/b');
      expect(tabs()).toHaveLength(2);
      expect(url()).toHaveValue('http://x.test/b');
      await user.click(screen.getByTitle('a'));
      expect(url()).toHaveValue('http://x.test/a');
    });

    it('imports from the dialog, and explains a broken command', async () => {
      await start();
      await user.click(screen.getByRole('button', { name: 'Import cURL' }));
      await user.click(dialog().getByLabelText('Command'));
      await user.paste("curl 'http://x.test");
      await user.click(dialog().getByRole('button', { name: 'Import' }));
      expect(await dialog().findByText(/quote is not closed/)).toBeInTheDocument();

      await user.click(dialog().getByLabelText('Command'));
      await user.paste("'");
      await user.click(dialog().getByRole('button', { name: 'Import' }));
      await waitFor(() => expect(url()).toHaveValue('http://x.test'));
    });

    it('generates the command, with variables on request, and copies it', async () => {
      await start({ ...SAVED, environments: [{ id: 'local', name: 'Local', variables: [{ name: 'host', value: 'x.test', secret: false }] }] });
      await user.selectOptions(screen.getByLabelText('Environment'), 'Local');
      await user.click(url());
      await user.paste('http://{{host}}/a');
      await user.click(screen.getByRole('tab', { name: 'Code' }));
      expect(screen.getByLabelText('Code to copy')).toHaveTextContent("curl 'http://{{host}}/a'");

      await user.click(screen.getByLabelText('Fill in variables'));
      await user.selectOptions(screen.getByLabelText('Language'), 'cURL (PowerShell 7)');
      await user.click(screen.getByRole('button', { name: 'Copy' }));
      expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
      expect(await navigator.clipboard.readText()).toBe('curl.exe http://x.test/a');
    });
  });

  describe('closing', () => {
    it('closes an untouched tab without asking', async () => {
      await start();
      await user.keyboard('{Control>}t{/Control}');
      expect(tabs()).toHaveLength(2);
      await user.keyboard('{Control>}{Tab}{/Control}');
      expect(within(tabs()[0]).getByRole('button', { current: true })).toBeInTheDocument();
      await user.keyboard('{Control>}w{/Control}');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(tabs()).toHaveLength(1);
      expect(closeWindow()).toBe(true);
    });

    it('asks where to save a quick test, creating the project and collection', async () => {
      const bridge = await start();
      await user.type(url(), 'x.test/orders');
      await user.click(screen.getByRole('button', { name: 'Close orders' }));
      await user.clear(dialog().getByLabelText('New project name'));
      await user.type(dialog().getByLabelText('New project name'), 'Payments');

      // After a failure half way, trying again must not create the project twice.
      bridge.collections.create.mockResolvedValueOnce(fail('Not valid.', { name: 'Bad collection name.' }));
      await user.click(dialog().getByRole('button', { name: 'Save' }));
      expect(await dialog().findByText('Bad collection name.')).toBeInTheDocument();
      await user.click(dialog().getByRole('button', { name: 'Save' }));

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(bridge.projects.create).toHaveBeenCalledOnce();
      expect(bridge.state.collections).toMatchObject([{ name: 'Requests' }]);
      expect(bridge.state.requests).toMatchObject([{ name: 'orders', definition: { url: 'x.test/orders' } }]);
      expect(url()).toHaveValue('');
      expect(await screen.findByRole('button', { name: 'GETorders' })).toBeInTheDocument();
    });

    it('offers the existing collections', async () => {
      const bridge = await start({ ...SAVED, collections: [ORDERS, { id: 'users', name: 'Users' }] });
      await user.type(url(), 'x.test/me');
      await user.keyboard('{Control>}s{/Control}');
      await waitFor(() => expect(dialog().getByRole('button', { name: 'Save' })).toBeEnabled());
      await user.selectOptions(dialog().getByLabelText('Collection'), 'Users');
      await user.click(dialog().getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(screen.getByLabelText('Request name')).toHaveValue('me'));
      expect(bridge.state.requests.at(-1)).toMatchObject({ collectionId: 'users', name: 'me' });
      expect(screen.queryByRole('img', { name: 'Unsaved changes' })).not.toBeInTheDocument();
    });

    it('never asks about an empty request', async () => {
      await start();
      await user.type(url(), 'x.test');
      await user.clear(url());
      await user.selectOptions(screen.getByLabelText('Method'), 'POST');
      await user.click(screen.getByRole('tab', { name: 'Code' }));
      expect(closeWindow()).toBe(true);
      await user.keyboard('{Control>}w{/Control}');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('asks about all unsaved requests in one question when the window closes, every time', async () => {
      const bridge = await start(SAVED);
      const close = vi.spyOn(window, 'close').mockImplementation(() => {});
      await openRequest('GET List orders');
      await user.type(url(), '?x=1');
      for (const name of ['first', 'second']) {
        await user.keyboard('{Control>}t{/Control}');
        await user.type(url(), `x.test/${name}`);
      }

      for (let time = 0; time < 3; time += 1) {
        expect(closeWindow()).toBe(false);
        expect(dialog().getByText('Save 3 requests before closing?')).toBeInTheDocument();
        await user.click(dialog().getByRole('button', { name: 'Cancel' }));
      }

      expect(closeWindow()).toBe(false);
      await user.click(dialog().getByRole('checkbox', { name: /first/ }));
      await waitFor(() => expect(dialog().getByRole('button', { name: 'Save 2' })).toBeEnabled());
      await user.click(dialog().getByRole('button', { name: 'Save 2' }));
      await waitFor(() => expect(close).toHaveBeenCalledOnce());
      expect(bridge.state.requests[0].definition.url).toBe('http://x.test/orders?x=1');
      expect(bridge.state.requests.slice(2)).toMatchObject([{ collectionId: 'orders', name: 'second' }]);
    });

    it('closes without saving only when told so, and asks again if the window stays open', async () => {
      await start();
      const close = vi.spyOn(window, 'close').mockImplementation(() => {});
      await user.type(url(), 'x.test/a');
      closeWindow();
      await user.click(dialog().getByRole('button', { name: 'Don’t save' }));
      expect(close).toHaveBeenCalledOnce();
      expect(closeWindow()).toBe(true);
      expect(closeWindow()).toBe(false);
    });
  });

  describe('a first project that is shown before everything in it exists', () => {
    const createSlowly = (methods) => {
      const { create } = methods;
      methods.create = vi.fn(async (...args) => {
        await new Promise((resolve) => setTimeout(resolve, 100));
        return create(...args);
      });
    };

    it('lists the saved request', async () => {
      const bridge = await start();
      createSlowly(bridge.requests);
      await user.type(url(), 'x.test/slow');
      await user.keyboard('{Control>}s{/Control}');
      await user.click(dialog().getByRole('button', { name: 'Save' }));
      const tree = await screen.findByRole('navigation', { name: 'Collections' });
      expect(await within(tree).findByText('slow')).toBeInTheDocument();
    });

    it('selects the new environment', async () => {
      const bridge = await start();
      createSlowly(bridge.environments);
      paste(url(), 'curl http://localhost:1/a');
      await user.click(await screen.findByRole('button', { name: 'Set up' }));
      await user.click(dialog().getByRole('button', { name: 'Create environment' }));
      await waitFor(() => expect(screen.getByLabelText('Environment')).toHaveDisplayValue('Local'));
    });
  });

  describe('suggested environment', () => {
    const SENT = { ok: true, data: { url: 'http://localhost:8080/a', response: RESPONSE, error: null } };

    it('creates an environment, and a project for it, from a request that worked', async () => {
      const bridge = await start();
      bridge.requests.send.mockResolvedValue(SENT);
      await user.type(url(), 'http://localhost:8080/a');
      expect(screen.queryByRole('button', { name: 'Set up' })).not.toBeInTheDocument();
      await user.keyboard('{Enter}');
      await user.click(await screen.findByRole('button', { name: 'Set up' }));
      expect(dialog().getByLabelText('Environment name')).toHaveValue('Local');
      await user.click(dialog().getByRole('button', { name: 'Create environment' }));

      await waitFor(() => expect(url()).toHaveValue('{{baseUrl}}/a'));
      expect(bridge.state.projects).toMatchObject([{ name: 'My project' }]);
      expect(bridge.state.environments).toMatchObject([
        { name: 'Local', variables: [{ name: 'baseUrl', value: 'http://localhost:8080', secret: false }] },
      ]);
      await waitFor(() => expect(screen.getByLabelText('Environment')).toHaveDisplayValue('Local'));
    });

    it('reuses an environment that knows the server, and adds only what is missing', async () => {
      const variables = [{ name: 'host', value: 'http://x.test', secret: false }];
      const bridge = await start({ ...SAVED, environments: [{ id: 'test', name: 'Test', variables }] });
      paste(url(), "curl http://x.test/a -H 'Authorization: Bearer abc'");
      await user.click(await screen.findByRole('button', { name: 'Set up' }));
      expect(dialog().getByText('Already there')).toBeInTheDocument();
      expect(dialog().queryByText('abc')).not.toBeInTheDocument();
      await user.click(dialog().getByRole('button', { name: 'Use Test' }));

      await waitFor(() => expect(url()).toHaveValue('{{host}}/a'));
      expect(bridge.state.environments[0].variables).toEqual([...variables, { name: 'token', value: 'abc', secret: true }]);
    });

    it('does not offer it again for the same server after "Not now"', async () => {
      await start();
      paste(url(), 'curl http://x.test/a');
      await user.click(await screen.findByRole('button', { name: 'Not now' }));
      paste(document.body, 'curl http://x.test/b');
      expect(url()).toHaveValue('http://x.test/b');
      expect(screen.queryByRole('button', { name: 'Not now' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Set up variables' })).toBeInTheDocument();
    });
  });

  it('edits, marks and saves a request', async () => {
    const bridge = await start(SAVED);
    await openRequest('GET List orders');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();

    await user.type(request().getByLabelText('Name 1'), 'page');
    await user.type(request().getByLabelText('Value 1'), '2');
    expect(screen.getByRole('img', { name: 'Unsaved changes' })).toBeInTheDocument();

    await user.keyboard('{Control>}s{/Control}');
    await waitFor(() => expect(screen.queryByRole('img', { name: 'Unsaved changes' })).not.toBeInTheDocument());
    expect(bridge.state.requests[0].definition.params).toEqual([{ name: 'page', value: '2', enabled: true }]);
  });

  it('keeps unsaved edits while moving between requests and sections', async () => {
    await start(SAVED);
    await openRequest('GET List orders');
    await user.type(url(), '?x=1');
    await openRequest('POST Create order');
    await user.keyboard('{Control>}2{/Control}');
    await user.keyboard('{Control>}1{/Control}');
    await openRequest('GET List orders');
    expect(url()).toHaveValue('http://x.test/orders?x=1');
  });

  it('remembers the environment of a project', async () => {
    localStorage.setItem('reqo.environment.shop', 'local');
    await start({ ...SAVED, environments: [{ id: 'local', name: 'Local', variables: [] }] });
    expect(screen.getByLabelText('Environment')).toHaveValue('local');
  });

  it('hides credentials until asked, and accepts variables in JSON bodies', async () => {
    await start();
    await user.click(screen.getByRole('tab', { name: 'Headers & Auth' }));
    expect(request().getByLabelText('Name 1')).toBeInTheDocument(); // the headers, in the same place
    await user.selectOptions(screen.getByLabelText('Auth type'), 'Bearer token');
    await user.type(screen.getByLabelText('Token'), 'abc');
    expect(screen.getByLabelText('Token')).toHaveAttribute('type', 'password');
    await user.click(screen.getByRole('button', { name: 'Show value' }));
    expect(screen.getByLabelText('Token')).toHaveAttribute('type', 'text');

    await user.click(screen.getByRole('tab', { name: 'Body' }));
    await user.selectOptions(screen.getByLabelText('Body type'), 'JSON');
    await user.click(screen.getByLabelText('Request body'));
    await user.paste('{"id": {{orderId}}}');
    expect(screen.queryByText(/not valid JSON/)).not.toBeInTheDocument();
    await user.paste('}');
    expect(screen.getByText(/not valid JSON/)).toBeInTheDocument();
  });

  it('asks before deleting a collection and closes its requests', async () => {
    const bridge = await start(SAVED);
    await openRequest('GET List orders');
    await user.click(screen.getByRole('button', { name: 'Options for Orders' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    expect(screen.getByRole('alertdialog')).toHaveTextContent('the 2 requests inside');
    await user.click(screen.getByRole('button', { name: 'Delete collection' }));

    await waitFor(() => expect(screen.queryByLabelText('Request name')).not.toBeInTheDocument());
    expect(bridge.state.collections).toHaveLength(0);
  });

  it('copies a variable ready to paste into a request', async () => {
    const variables = [{ name: 'baseUrl', value: 'http://x.test', secret: false }];
    await start({ ...SAVED, environments: [{ id: 'local', name: 'Local', variables }] });
    await user.click(await screen.findByRole('button', { name: 'Environments' }));
    await user.click(dialog().getByRole('button', { name: 'Copy {{baseUrl}}' }));
    expect(await dialog().findByRole('button', { name: 'Copied {{baseUrl}}' })).toBeInTheDocument();
    expect(await navigator.clipboard.readText()).toBe('{{baseUrl}}');
    expect(dialog().getAllByRole('button', { name: /^Copy|^Copied/ })).toHaveLength(1); // not for the empty row
  });

  it('manages environments and shows errors beside the variable', async () => {
    const bridge = await start(SAVED);
    await user.click(screen.getByRole('button', { name: 'Environments' }));
    await user.type(dialog().getByLabelText('Name'), 'Local');
    await user.type(dialog().getByLabelText('Variable 1'), 'my token');
    await user.type(dialog().getByLabelText('Value 1'), 's3cret');
    await user.click(dialog().getByLabelText('Secret 1'));

    bridge.environments.create.mockResolvedValueOnce(fail('Not valid.', { 'variables[0].name': 'Bad name.' }));
    await user.click(dialog().getByRole('button', { name: 'Create environment' }));
    expect(await dialog().findByText('Bad name.')).toBeInTheDocument();

    await user.clear(dialog().getByLabelText('Variable 1'));
    await user.type(dialog().getByLabelText('Variable 1'), 'token');
    await user.click(dialog().getByRole('button', { name: 'Create environment' }));
    await waitFor(() =>
      expect(bridge.state.environments).toMatchObject([
        { name: 'Local', variables: [{ name: 'token', value: 's3cret', secret: true }] },
      ]),
    );

    await user.click(await dialog().findByRole('button', { name: 'Delete' }));
    await user.click(dialog().getByRole('button', { name: 'Delete permanently' }));
    await waitFor(() => expect(bridge.state.environments).toHaveLength(0));
  });

  it('applies the chosen theme', async () => {
    const bridge = await start();
    expect(bridge.appearance.setTheme).toHaveBeenLastCalledWith('dark');
    await user.keyboard('{Control>}8{/Control}');
    await user.click(screen.getByLabelText('Light'));
    expect(bridge.appearance.setTheme).toHaveBeenLastCalledWith('light');
  });
});
