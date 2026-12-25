import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/App';
import { fail, installWorkspaceBridge, SHOP } from '@/test/fakeBridge';
import { capturedRequest } from './capturedRequest';

const call = (id, fields) => ({
  id,
  app: 'Shop',
  method: 'GET',
  url: `https://api.test/items/${id}?a=1`,
  startedAt: 0,
  durationMs: 12,
  requestHeaders: [{ name: 'Authorization', value: 'Bearer abc' }],
  requestBody: null,
  response: {
    status: 200,
    reason: 'OK',
    headers: [{ name: 'Set-Cookie', value: 'session=1' }, { name: 'X-A', value: 'plain' }],
    contentType: 'application/json',
    body: '{"ok":true}',
    truncated: false,
    sizeBytes: 11,
    durationMs: 12,
  },
  error: null,
  ...fields,
});

describe('Network inspector', () => {
  let user;
  beforeEach(() => {
    user = userEvent.setup();
    localStorage.clear();
  });

  const start = async (data) => {
    const bridge = installWorkspaceBridge(data);
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Network Inspector' }));
    const button = screen.getByRole('button', { name: 'Start capture' });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);
    await screen.findByRole('button', { name: 'Stop' });
    return bridge;
  };
  const calls = () => within(screen.getByRole('list', { name: 'Calls' })).getAllByRole('button');

  it('connects phones over Wi-Fi, from the list or by their address', async () => {
    const bridge = await start();
    expect(bridge.capture.change).toHaveBeenLastCalledWith({ running: true, wifi: false });
    expect(screen.getByText('Waiting for an app…')).toBeInTheDocument();
    expect(screen.getByText('adb reverse tcp:47321 tcp:47321')).toBeInTheDocument();
    await user.click(screen.getByLabelText('Wi-Fi'));
    expect(bridge.capture.change).toHaveBeenLastCalledWith({ running: true, wifi: true });

    const phone = { id: 'a1', name: 'Shop · Pixel 7', address: '192.168.1.5', connected: false };
    bridge.state.capture.phones = [phone];
    await user.click(await screen.findByRole('button', { name: 'Connect Shop · Pixel 7' }, { timeout: 3000 }));
    expect(bridge.capture.connectPhone).toHaveBeenCalledWith('a1');
    bridge.state.capture.phones = [{ ...phone, connected: true }];
    await user.click(await screen.findByRole('button', { name: 'Disconnect Shop · Pixel 7' }, { timeout: 3000 }));
    expect(bridge.capture.disconnectPhone).toHaveBeenCalledWith('a1');

    await user.type(screen.getByLabelText("Phone's IP address"), '192.168.1.9{Enter}');
    expect(bridge.capture.connectAddress).toHaveBeenCalledWith('192.168.1.9');
    expect(await screen.findByText(/Asked 192\.168\.1\.9/)).toBeInTheDocument();

    bridge.capture.connectAddress.mockResolvedValue(fail('Enter an IP address, such as 192.168.1.20.'));
    await user.type(screen.getByLabelText("Phone's IP address"), 'phone{Enter}');
    expect(await screen.findByText(/Enter an IP address/)).toBeInTheDocument();
    expect(screen.getByLabelText("Phone's IP address")).toHaveValue('phone');
    await new Promise((resolve) => setTimeout(resolve, 900)); // It stays, although the list was read again.
    expect(screen.getByText(/Enter an IP address/)).toBeInTheDocument();
  });

  it('pairs phones with a QR code, and keeps the code out of apps', async () => {
    const bridge = await start();
    expect(screen.getByRole('img', { name: 'QR code to pair a phone' })).toBeInTheDocument();
    expect(screen.getByText(/Tick Wi-Fi above first/)).toBeInTheDocument();
    await user.click(screen.getByText(/does not open the link/));
    await user.click(screen.getByRole('button', { name: 'Copy the pairing command' }));
    expect(await navigator.clipboard.readText()).toBe(
      `adb shell "am start -a android.intent.action.VIEW -d 'reqo://pair?c=reqo%3A1%3A47321%3Asecret&n=DESK'"`,
    );

    await user.click(screen.getByText(/For developers/));
    await user.click(screen.getByRole('button', { name: 'Copy the interceptor' }));
    expect(await navigator.clipboard.readText()).toBe('.addInterceptor(Reqo.interceptor("My app", BuildConfig.DEBUG))');
    await user.click(screen.getByRole('button', { name: 'Copy the Volley stack' }));
    expect(await navigator.clipboard.readText()).toBe(
      'Volley.newRequestQueue(context, ReqoVolley.stack("My app", BuildConfig.DEBUG))',
    );
    await user.click(screen.getByRole('button', { name: 'Copy the sample app command' }));
    expect(await navigator.clipboard.readText()).toBe('npm run inspector:sample -- "reqo:1:47321:secret"');
    await user.click(screen.getByRole('button', { name: 'Unpair every phone' }));
    expect(bridge.capture.resetPairing).toHaveBeenCalled();
  });

  it('saves the calls shown as a collection, each different call once', async () => {
    const again = { ...call(2), id: 3, url: call(1).url };
    const bridge = await start({ projects: [SHOP], captured: [call(1), call(2), again] });
    await waitFor(() => expect(calls()).toHaveLength(3), { timeout: 3000 });
    await user.click(screen.getByRole('button', { name: 'Save the calls' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Save as a collection…' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('Project')).toHaveValue('shop');
    expect(within(dialog).getByLabelText('Leave out credentials', { exact: false })).toBeChecked();
    await user.clear(within(dialog).getByLabelText('Name'));
    await user.type(within(dialog).getByLabelText('Name'), 'Shop calls');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Saved 2 requests in the collection “Shop calls”.')).toBeInTheDocument();
    expect(bridge.collections.create).toHaveBeenCalledWith('shop', 'Shop calls');
    expect(bridge.requests.create.mock.calls.map(([, { name }]) => name)).toEqual(['GET /items/1?a=1', 'GET /items/2?a=1']);
    const [, { definition }] = bridge.requests.create.mock.calls[0];
    expect(definition.url).toBe('https://api.test/items/1');
    expect(definition.params).toEqual([{ name: 'a', value: '1', enabled: true }]);
    expect(definition.auth.type).toBe('NONE');
    expect(JSON.stringify(definition)).not.toContain('abc');
  });

  it('makes a workflow that sends the calls again in their order', async () => {
    const again = { ...call(2), id: 3, url: call(1).url };
    const bridge = await start({ projects: [SHOP], captured: [call(1), call(2), again] });
    await waitFor(() => expect(calls()).toHaveLength(3), { timeout: 3000 });
    await user.click(screen.getByRole('button', { name: 'Save the calls' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Make a workflow…' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByLabelText('Leave out credentials', { exact: false }));
    await user.click(within(dialog).getByRole('button', { name: 'Make workflow' }));

    expect(await screen.findByText(/^Made the workflow .* with 3 steps, and saved its 2 requests/)).toBeInTheDocument();
    const [first, second] = bridge.requests.create.mock.results.map(({ value }) => value);
    const ids = [(await first).data.id, (await second).data.id];
    expect(bridge.requests.create.mock.calls[0][1].definition.auth).toMatchObject({ type: 'BEARER', token: 'abc' });
    const [workflowId, workflow] = bridge.workflows.update.mock.calls[0];
    expect(workflowId).toBe(bridge.state.workflows[0].id);
    expect(workflow.nodes.map(({ config }) => config)).toEqual([
      { type: 'HTTP_REQUEST', requestId: ids[0] },
      { type: 'HTTP_REQUEST', requestId: ids[1] },
      { type: 'HTTP_REQUEST', requestId: ids[0] },
    ]);
    expect(workflow.edges).toEqual([
      { source: workflow.nodes[0].id, target: workflow.nodes[1].id, branch: null },
      { source: workflow.nodes[1].id, target: workflow.nodes[2].id, branch: null },
    ]);
  });

  it('shows a JSON body as a tree to search and copy from', async () => {
    const body = '{"order":{"id":12345678901234567890,"items":[{"name":"tea"}]},"ok":true}';
    await start({ captured: [call(1, { response: { ...call(1).response, body } })] });
    await user.click(await screen.findByRole('button', { name: /items\/1/ }, { timeout: 3000 }));
    await user.click(await screen.findByRole('button', { name: 'Tree' }));
    const tree = screen.getByRole('tree', { name: 'Response body' });
    expect(tree).toHaveTextContent('12345678901234567890');
    expect(within(tree).queryByText('"tea"')).not.toBeInTheDocument(); // deeper than shown at first

    await user.type(screen.getByLabelText('Search the response body'), 'tea');
    expect(within(tree).getByText('"tea"')).toBeInTheDocument();
    expect(screen.getByText('1 found')).toBeInTheDocument();
    await user.click(within(tree).getByRole('button', { name: 'Copy the path of name' }));
    expect(await navigator.clipboard.readText()).toBe('$.order.items[0].name');
    await user.click(within(tree).getByRole('button', { name: 'Copy id' }));
    expect(await navigator.clipboard.readText()).toBe('12345678901234567890');
  });

  it('follows calls as they arrive, newest first, and filters them', async () => {
    const bridge = await start({ captured: [call(1)] });
    bridge.state.capture.phones = [{ id: 'a1', name: 'Shop', address: null, connected: true }];
    expect(await screen.findByText('Connected: Shop')).toBeInTheDocument();
    bridge.state.captured = [
      ...bridge.state.captured,
      call(2, { method: 'POST', response: { ...call(2).response, status: 404 } }),
      call(3, { response: null, error: 'UnknownHostException' }),
    ];
    await waitFor(() => expect(calls()).toHaveLength(3), { timeout: 3000 });
    expect(calls().map((row) => row.textContent)).toEqual([
      expect.stringContaining('/items/3?a=1'),
      expect.stringContaining('404'),
      expect.stringContaining('/items/1?a=1'),
    ]);
    expect(bridge.capture.state).toHaveBeenLastCalledWith(expect.any(Number));
    await user.type(screen.getByLabelText('Filter calls'), 'post 404');
    expect(calls()).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: 'Clear the list' }));
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Calls' })).not.toBeInTheDocument());
  });

  it('groups the calls by host and endpoint, and clears them with Ctrl+K', async () => {
    const other = { ...call(3), url: 'https://cdn.test/img/logo.png', response: { ...call(3).response, status: 404 } };
    const post = { ...call(4), method: 'POST', url: 'https://api.test/items' };
    const bridge = await start({ captured: [call(1), call(2), other, post] });
    await waitFor(() => expect(calls()).toHaveLength(4), { timeout: 3000 });
    expect(screen.getByLabelText('Totals')).toHaveTextContent('4 calls1 failed or 4xx/5xx12 ms on average');

    await user.click(screen.getByRole('button', { name: 'By endpoint' }));
    const tree = screen.getByRole('tree', { name: 'Calls by endpoint' });
    const hosts = within(tree).getAllByRole('treeitem', { expanded: true }).map((item) => item.firstChild.textContent);
    expect(hosts).toEqual(['api.test3', 'cdn.test1']); // newest first: the call to api.test came last
    const endpoint = within(tree).getByRole('button', { name: /GET\s*\/items\/\{id\}/ });
    expect(endpoint).toHaveTextContent('12 ms2');
    expect(within(tree).getByRole('button', { name: /\/img\/logo\.png/ })).toHaveTextContent('1 failed');

    await user.click(endpoint);
    await user.click(within(tree).getByRole('button', { name: /\/items\/1\?a=1/ }));
    expect(await screen.findByText('https://api.test/items/1?a=1')).toBeInTheDocument();
    expect(localStorage.getItem('reqo.inspector-view')).toBe('tree');

    await user.keyboard('{Control>}k{/Control}');
    await waitFor(() => expect(bridge.capture.clear).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole('tree')).not.toBeInTheDocument());
  });

  it('starts over when the backend has restarted', async () => {
    const bridge = await start({ captured: [call(7), call(8)] });
    await waitFor(() => expect(calls()).toHaveLength(2));
    bridge.state.captured = [call(1)];
    await waitFor(() => expect(calls()).toHaveLength(1), { timeout: 3000 });
  });

  it('hides credentials until asked, and opens a call as a request', async () => {
    const requestBody = { contentType: 'application/json', text: '{"item":"tea"}', sizeBytes: 14, truncated: false };
    await start({ captured: [call(1, { method: 'POST', requestBody })] });
    await waitFor(() => expect(calls()).toHaveLength(1));
    await user.click(calls()[0]);
    expect(await screen.findByLabelText('Response body')).toHaveValue('{\n  "ok": true\n}');
    await user.click(screen.getByRole('tab', { name: /Headers/ }));
    expect(screen.getByText('plain')).toBeInTheDocument();
    expect(screen.queryByText('session=1')).not.toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Request' }));
    expect(screen.queryByText('Bearer abc')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show credentials' }));
    expect(screen.getByText('Bearer abc')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Open as request' }));
    expect(screen.getByLabelText('URL')).toHaveValue('https://api.test/items/1');
    expect(screen.getByLabelText('Method')).toHaveValue('POST');
  });

  it('saves a call as a request', async () => {
    await start({ captured: [call(1, { method: 'POST' })] });
    await waitFor(() => expect(calls()).toHaveLength(1));
    await user.click(calls()[0]);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save request' })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: 'Save request' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save request' });
    expect(dialog).toBeInTheDocument();
    expect(screen.getByLabelText('URL')).toHaveValue('https://api.test/items/1');
  });

  it('filters by outcome and app, and moves through the calls with the keys', async () => {
    await start({
      captured: [
        call(1),
        call(2, { app: 'Bank', response: { ...call(2).response, status: 404 } }),
        call(3, { response: null, error: 'Timeout' }),
      ],
    });
    await waitFor(() => expect(calls()).toHaveLength(3));
    await user.click(screen.getByRole('button', { name: /^4xx/ }));
    expect(calls()).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: /^Failed/ }));
    expect(calls()[0]).toHaveTextContent('Failed');
    await user.click(screen.getByRole('button', { name: /^All/ }));
    await user.selectOptions(screen.getByLabelText('App'), 'Bank');
    expect(calls()).toHaveLength(1);
    await user.selectOptions(screen.getByLabelText('App'), '');

    await user.click(calls()[0]);
    await user.keyboard('{ArrowDown}');
    expect(calls()[1]).toHaveAttribute('aria-current', 'true');
    await user.keyboard('{Home}');
    expect(calls()[0]).toHaveAttribute('aria-current', 'true');
  });

  it('pauses the list while capture goes on', async () => {
    const bridge = await start({ captured: [call(1)] });
    await waitFor(() => expect(calls()).toHaveLength(1));
    await user.click(screen.getByRole('button', { name: 'Pause the list' }));
    bridge.state.captured = [...bridge.state.captured, call(2)];
    expect(await screen.findByText(/1 new call\. Show them/, {}, { timeout: 3000 })).toBeInTheDocument();
    expect(calls()).toHaveLength(1);
    await user.click(screen.getByText(/Show them/));
    expect(calls()).toHaveLength(2);
  });

  it('exports the calls shown as HAR, with or without credentials', async () => {
    const bridge = await start({ captured: [call(1), call(2, { method: 'POST' })] });
    await waitFor(() => expect(calls()).toHaveLength(2));
    await user.type(screen.getByLabelText('Filter calls'), 'post');
    await user.click(screen.getByRole('button', { name: 'Export' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Export as HAR, without credentials' }));
    expect(await screen.findByText('Exported 1 call.')).toBeInTheDocument();
    expect(bridge.capture.calls).toHaveBeenCalledWith([2]);
    const har = JSON.parse(bridge.capture.export.mock.calls[0][0]);
    expect(har.log.entries).toHaveLength(1);
    expect(har.log.entries[0].request).toMatchObject({ method: 'POST', queryString: [{ name: 'a', value: '1' }] });
    expect(har.log.entries[0].request.headers).toEqual([{ name: 'Authorization', value: '(left out)' }]);
    expect(har.log.entries[0].response.content.text).toBe('{"ok":true}');
  });

  it('copies a call as cURL', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await start({ captured: [call(1)] });
    await waitFor(() => expect(calls()).toHaveLength(1));
    await user.click(calls()[0]);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Copy' })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: 'Copy' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Copy as cURL' }));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("curl 'https://api.test/items/1?a=1'"));
    expect(await screen.findByText('Copied the cURL command')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Copy' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Copy as Retrofit' }));
    expect(writeText).toHaveBeenLastCalledWith(expect.stringContaining('    @GET("items/1?a=1")\n    @Headers("Authorization: Bearer abc")'));
    await user.click(screen.getByRole('button', { name: 'Copy' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Copy as OkHttp' }));
    expect(writeText).toHaveBeenLastCalledWith(expect.stringContaining('.url("https://api.test/items/1?a=1")'));
  });

  it('keeps rules that mock, slow down or fail calls on the phone', async () => {
    const bridge = await start();
    await user.click(screen.getByRole('button', { name: 'Rules' }));
    const dialog = screen.getByRole('dialog', { name: 'Rules for the phone' });
    expect(dialog).toHaveTextContent('No rules yet.');
    await user.click(within(dialog).getByRole('button', { name: 'Add a rule' }));
    await user.type(screen.getByRole('textbox', { name: 'URL contains' }), '/pay');
    await user.click(screen.getByRole('radio', { name: 'Fail' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'How it fails' }), 'OFFLINE');
    expect(screen.getByText('Calls it changes are marked Offline.')).toBeInTheDocument();

    // The backend's objections are shown, and nothing is lost.
    bridge.capture.setRules.mockResolvedValueOnce({
      ok: false,
      error: { code: 'VALIDATION_FAILED', message: 'The request is not valid.', fields: { 'rules[0].delayMs': 'must be at most 120000' } },
    });
    await user.click(screen.getByRole('button', { name: 'Save the rule' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The request is not valid. delayMs must be at most 120000');
    await user.click(screen.getByRole('button', { name: 'Save the rule' }));
    const list = await screen.findByRole('list', { name: 'Rules' });
    expect(list).toHaveTextContent('Calls to URLs with /pay');
    expect(list).toHaveTextContent('no connection · marked Offline');
    expect(bridge.capture.setRules).toHaveBeenLastCalledWith([
      expect.objectContaining({ urlContains: '/pay', outcome: 'FAIL', failure: 'OFFLINE', enabled: true }),
    ]);
    await user.click(screen.getByRole('button', { name: 'Done' }));
    await user.click(screen.getByRole('button', { name: 'Rules, 1 on' }));

    await user.click(screen.getByRole('checkbox', { name: 'Use the rule: Calls to URLs with /pay' }));
    expect(bridge.capture.setRules).toHaveBeenLastCalledWith([expect.objectContaining({ enabled: false })]);
    await user.click(screen.getByRole('button', { name: 'Done' }));
    await user.click(screen.getByRole('button', { name: 'Rules' }));
    await user.click(screen.getByRole('button', { name: 'Delete the rule: Calls to URLs with /pay' }));
    expect(bridge.capture.setRules).toHaveBeenLastCalledWith([]);
  });

  it('replays or mocks a call on the phone, and marks what Reqo changed', async () => {
    const bridge = await start({ captured: [call(1), call(2, { rule: 'Mocked 503', replayed: true })] });
    await waitFor(() => expect(calls()).toHaveLength(2));
    expect(calls()[0]).toHaveTextContent('Mocked 503');
    expect(calls()[0]).toHaveTextContent('Replayed');
    expect(calls()[1]).not.toHaveTextContent('Replayed');

    await user.click(calls()[1]);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Change on the phone' })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: 'Change on the phone' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Replay on the phone' }));
    expect(bridge.capture.replay).toHaveBeenCalledWith(1);
    expect(await screen.findByText(/^Asked the app to make the call again/)).toBeInTheDocument();
    bridge.capture.replay.mockResolvedValueOnce({ ok: false, error: { code: 'APP_GONE', message: 'The app that made this call is no longer connected.' } });
    await user.click(screen.getByRole('button', { name: 'Change on the phone' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Replay on the phone' }));
    expect(await screen.findByText('The app that made this call is no longer connected.')).toBeInTheDocument();

    // A mock starts as the call's own response, to change.
    await user.click(screen.getByRole('button', { name: 'Change on the phone' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Mock this call…' }));
    expect(screen.getByRole('dialog', { name: 'New rule' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'URL contains' })).toHaveValue('https://api.test/items/1');
    expect(screen.getByRole('combobox', { name: 'Method' })).toHaveValue('GET');
    expect(screen.getByRole('textbox', { name: 'Body' })).toHaveValue('{"ok":true}');
    await user.clear(screen.getByRole('spinbutton', { name: 'Status' }));
    await user.type(screen.getByRole('spinbutton', { name: 'Status' }), '503');
    await user.click(screen.getByRole('button', { name: 'Save the rule' }));
    expect(bridge.capture.setRules).toHaveBeenLastCalledWith([
      expect.objectContaining({ method: 'GET', urlContains: 'https://api.test/items/1', outcome: 'MOCK', status: 503, body: '{"ok":true}' }),
    ]);
    expect(await screen.findByRole('list', { name: 'Rules' })).toHaveTextContent('answer 503 · marked Mocked 503');
  });

  it('shows the messages of a WebSocket as they come', async () => {
    const socket = call(1, { socket: '3', url: 'wss://api.test/live' });
    socket.response = { ...socket.response, status: 101, reason: 'Switching Protocols', body: '' };
    const bridge = await start({
      captured: [socket],
      frames: {
        1: [
          { direction: 'sent', at: 0, text: '{"subscribe":"orders"}', base64: null, sizeBytes: 22, truncated: false },
          { direction: 'received', at: 5, text: null, base64: 'AQI=', sizeBytes: 2, truncated: false },
        ],
      },
    });
    await waitFor(() => expect(calls()).toHaveLength(1));
    expect(calls()[0]).toHaveTextContent('WebSocket');
    await user.click(calls()[0]);
    const messages = await screen.findByRole('list', { name: 'Messages' });
    expect(within(messages).getAllByRole('listitem')).toHaveLength(2);
    expect(within(messages).getByLabelText('Sent').closest('li')).toHaveTextContent('{"subscribe":"orders"}');
    expect(within(messages).getByLabelText('Received').closest('li')).toHaveTextContent('Bytes, as base64: AQI=');
    expect(screen.getByText('2 messages, open')).toBeInTheDocument();

    // More come until the socket ends.
    bridge.state.frames[1] = [
      ...bridge.state.frames[1],
      { direction: 'received', at: 9, text: '{"order":7}', base64: null, sizeBytes: 11, truncated: false },
      { direction: 'closed', at: 10, text: '1000 done', base64: null, sizeBytes: 9, truncated: false },
    ];
    expect(await screen.findByText('3 messages', {}, { timeout: 3000 })).toBeInTheDocument();
    expect(within(messages).getByLabelText('Closed').closest('li')).toHaveTextContent('1000 done');
    await user.type(screen.getByRole('textbox', { name: 'Filter messages' }), 'order');
    expect(within(messages).getAllByRole('listitem')).toHaveLength(2);

    await user.click(screen.getByRole('button', { name: 'Handshake' }));
    expect(await screen.findByTestId('response-status')).toHaveTextContent('101');
  });

  it('shows gRPC calls without offering to send them as HTTP', async () => {
    const grpc = call(1, { method: 'GRPC', url: 'grpc://api.test/shop.Orders/Get' });
    grpc.response = { ...grpc.response, status: 404, reason: 'NOT_FOUND', headers: [{ name: 'grpc-status', value: '5' }] };
    await start({ captured: [grpc] });
    await waitFor(() => expect(calls()).toHaveLength(1));
    expect(calls()[0]).toHaveTextContent('/shop.Orders/Get');
    await user.click(calls()[0]);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Copy' })).toBeEnabled());
    expect(screen.getByRole('button', { name: 'Open as request' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save request' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Copy' }));
    expect(await screen.findByRole('menuitem', { name: 'Copy URL' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Copy as cURL' })).not.toBeInTheDocument();
  });

  it('shows an image the app received', async () => {
    const image = call(1, { responseImage: 'iVBORw0KGgo=' });
    image.response = { ...image.response, contentType: 'image/png', body: null };
    await start({ captured: [image, call(2, { response: { ...image.response } })] });
    await waitFor(() => expect(calls()).toHaveLength(2));
    await user.click(calls()[1]); // the newest first
    expect(await screen.findByRole('img', { name: 'Response image' })).toHaveAttribute('src', 'data:image/png;base64,iVBORw0KGgo=');
    // An image the phone library did not send, as older versions do not, is described.
    await user.click(calls()[0]);
    expect(await screen.findByText('The body is binary (image/png) and cannot be shown as text.')).toBeInTheDocument();
  });

  it('connects phones and emulators on USB in one click', async () => {
    const bridge = await start();
    await user.click(screen.getByRole('button', { name: 'Connect over USB' }));
    const result = await screen.findByRole('list', { name: 'Connect over USB: result' });
    expect(result).toHaveTextContent('Emulator: Connected. Open the app.');
    expect(result).toHaveTextContent('ZY22: Allow USB debugging on the phone, then try again.');
    expect(bridge.capture.connectUsb).toHaveBeenLastCalledWith(false);
    bridge.capture.connectUsb.mockResolvedValueOnce({ ok: false, error: { message: 'adb was not found.' } });
    await user.click(screen.getByRole('button', { name: 'Pair over USB' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('adb was not found.');
    expect(bridge.capture.connectUsb).toHaveBeenLastCalledWith(true);
  });

  it('shows why a call failed, with its request', async () => {
    await start({ captured: [call(1, { response: null, error: 'UnknownHostException: api.test' })] });
    await waitFor(() => expect(calls()).toHaveLength(1));
    await user.click(calls()[0]);
    expect(await screen.findByText('UnknownHostException: api.test')).toBeInTheDocument();
    expect(screen.getByText('Authorization')).toBeInTheDocument();
  });

  it('says why capture could not start', async () => {
    const bridge = installWorkspaceBridge();
    bridge.capture.change.mockResolvedValue(fail('Port 47321 is used by another program.'));
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Network Inspector' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Start capture' })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: 'Start capture' }));
    expect(await screen.findByText('Port 47321 is used by another program.')).toBeInTheDocument();
  });
});

describe('capturedRequest', () => {
  it('keeps the query, credentials and body where they can be edited', () => {
    const requestBody = { contentType: 'application/json', text: '{"a":1}', sizeBytes: 7, truncated: false };
    const headers = [{ name: 'Content-Type', value: 'application/json' }, ...call(1).requestHeaders];
    const { definition, notes } = capturedRequest(call(1, { method: 'PUT', requestBody, requestHeaders: headers }));
    expect(notes).toEqual([]);
    expect(definition).toMatchObject({
      method: 'PUT',
      url: 'https://api.test/items/1',
      params: [{ name: 'a', value: '1' }],
      headers: [],
      auth: { type: 'BEARER', token: 'abc' },
      body: { type: 'JSON', text: '{"a":1}' },
    });
  });

  it('says what could not be carried over', () => {
    const body = { contentType: 'image/png', text: null, sizeBytes: 7, truncated: false };
    expect(capturedRequest(call(1, { method: 'POST', requestBody: body })).notes).toEqual(['the body, which is not text']);
  });
});
