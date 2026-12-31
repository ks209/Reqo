import { Page } from '@/layouts/AppShell';
import { UpdateSettings } from '@/features/updates/UpdateSettings';
import { AgentSettings } from './AgentSettings';

const THEMES = [
  ['system', 'Same as Windows'],
  ['light', 'Light'],
  ['dark', 'Dark'],
];

const SHORTCUTS = [
  ['New request', 'Ctrl+T'],
  ['Close request', 'Ctrl+W'],
  ['Next open request', 'Ctrl+Tab'],
  ['Send', 'Ctrl+Enter'],
  ['Save', 'Ctrl+S'],
  ['Go to the URL', 'Ctrl+L'],
  ['Go to a request, workflow or section', 'Ctrl+P'],
  ['Switch section', 'Ctrl+1 to 8'],
  ['Add a workflow step', '1 to 7'],
  ['Undo and redo in a workflow', 'Ctrl+Z, Ctrl+Y'],
  ['Run a workflow', 'Ctrl+Enter'],
  ['Start or stop a mock server', 'Ctrl+Enter'],
  ['Clear the captured calls, or a mock’s requests', 'Ctrl+K'],
];

export function SettingsPage({ theme, onThemeChange }) {
  return (
    <Page title="Settings">
      <div className="max-w-xl space-y-8 overflow-y-auto p-6">
        <fieldset>
          <legend className="mb-2 font-medium">Theme</legend>
          <div className="space-y-2">
            {THEMES.map(([value, label]) => (
              <label key={value} className="flex items-center gap-2">
                <input
                  type="radio"
                  name="theme"
                  className="accent-primary"
                  checked={theme === value}
                  onChange={() => onThemeChange(value)}
                />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        <AgentSettings />
        <UpdateSettings />
        <section>
          <h2 className="mb-2 font-medium">Keyboard shortcuts</h2>
          <dl className="space-y-1.5">
            {SHORTCUTS.map(([action, keys]) => (
              <div key={action} className="flex justify-between">
                <dt className="text-muted-foreground">{action}</dt>
                <dd className="font-mono text-xs">{keys}</dd>
              </div>
            ))}
          </dl>
        </section>
      </div>
    </Page>
  );
}
