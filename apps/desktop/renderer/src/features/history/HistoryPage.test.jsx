import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '@/App';
import { installWorkspaceBridge, SHOP } from '@/test/fakeBridge';

const response = (status, body) => ({
  status,
  reason: status === 200 ? 'OK' : 'Not Found',
  headers: [{ name: 'Content-Type', value: 'application/json' }],
  contentType: 'application/json',
  body,
  truncated: false,
  sizeBytes: body.length,
  durationMs: 40,
});

const sent = (id, fields) => ({
  id,
  projectId: 'shop',
  requestId: null,
  name: '',
  method: 'GET',
  url: `https://api.test/orders/${id}`,
  status: 200,
  errorCode: null,
  errorMessage: null,
  durationMs: 40,
  sizeBytes: 12,
  sentAt: new Date().toISOString(),
  definition: { method: 'GET', url: `{{base}}/orders/${id}`, params: [], headers: [], auth: { type: 'NONE' }, body: { type: 'NONE' } },
  result: { url: `https://api.test/orders/${id}`, response: response(200, `{"id":${id}}`), error: null },
  ...fields,
});

const RUN = {
  id: 'run-1',
  workflowId: 'flow',
  projectId: 'shop',
  workflowName: 'Order flow',
  environmentId: null,
  status: 'PASSED',
  message: null,
  steps: [
    { nodeId: 'a', name: 'Log in', type: 'HTTP_REQUEST', status: 'PASSED', message: '200 OK · 40 ms', durationMs: 40, request: { method: 'POST', url: 'https://api.test/login' }, response: response(200, '{"token":"abc"}') },
    { nodeId: 'b', name: '', type: 'MOCK_REQUEST', status: 'SKIPPED', message: 'Skipped: the condition went the other way.' },
  ],
  variables: { token: 'abc' },
  startedAt: '2026-12-18T10:00:00Z',
  finishedAt: '2026-12-18T10:00:02Z',
};

describe('History', () => {
  let user;
  beforeEach(() => {
    user = userEvent.setup();
    localStorage.clear();
  });

  const start = async (data) => {
    const bridge = installWorkspaceBridge({ projects: [SHOP], ...data });
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'History' }));
    return bridge;
  };
  const list = () => screen.getByRole('list', { name: 'Sent requests' });

  it('lists sent requests, searches them and shows one with its response', async () => {
    const failed = sent('f', { method: 'POST', status: null, errorCode: 'CONNECTION_FAILED', errorMessage: 'Nothing answered.', url: 'https://down.test/pay', result: { url: 'https://down.test/pay', response: null, error: { code: 'CONNECTION_FAILED', message: 'Nothing answered.' } } });
    const elsewhere = sent('x', { projectId: 'other', url: 'https://other.test/x' });
    await start({ history: [failed, sent('2', { name: 'Order two' }), sent('1'), elsewhere] });

    await waitFor(() => expect(within(list()).getAllByRole('button')).toHaveLength(3));
    expect(screen.getByText('3 of 4 requests')).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Requests of'), 'all');
    expect(within(list()).getAllByRole('button')).toHaveLength(4);

    await user.selectOptions(screen.getByLabelText('Outcome'), 'errors');
    expect(within(list()).getAllByRole('button')).toHaveLength(1);
    await user.click(within(list()).getByRole('button', { name: /pay/ }));
    expect(await screen.findByText('Nothing answered.')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Outcome'), 'all');
    await user.type(screen.getByLabelText('Search sent requests'), 'two');
    expect(within(list()).getAllByRole('button')).toHaveLength(1);
    await user.click(within(list()).getByRole('button', { name: /Order two/ }));
    expect(await screen.findByTestId('response-status')).toHaveTextContent('200 OK');
  });

  it('compares the responses of two sent requests, the older on the left', async () => {
    const url = 'https://api.test/orders/1';
    const older = sent('a', { url, sentAt: '2026-01-01T10:00:00Z', result: { url, response: response(200, '{"id":1,"state":"NEW"}'), error: null } });
    const newer = sent('b', { url, sentAt: '2026-01-02T10:00:00Z', result: { url, response: response(200, '{"id":2,"state":"PAID"}'), error: null } });
    await start({ history: [newer, older] });
    const rows = await within(list()).findAllByRole('button');
    await user.click(rows[0]);
    await user.selectOptions(await screen.findByLabelText('Compare with'), 'a');

    expect(await screen.findByTestId('diff-summary')).toHaveTextContent('1 lines removed, 1 added');
    expect(screen.getByTestId('diff-left')).toHaveTextContent('"state": "NEW"');
    expect(screen.getByTestId('diff-right')).toHaveTextContent('"state": "PAID"');
    await user.click(screen.getByLabelText('Ignore ids and times'));
    expect(screen.getByTestId('diff-summary')).toHaveTextContent('2 lines removed, 2 added');
  });

  it('opens a sent request in the API client, as it was written', async () => {
    await start({ history: [sent('1')] });
    await user.click(await within(await screen.findByRole('list', { name: 'Sent requests' })).findByRole('button', { name: /orders\/1/ }));
    await user.click(await screen.findByRole('button', { name: 'Open in API client' }));
    expect(await screen.findByRole('textbox', { name: 'URL' })).toHaveValue('{{base}}/orders/1');
  });

  it('deletes one sent request, or clears them all after asking', async () => {
    const bridge = await start({ history: [sent('2'), sent('1')] });
    await user.click(await within(await screen.findByRole('list', { name: 'Sent requests' })).findByRole('button', { name: /orders\/2/ }));
    await user.click(await screen.findByRole('button', { name: 'Delete from the history' }));
    await waitFor(() => expect(within(list()).getAllByRole('button')).toHaveLength(1));
    expect(bridge.history.delete).toHaveBeenCalledWith('2');

    await user.click(screen.getByRole('button', { name: 'Clear history' }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Clear history' }));
    expect(await screen.findByText(/Requests you send from the API client show up here/)).toBeInTheDocument();
    expect(bridge.history.clear).toHaveBeenCalled();
  });

  it('shows the runs of the project, each step, and runs one again', async () => {
    const bridge = await start({ runs: [RUN], workflows: [{ id: 'flow', name: 'Order flow', nodes: [], edges: [], problems: [] }] });
    await user.click(screen.getByRole('tab', { name: 'Workflow runs' }));
    const runs = await screen.findByRole('list', { name: 'Runs' });
    expect(runs).toHaveTextContent('Order flow');
    expect(runs).toHaveTextContent('1/2 steps');

    await user.click(within(runs).getByRole('button', { name: /Order flow/ }));
    const steps = await screen.findByRole('list', { name: 'Run steps' });
    expect(within(steps).getAllByRole('listitem')).toHaveLength(3); // with the variables
    await user.click(within(steps).getByRole('button', { name: /Mock response/ }));
    expect(screen.getByText('This step did not run.')).toBeInTheDocument();

    bridge.state.finishRun = () => ({ status: 'PASSED', steps: RUN.steps, finishedAt: '2026-12-18T11:00:00Z' });
    await user.click(screen.getByRole('button', { name: 'Run again' }));
    expect(bridge.runs.start).toHaveBeenCalledWith('flow', null);
    await waitFor(() => expect(within(screen.getByRole('list', { name: 'Runs' })).getAllByRole('button')).toHaveLength(2));
  });
});
