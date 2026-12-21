import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';

const READY = { state: 'ready', version: '0.1.0', error: null };

function project(name) {
  return { id: name, name, description: '', createdAt: '2026-01-02T03:04:05Z', updatedAt: '2026-01-02T03:04:05Z' };
}

/** Replaces the preload bridge. Returns it with `pushStatus`, which plays a status change from Electron. */
function installBridge({ status = READY, projects = [] } = {}) {
  const listeners = new Set();
  const empty = { list: vi.fn(async () => ({ ok: true, data: [] })) };
  const bridge = {
    appearance: { setTheme: vi.fn(async () => {}) },
    collections: empty,
    requests: empty,
    environments: empty,
    mocks: empty,
    backend: {
      getStatus: vi.fn(async () => status),
      restart: vi.fn(async () => {}),
      onStatusChange: vi.fn((listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      }),
    },
    projects: {
      list: vi.fn(async () => ({ ok: true, data: projects })),
      create: vi.fn(async (input) => ({ ok: true, data: project(input.name) })),
    },
  };
  window.reqo = bridge;
  return { ...bridge, pushStatus: (next) => act(() => listeners.forEach((listener) => listener(next))) };
}

describe('App', () => {
  let user;
  beforeEach(() => {
    user = userEvent.setup();
  });
  const openProjects = () => user.click(screen.getByRole('button', { name: 'Projects' }));

  it('lists existing projects once the backend is ready', async () => {
    const bridge = installBridge({ status: { state: 'starting', version: null, error: null }, projects: [project('Checkout')] });
    render(<App />);
    await openProjects();

    expect(await screen.findByText('Starting the local backend…')).toBeInTheDocument();
    expect(bridge.projects.list).not.toHaveBeenCalled();

    bridge.pushStatus(READY);
    expect(await screen.findByRole('cell', { name: 'Checkout' })).toBeInTheDocument();
    expect(screen.getByTestId('backend-state')).toHaveTextContent('Backend ready');
  });

  it('creates a project and shows it in the list', async () => {
    const bridge = installBridge();
    render(<App />);
    await openProjects();
    expect(await screen.findByText(/Create one to get started/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'New project' }));
    await user.type(screen.getByLabelText('Name'), 'Payments');
    await user.click(screen.getByRole('button', { name: 'Create project' }));

    expect(await screen.findByRole('cell', { name: 'Payments' })).toBeInTheDocument();
    expect(bridge.projects.create).toHaveBeenCalledWith({ name: 'Payments', description: '' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows validation errors beside the field and keeps the dialog open', async () => {
    const bridge = installBridge();
    bridge.projects.create.mockResolvedValue({
      ok: false,
      error: { code: 'VALIDATION_FAILED', message: 'The request is not valid.', fields: { name: 'Enter a project name.' } },
    });
    render(<App />);
    await openProjects();
    await screen.findByText(/Create one to get started/);

    await user.click(screen.getByRole('button', { name: 'New project' }));
    await user.click(screen.getByRole('button', { name: 'Create project' }));

    expect(await screen.findByText('Enter a project name.')).toBeInTheDocument();
    expect(screen.getByLabelText('Name')).toBeInvalid();
  });

  it('keeps typed text while the backend restarts', async () => {
    const bridge = installBridge();
    render(<App />);
    await openProjects();
    await screen.findByText(/Create one to get started/);
    await user.click(screen.getByRole('button', { name: 'New project' }));
    await user.type(screen.getByLabelText('Name'), 'Half typed');

    bridge.pushStatus({ state: 'starting', version: null, error: null });
    bridge.pushStatus(READY);

    expect(screen.getByLabelText('Name')).toHaveValue('Half typed');
    await waitFor(() => expect(bridge.projects.list).toHaveBeenCalledTimes(2));
  });

  it('explains a backend failure and offers a restart', async () => {
    const bridge = installBridge({ status: { state: 'failed', version: null, error: 'It broke.' } });
    render(<App />);
    await openProjects();

    expect(await screen.findByRole('alert')).toHaveTextContent('It broke.');
    await user.click(screen.getByRole('button', { name: 'Start it again' }));
    expect(bridge.backend.restart).toHaveBeenCalledOnce();
  });

  it('supports keyboard navigation between sections', async () => {
    installBridge();
    render(<App />);
    await openProjects();
    await screen.findByText(/Create one to get started/);

    await user.keyboard('{Control>}4{/Control}');
    expect(await screen.findByRole('navigation', { name: 'Mock servers' })).toBeInTheDocument();
  });
});
