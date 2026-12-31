import { Bot } from 'lucide-react';
import { useEffect, useState } from 'react';
import { UpdateLink } from '@/features/updates/UpdateSettings';
import { cn } from '@/lib/utils';
import { AGENT_CHANGED, describeOperation } from '@/services/agent';
import { useWorkspaceChanges } from '@/services/workspaceChanges';

const STATES = {
  ready: { label: 'Backend ready', dot: 'bg-success' },
  starting: { label: 'Backend starting', dot: 'bg-warning' },
  stopping: { label: 'Backend stopping', dot: 'bg-warning' },
  stopped: { label: 'Backend stopped', dot: 'bg-muted-foreground' },
  failed: { label: 'Backend failed', dot: 'bg-destructive' },
};

export function StatusBar({ status }) {
  const { label, dot } = STATES[status.state];
  return (
    <footer className="flex h-7 shrink-0 items-center justify-between gap-4 px-4 text-xs text-muted-foreground">
      <span data-testid="backend-state" className="flex items-center gap-2">
        <span className={cn('size-2 rounded-full', dot)} />
        {label}
      </span>
      <span className="flex min-w-0 items-center gap-4">
        <AgentStatus />
        <span className="hidden sm:inline">Ctrl+P to go anywhere</span>
        <UpdateLink />
        {status.version && <span className="tabular-nums">v{status.version}</span>}
      </span>
    </footer>
  );
}

/** Says when AI assistants may use Reqo, and for a moment what one changed. */
function AgentStatus() {
  const [enabled, setEnabled] = useState(false);
  const { revision, operation } = useWorkspaceChanges();
  const [recent, setRecent] = useState(null);

  useEffect(() => {
    const read = () =>
      window.reqo.agent
        ?.state()
        .then((state) => setEnabled(state.enabled))
        .catch(() => {});
    read();
    window.addEventListener(AGENT_CHANGED, read);
    return () => window.removeEventListener(AGENT_CHANGED, read);
  }, []);

  useEffect(() => {
    if (!revision) return undefined;
    setRecent(describeOperation(operation));
    const timer = setTimeout(() => setRecent(null), 5000);
    return () => clearTimeout(timer);
  }, [revision, operation]);

  if (!enabled && !recent) return null;
  return (
    <span role="status" className={cn('flex min-w-0 items-center gap-1.5', recent && 'text-primary')}>
      <Bot className="size-3.5 shrink-0" aria-hidden="true" />
      <span className="truncate">{recent ? `An assistant ${recent}` : 'AI assistants can use Reqo'}</span>
    </span>
  );
}
