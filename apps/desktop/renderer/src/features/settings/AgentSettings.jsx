import { Bot } from 'lucide-react';
import { useEffect, useState } from 'react';
import { CopyButton } from '@/components/CopyButton';
import { AGENT_CHANGED } from '@/services/agent';
import { api } from '@/services/api';

/** Command lines quote a path with spaces. JSON escapes the backslashes of Windows paths. */
const claudeCodeCommand = (serverPath) => `claude mcp add reqo -- node "${serverPath}"`;
const desktopConfig = (serverPath) =>
  JSON.stringify({ mcpServers: { reqo: { command: 'node', args: [serverPath] } } }, null, 2);

/** Whether AI assistants such as Claude may use Reqo, and how to connect them. */
export function AgentSettings() {
  const [state, setState] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    api.agent.state().then(setState, (cause) => setError(cause.message));
  }, []);

  const toggle = async (enabled) => {
    setError(null);
    const before = state;
    setState({ ...state, enabled }); // at once, and back if it fails
    try {
      setState(await api.agent.setEnabled(enabled));
      window.dispatchEvent(new Event(AGENT_CHANGED));
    } catch (cause) {
      setState(before);
      setError(cause.message);
    }
  };

  if (!state) return error ? <p className="text-destructive">{error}</p> : null;
  return (
    <section aria-labelledby="agent-heading">
      <h2 id="agent-heading" className="mb-2 flex items-center gap-2 font-medium">
        <Bot className="size-4 text-primary" aria-hidden="true" />
        AI assistants
      </h2>
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          className="mt-1 accent-primary"
          checked={state.enabled}
          onChange={(event) => toggle(event.target.checked)}
        />
        <span>
          Let AI assistants use Reqo
          <span className="block text-muted-foreground">
            Claude can then read and change your projects, send requests, run workflows and read captured calls, while
            Reqo is open. It can set variables, but never sees their values or your credentials. Deleting projects, collections and History is
            left to you.
          </span>
        </span>
      </label>
      {error && <p className="mt-2 text-destructive">{error}</p>}
      {state.enabled && (
        <div className="mt-4 space-y-4">
          <Snippet
            title="Claude Code"
            hint="Run this once in a terminal."
            text={claudeCodeCommand(state.serverPath)}
            name="the Claude Code command"
          />
          <Snippet
            title="Claude Desktop"
            hint="In Claude Desktop, open Settings, Developer, Edit Config, and add this to the file. Then restart Claude."
            text={desktopConfig(state.serverPath)}
            name="the Claude Desktop settings"
          />
          <p className="text-muted-foreground">Both need Node.js 20 or newer. Then ask Claude, for example, to list your Reqo projects.</p>
        </div>
      )}
    </section>
  );
}

function Snippet({ title, hint, text, name }) {
  return (
    <div>
      <div className="flex items-center justify-between">
        <h3 className="font-medium">{title}</h3>
        <CopyButton text={text} name={name} />
      </div>
      <p className="mb-1.5 text-muted-foreground">{hint}</p>
      <pre className="overflow-x-auto rounded-md border bg-muted/40 p-2 font-mono text-xs break-all whitespace-pre-wrap select-all">{text}</pre>
    </div>
  );
}
