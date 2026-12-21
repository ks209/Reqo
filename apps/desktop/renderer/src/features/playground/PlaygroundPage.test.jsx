import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/App';
import { installWorkspaceBridge, SHOP } from '@/test/fakeBridge';
import { TEMPLATES } from './templates';

const ENTRY = {
  id: 'h1',
  projectId: 'shop',
  requestId: null,
  name: 'List orders',
  method: 'GET',
  url: 'https://api.test/orders',
  status: 200,
  errorCode: null,
  errorMessage: null,
  durationMs: 30,
  sizeBytes: 40,
  sentAt: new Date().toISOString(),
  definition: { method: 'GET', url: 'https://api.test/orders' },
  result: {
    url: 'https://api.test/orders',
    response: { status: 200, reason: 'OK', headers: [], contentType: 'application/json', body: '{"id":12345678901234567890}', truncated: false, sizeBytes: 27, durationMs: 30 },
    error: null,
  },
};

describe('UI Playground', () => {
  let user;
  beforeEach(() => {
    user = userEvent.setup();
  });

  const MOCK = {
    id: 'm1',
    projectId: 'shop',
    name: 'Shop API',
    port: 4010,
    running: false,
    scenarioId: null,
    definition: {
      routes: [
        { id: 'r1', method: 'GET', path: '/orders/:id', response: { status: 200, headers: [], body: '', delayMs: 0 }, variants: [] },
        { id: 'r2', method: 'POST', path: '/orders', response: { status: 201, headers: [], body: '', delayMs: 0 }, variants: [] },
      ],
      resources: [{ id: 'u', path: '/users', idField: 'id', seed: '[]' }],
      scenarios: [],
      cors: false,
    },
  };

  const start = async () => {
    const bridge = installWorkspaceBridge({ projects: [SHOP], history: [ENTRY], mocks: [MOCK] });
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'UI Playground' }));
    const frame = await screen.findByTitle('Preview');
    const posted = vi.spyOn(frame.contentWindow, 'postMessage');
    const fromFrame = (data) =>
      act(() => window.dispatchEvent(new MessageEvent('message', { source: frame.contentWindow, data })));
    return { bridge, frame, posted, fromFrame };
  };

  it('runs the preview in a sandbox, and sends it the code and data as they change', async () => {
    const { frame, posted, fromFrame } = await start();
    expect(frame).toHaveAttribute('sandbox', 'allow-scripts');
    expect(frame).toHaveAttribute('src', '/preview.html');
    expect(screen.getByRole('status')).toHaveTextContent('Starting the preview…');

    await fromFrame({ type: 'ready' });
    await waitFor(() => expect(posted).toHaveBeenCalled());
    const [{ type, code, data }, target] = posted.mock.lastCall;
    expect([type, target]).toEqual(['render', '*']);
    expect(code).toBe(TEMPLATES[0].code);
    expect(data.orders).toHaveLength(3);
    await fromFrame({ type: 'rendered' });
    expect(screen.getByRole('status')).toHaveTextContent('Preview, updated as you type');

    await user.selectOptions(screen.getByLabelText('Start from'), 'cards');
    await waitFor(() => expect(posted.mock.lastCall[0].code).toBe(TEMPLATES[1].code));
    expect(localStorage.getItem('reqo.playground.code')).toBe(TEMPLATES[1].code);

    await fromFrame({ type: 'error', message: 'Unexpected token', line: 3 });
    expect(screen.getByRole('status')).toHaveTextContent('Line 3: Unexpected token');
  });

  it('takes a response from History, keeping its numbers exact, and explains JSON that does not parse', async () => {
    const { bridge, posted, fromFrame } = await start();
    await fromFrame({ type: 'ready' });
    await waitFor(() => expect(screen.getByRole('option', { name: /200 GET List orders/ })).toBeInTheDocument());
    await user.selectOptions(screen.getByLabelText('Data from'), 'h1');
    expect(bridge.history.get).toHaveBeenCalledWith('h1');
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Data' })).toHaveValue('{\n  "id": 12345678901234567890\n}'));

    posted.mockClear();
    await user.clear(screen.getByRole('textbox', { name: 'Data' }));
    await user.type(screen.getByRole('textbox', { name: 'Data' }), '{{"broken"');
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('The data is not valid JSON'));
    expect(posted).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Data from')).toHaveValue('own');
  });

  it('takes data from what a mock server answers', async () => {
    const { bridge, fromFrame } = await start();
    bridge.state.peeks['m1 /users'] = { status: 200, body: '[{"id":1}]', matched: 'Resource /users' };
    await fromFrame({ type: 'ready' });
    await waitFor(() => expect(screen.getByRole('option', { name: 'Shop API · GET /users' })).toBeInTheDocument());
    expect(screen.getByRole('option', { name: 'Shop API · GET /orders/1' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /POST/ })).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Data from'), 'mock m1 /users');
    expect(bridge.mocks.peek).toHaveBeenCalledWith('m1', '/users');
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Data' })).toHaveValue('[\n  {\n    "id": 1\n  }\n]'));
  });
});
