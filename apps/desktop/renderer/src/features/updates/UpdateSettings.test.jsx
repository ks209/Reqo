import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '@/App';
import { installWorkspaceBridge, SHOP } from '@/test/fakeBridge';

describe('Updates', () => {
  beforeEach(() => localStorage.clear());

  it('tells of a newer version, opens its page, and can stop asking', async () => {
    const user = userEvent.setup();
    const bridge = installWorkspaceBridge({ projects: [SHOP] });
    bridge.updates.state.mockResolvedValue({
      enabled: true,
      packaged: true,
      current: '0.1.0',
      latest: { version: '0.2.0', url: 'https://github.com/ks209/Reqo/releases/tag/app-v0.2.0' },
    });
    render(<App />);

    await user.click(await screen.findByRole('button', { name: 'v0.2.0 is out' }));
    expect(bridge.updates.open).toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Settings' }));
    expect(await screen.findByText(/This is version 0.1.0./)).toBeInTheDocument();
    expect(screen.getByText('Version 0.2.0 is out.', { exact: false })).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: /Tell me when a new version is out/ }));
    expect(bridge.updates.setEnabled).toHaveBeenCalledWith(false);
  });
});
