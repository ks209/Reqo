import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/App';
import { fail, installWorkspaceBridge, SHOP } from '@/test/fakeBridge';

// Dragging on the canvas needs a real layout. End-to-end tests cover it.
const DATA = {
  projects: [SHOP],
  collections: [{ id: 'orders', name: 'Orders' }],
  requests: [{ id: 'login', collectionId: 'orders', name: 'Log in', definition: { method: 'POST' } }],
  workflows: [
    {
      id: 'flow',
      name: 'Order flow',
      nodes: [{ id: 'a', name: '', x: 0, y: 0, config: { type: 'HTTP_REQUEST', requestId: 'login' } }],
      edges: [],
      problems: [],
    },
  ],
};

describe('Workflows page', () => {
  let user;
  beforeEach(() => {
    user = userEvent.setup();
  });

  const start = async (data) => {
    const bridge = installWorkspaceBridge(data);
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Workflow Builder' }));
    await screen.findByRole('navigation', { name: 'Workflows' }, { timeout: 5000 });
    return bridge;
  };
  const openFlow = async () => user.click(await screen.findByRole('button', { name: 'Order flow' }));
  const palette = () => within(screen.getByRole('list', { name: 'Steps' }));
  const settings = () => within(screen.getByRole('complementary', { name: 'Step settings' }));
  const saved = (bridge) => bridge.state.workflows[0];

  const RESPONSE = {
    status: 200,
    reason: 'OK',
    headers: [],
    contentType: 'application/json',
    body: '{"token":"abc"}',
    truncated: false,
    sizeBytes: 15,
    durationMs: 12,
  };
  const finishedRun = () => ({
    status: 'FAILED',
    message: '“Check” failed: 1 check failed.',
    finishedAt: '2026-12-18T10:00:01Z',
    variables: { token: 'abc' },
    steps: [
      { nodeId: 'a', name: '', type: 'HTTP_REQUEST', status: 'PASSED', message: '200 OK · 12 ms', durationMs: 12, request: { method: 'POST', url: 'https://api.test/login' }, response: RESPONSE },
      {
        nodeId: 'b',
        name: '',
        type: 'ASSERTION',
        status: 'FAILED',
        message: '1 check failed.',
        durationMs: 1,
        checks: [{ description: 'Status equals 201', passed: false, actual: '200' }],
      },
    ],
  });

  it('runs a workflow with an environment, and shows what each step did', async () => {
    const bridge = await start({ ...DATA, environments: [{ id: 'local', name: 'Local', variables: [] }] });
    bridge.state.finishRun = finishedRun;
    await openFlow();
    const editor = await screen.findByRole('region', { name: 'Workflow' });
    await user.selectOptions(await within(editor).findByLabelText('Environment'), 'local');
    await user.click(screen.getByRole('button', { name: 'Run options' }));
    const options = within(await screen.findByRole('dialog', { name: 'Run options' }));
    await user.click(options.getByLabelText(/Keep going after a failure/));
    await user.type(options.getByLabelText('Seed'), '42');
    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: 'Run options' })).toHaveAttribute('title', 'Run options (changed)');
    await user.click(screen.getByRole('button', { name: 'Run' }));

    const run = await screen.findByRole('region', { name: 'Run' });
    expect(await within(run).findByText('“Check” failed: 1 check failed.')).toBeInTheDocument();
    expect(bridge.runs.start).toHaveBeenCalledWith('flow', 'local', { keepGoing: true, resetMocks: false, seed: 42, iterations: null, data: '' });
    // The step that failed is shown first.
    expect(within(run).getByRole('table', { name: 'Checks' })).toHaveTextContent('Status equals 201');
    expect(within(run).getByRole('table', { name: 'Checks' })).toHaveTextContent('200');

    await user.click(within(run).getByRole('button', { name: /Request.*200 OK/ }));
    expect(within(run).getByTestId('response-status')).toHaveTextContent('200 OK');
    await user.click(within(run).getByRole('button', { name: /Variables/ }));
    expect(within(run).getByRole('table', { name: 'Variables at the end of the run' })).toHaveTextContent('tokenabc');

    await user.click(within(run).getByRole('button', { name: 'Close the run' }));
    expect(screen.queryByRole('region', { name: 'Run' })).not.toBeInTheDocument();
  });

  it('runs over a data table, shows each iteration and saves a report', async () => {
    const bridge = await start(DATA);
    bridge.state.finishRun = (run) => {
      const passed = finishedRun(run);
      return {
        ...passed,
        message: '1 of 2 iterations failed. The first, 2: “Check” failed.',
        iterations: [
          { number: 1, status: 'PASSED', message: null, data: { email: 'a@x.test' }, steps: passed.steps.slice(0, 1), variables: {} },
          { number: 2, status: 'FAILED', message: '“Check” failed.', data: { email: 'b@x.test' }, steps: passed.steps, variables: {} },
        ],
      };
    };
    await openFlow();
    await user.click(screen.getByRole('button', { name: 'Run options' }));
    const options = within(await screen.findByRole('dialog', { name: 'Run options' }));
    fireEvent.change(options.getByLabelText('Data'), { target: { value: 'email\na@x.test\nb@x.test' } });
    expect(options.getByText('One run for each of the 2 rows, with its columns as variables.')).toBeInTheDocument();
    expect(options.getByLabelText('Repeat')).toBeDisabled();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Run' }));

    const run = await screen.findByRole('region', { name: 'Run' });
    expect(await within(run).findByText('1 of 2 failed')).toBeInTheDocument();
    expect(bridge.runs.start).toHaveBeenCalledWith('flow', null, expect.objectContaining({ data: 'email\na@x.test\nb@x.test' }));
    expect(within(run).getByRole('table', { name: 'Checks' })).toBeInTheDocument();
    await user.click(within(run).getByRole('button', { name: 'Iteration 1, passed: email=a@x.test' }));
    expect(within(run).queryByRole('table', { name: 'Checks' })).not.toBeInTheDocument();
    expect(within(run).getByText('#1, bodies not kept')).toBeInTheDocument();

    await user.click(within(run).getByRole('button', { name: 'Save a report' }));
    await user.click(await screen.findByRole('menuitem', { name: 'JUnit XML' }));
    expect(bridge.runs.report).toHaveBeenCalledWith(expect.any(String), 'JUNIT');
  });

  it('runs with Ctrl+Enter, stops a run, and waits for problems to be fixed', async () => {
    const bridge = await start({
      ...DATA,
      workflows: [{ ...DATA.workflows[0], problems: [{ nodeId: 'a', message: 'Choose a request.' }] }],
    });
    await openFlow();
    expect(await screen.findByRole('button', { name: 'Run' })).toBeDisabled();
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(bridge.runs.start).not.toHaveBeenCalled();

    bridge.state.workflows[0].problems = [];
    bridge.workflows.update.mockImplementation(async (id, input) => ({ ok: true, data: { ...bridge.state.workflows[0], ...input, problems: [] } }));
    await user.type(screen.getByLabelText('Workflow name'), '!'); // saving gives the problems again
    await waitFor(() => expect(screen.getByRole('button', { name: 'Run' })).toBeEnabled(), { timeout: 3000 });
    await user.click(document.body);
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(await screen.findByRole('region', { name: 'Run' })).toBeInTheDocument();
    expect(bridge.workflows.update).toHaveBeenCalled(); // saved before running
    await user.click(await screen.findByRole('button', { name: 'Stop' }));
    expect(bridge.runs.cancel).toHaveBeenCalledWith(bridge.state.runs[0].id);
    expect(await within(screen.getByRole('region', { name: 'Run' })).findByText('Stopped')).toBeInTheDocument();
  });

  it('creates a workflow and adds connected steps', async () => {
    const bridge = await start({ ...DATA, workflows: [] });
    await user.click(await screen.findByRole('button', { name: 'Create a workflow' }));
    await user.type(screen.getByLabelText('Name'), 'Checkout');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Create workflow' }));
    expect(await screen.findByLabelText('Workflow name')).toHaveValue('Checkout');

    await user.click(palette().getByRole('button', { name: 'Request' }));
    await user.selectOptions(settings().getByLabelText('Request'), 'POST Log in');
    await user.click(palette().getByRole('button', { name: 'Extract' }));
    expect(settings().getByLabelText('Response of')).toHaveTextContent('Log in');
    await user.type(settings().getByLabelText('Variable name'), 'token');

    await waitFor(() => expect(saved(bridge).nodes?.[1]?.config.variables[0].name).toBe('token'));
    const { nodes, edges } = saved(bridge);
    expect(nodes[0].config).toEqual({ type: 'HTTP_REQUEST', requestId: 'login' });
    expect(edges).toEqual([{ source: nodes[0].id, target: nodes[1].id, branch: null }]);
  });

  it('edits checks, conditions and numbers', async () => {
    const bridge = await start(DATA);
    await openFlow();
    await user.click(palette().getByRole('button', { name: 'Check' }));
    await user.click(settings().getByRole('button', { name: 'Add check' }));
    const second = within(settings().getByRole('group', { name: 'Check 2' }));
    await user.selectOptions(second.getByLabelText('Part of the response'), 'Header');
    await user.type(second.getByLabelText('Header name'), 'ETag');
    await user.click(settings().getByRole('button', { name: 'Remove check 1' }));
    await user.click(palette().getByRole('button', { name: 'Wait' }));
    await user.clear(settings().getByLabelText('Wait (ms)'));
    await user.type(settings().getByLabelText('Wait (ms)'), '2x50');

    await waitFor(() =>
      expect(saved(bridge).nodes.map(({ config }) => config).slice(1)).toEqual([
        { type: 'ASSERTION', from: '', checks: [{ source: 'HEADER', path: 'ETag', operator: 'EXISTS', expected: '' }] },
        { type: 'DELAY', milliseconds: 250 },
      ]),
    );
  });

  it('adds steps with the number keys, but not while typing', async () => {
    const bridge = await start(DATA);
    await openFlow();
    await user.keyboard('5');
    await waitFor(() => expect(saved(bridge).nodes[1]?.config.type).toBe('DELAY'));
    await user.type(settings().getByLabelText('Name'), '123');
    await waitFor(() => expect(saved(bridge).nodes[1].name).toBe('123'));
    expect(saved(bridge).nodes).toHaveLength(2);

    await user.keyboard('{Escape}3');
    await waitFor(() => expect(saved(bridge).nodes[2]?.config.type).toBe('ASSERTION'));
    expect(saved(bridge).edges).toHaveLength(1); // after the step that was being edited
  });

  it('deletes a step and undoes it, but leaves undo in text fields alone', async () => {
    const bridge = await start(DATA);
    await openFlow();
    await user.click(palette().getByRole('button', { name: 'Wait' }));
    await user.click(settings().getByRole('button', { name: 'Delete step' }));
    expect(screen.queryByRole('complementary', { name: 'Step settings' })).not.toBeInTheDocument();

    await user.click(screen.getByLabelText('Workflow name'));
    await user.keyboard('{Control>}z{/Control}');
    await waitFor(() => expect(saved(bridge).nodes).toHaveLength(1));
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(saved(bridge).nodes).toHaveLength(2));
  });

  it('says what is missing, and what could not be saved', async () => {
    const bridge = await start(DATA);
    await openFlow();
    bridge.workflows.update.mockResolvedValueOnce({
      ok: true,
      data: { ...saved(bridge), problems: [{ nodeId: 'a', message: 'Choose a request.' }] },
    });
    await user.type(screen.getByLabelText('Workflow name'), '!');
    expect(await screen.findByText(/1 step needs attention/)).toBeInTheDocument();

    bridge.workflows.update.mockResolvedValueOnce(fail('The request is not valid.', { name: 'Enter a workflow name.' }));
    await user.clear(screen.getByLabelText('Workflow name'));
    expect(await screen.findByText(/Not saved\. Enter a workflow name\./)).toBeInTheDocument();
    await user.type(screen.getByLabelText('Workflow name'), 'Fixed');
    await waitFor(() => expect(saved(bridge).name).toBe('Fixed'));
    expect(screen.getByRole('button', { name: 'Fixed' })).toBeInTheDocument();
  });

  it('saves the last change before the window closes, and asks only if that fails', async () => {
    const bridge = await start(DATA);
    const close = vi.spyOn(window, 'close').mockImplementation(() => {});
    const closeWindow = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    await openFlow();
    expect(closeWindow()).toBe(true);

    await user.type(screen.getByLabelText('Workflow name'), ' 2');
    expect(closeWindow()).toBe(false);
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(saved(bridge).name).toBe('Order flow 2');
    expect(closeWindow()).toBe(true);

    bridge.workflows.update.mockResolvedValue(fail('The backend is not running.'));
    await user.type(screen.getByLabelText('Workflow name'), '3');
    expect(closeWindow()).toBe(false);
    await user.click(await screen.findByRole('button', { name: 'Close anyway' }));
    expect(close).toHaveBeenCalledTimes(2);
    expect(closeWindow()).toBe(true);
  });

  it('deletes a workflow after asking', async () => {
    const bridge = await start(DATA);
    await openFlow();
    await user.click(screen.getByRole('button', { name: 'Options for Order flow' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    await user.click(await screen.findByRole('button', { name: 'Delete workflow' }));
    await waitFor(() => expect(bridge.state.workflows).toEqual([]));
    expect(screen.queryByLabelText('Workflow name')).not.toBeInTheDocument();
  });
});
