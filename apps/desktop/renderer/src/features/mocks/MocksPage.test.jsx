import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '@/App';
import { fail, installWorkspaceBridge, SHOP } from '@/test/fakeBridge';

const MOCK = {
  id: 'm1',
  projectId: 'shop',
  name: 'Shop API',
  port: 4010,
  running: false,
  scenarioId: null,
  definition: {
    routes: [
      {
        id: 'r1',
        method: 'GET',
        path: '/health',
        response: { status: 200, headers: [], body: '{"up":true}', delayMs: 0 },
        variants: [],
      },
    ],
    resources: [{ id: 'u', path: '/users', idField: 'id', seed: '[]' }],
    scenarios: [{ id: 's1', name: 'Server down' }],
    cors: false,
  },
};

describe('Mock Servers page', () => {
  let user;
  beforeEach(() => {
    user = userEvent.setup();
  });

  const start = async (data = {}) => {
    const bridge = installWorkspaceBridge({ projects: [SHOP], mocks: [structuredClone(MOCK)], ...data });
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Mock Servers' }));
    await screen.findByRole('navigation', { name: 'Mock servers' }, { timeout: 5000 });
    return bridge;
  };
  const openShop = async () => user.click(await screen.findByRole('button', { name: /^(?!Options).*Shop API/ }));

  it('creates a mock from the example, and opens it', async () => {
    const bridge = await start({ mocks: [] });
    await user.click(await screen.findByRole('button', { name: 'Create a mock server' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByLabelText('Port')).toHaveValue('4010');
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));

    await waitFor(() => expect(bridge.state.mocks).toHaveLength(1));
    const [created] = bridge.state.mocks;
    expect(created.definition.resources.map(({ path }) => path)).toEqual(['/users']);
    expect(created.definition.scenarios.map(({ name }) => name)).toEqual(['Server down']);
    expect(await screen.findByLabelText('Mock name')).toHaveValue('Mock API');
  });

  it('saves changes as they are made, and starts with what is saved', async () => {
    const bridge = await start();
    await openShop();
    const status = await screen.findByLabelText('Status');
    await user.clear(status);
    await user.type(status, '201');
    await user.click(screen.getByRole('button', { name: /Start/ }));

    await waitFor(() => expect(bridge.mocks.start).toHaveBeenCalledWith('m1'));
    expect(bridge.state.mocks[0].definition.routes[0].response.status).toBe(201);
    expect(bridge.mocks.update.mock.invocationCallOrder.at(-1)).toBeLessThan(bridge.mocks.start.mock.invocationCallOrder[0]);
    expect(await screen.findByRole('button', { name: /Stop/ })).toBeInTheDocument();
    expect(await screen.findByText('Nothing has called it yet.')).toBeInTheDocument();
  });

  it('answers differently in a scenario, and switches the scenario', async () => {
    const bridge = await start();
    await openShop();
    await user.click(await screen.findByRole('tab', { name: 'Server down' }));
    await user.click(screen.getByRole('button', { name: 'Answer differently' }));
    await waitFor(() => expect(bridge.state.mocks[0].definition.routes[0].variants).toEqual([
      expect.objectContaining({ scenarioId: 's1', response: expect.objectContaining({ status: 500 }) }),
    ]));

    await user.selectOptions(screen.getByLabelText('Scenario'), 's1');
    expect(bridge.mocks.scenario).toHaveBeenCalledWith('m1', 's1');
  });

  it('adds routes and resources, and says why a change is not saved', async () => {
    const bridge = await start();
    await openShop();
    bridge.mocks.update.mockResolvedValueOnce(fail('The request is not valid.', { 'definition.routes[1].path': 'Start the path with /, without a query.' }));
    await user.click(await screen.findByRole('button', { name: 'Add route' }));
    expect(await screen.findByText(/Not saved: Start the path with \//)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Add resource' }));
    await waitFor(() => expect(bridge.state.mocks[0].definition.resources.map(({ path }) => path)).toEqual(['/users', '/items']));
    expect(bridge.state.mocks[0].definition.routes).toHaveLength(2);
    expect(screen.getByLabelText('Resource path')).toHaveValue('/items');
  });

  it('shows the requests that reached it', async () => {
    const bridge = await start();
    bridge.state.mocks[0].running = true;
    bridge.state.mockLog = [
      { id: 1, at: '2026-12-21T10:00:00Z', method: 'GET', path: '/health', status: 200, durationMs: 3, matched: 'GET /health', requestHeaders: [], requestBody: '', responseBody: '{"up":true}' },
    ];
    await openShop();
    const log = await screen.findByRole('region', { name: 'Requests' });
    await user.click(await within(log).findByRole('button', { name: /\/health/ }));
    expect(within(log).getByText('{"up":true}')).toBeInTheDocument();
  });
});
