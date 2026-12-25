import { History, RefreshCw, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Group, Panel, Separator, useDefaultLayout } from 'react-resizable-panels';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DiffView } from '@/components/DiffView';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { BackendNotice } from '@/features/backend/BackendNotice';
import { METHOD_COLORS, SHORT_METHODS } from '@/features/requests/definition';
import { ResponsePanel, statusColor } from '@/features/requests/ResponsePanel';
import { IteratedRunView, ReportButton } from '@/features/runs/IteratedRunView';
import { StatusIcon } from '@/features/runs/RunView';
import { formatDuration, formatWhen } from '@/features/runs/runFormat';
import { useStoredState } from '@/hooks/useStoredState';
import { cn } from '@/lib/utils';
import { api } from '@/services/api';
import { useWorkspaceChanges } from '@/services/workspaceChanges';

const KINDS = [
  ['requests', 'Sent requests'],
  ['runs', 'Workflow runs'],
];

/**
 * What was sent from the API client, and how workflows ran.
 *
 * @param project       the project chosen in the app, or null
 * @param onOpenRequest opens a request in the API client
 */
export function HistoryPage({ backendStatus, project, onOpenRequest }) {
  const [storedKind, setKind] = useStoredState('reqo.history-kind');
  const kind = storedKind === 'runs' ? 'runs' : 'requests';
  const ready = backendStatus.state === 'ready';

  return (
    <div className="flex min-h-0 flex-1 flex-col pt-2 pr-2">
      <section aria-label="History" className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border bg-background">
        {backendStatus.state === 'failed' && <BackendNotice status={backendStatus} />}
        <div className="flex h-12 shrink-0 items-center gap-1 border-b px-3">
          <History className="mr-1 size-4 text-muted-foreground" />
          <div role="tablist" aria-label="What to show" className="flex items-center gap-1">
            {KINDS.map(([id, title]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={kind === id}
                onClick={() => setKind(id)}
                className="h-8 rounded-md px-3 text-muted-foreground hover:bg-accent aria-selected:bg-accent aria-selected:font-medium aria-selected:text-foreground"
              >
                {title}
              </button>
            ))}
          </div>
        </div>
        {kind === 'requests' ? (
          <SentRequests ready={ready} project={project} onOpenRequest={onOpenRequest} />
        ) : project ? (
          <Runs key={project.id} ready={ready} project={project} />
        ) : (
          <p className="p-6 text-muted-foreground">Create a project to build and run workflows.</p>
        )}
      </section>
    </div>
  );
}

// --- sent requests

const OUTCOMES = {
  all: () => true,
  ok: (entry) => entry.status !== null && entry.status < 400,
  errors: (entry) => entry.status === null || entry.status >= 400,
};

function SentRequests({ ready, project, onOpenRequest }) {
  const [entries, setEntries] = useState(null);
  const [error, setError] = useState(null);
  const { revision } = useWorkspaceChanges();
  const [query, setQuery] = useState('');
  const [outcome, setOutcome] = useState('all');
  const [storedScope, setScope] = useStoredState('reqo.history-scope');
  const scope = storedScope === 'all' || !project ? 'all' : 'project';
  const [selectedId, setSelectedId] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const layout = useDefaultLayout({ id: 'reqo.history', storage: localStorage });

  const load = useCallback(async () => {
    try {
      setEntries(await api.history.list());
      setError(null);
    } catch (cause) {
      setError(cause.message);
    }
  }, []);
  useEffect(() => {
    if (ready) load();
  }, [ready, load, revision]);

  const shown = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return (entries ?? []).filter((entry) => {
      // Requests sent without a project belong to none, so they show with every one.
      if (scope === 'project' && entry.projectId !== null && entry.projectId !== project?.id) return false;
      if (!OUTCOMES[outcome](entry)) return false;
      const text = `${entry.method} ${entry.status ?? 'failed'} ${entry.url} ${entry.name}`.toLowerCase();
      return words.every((word) => text.includes(word));
    });
  }, [entries, query, outcome, scope, project]);
  const selected = shown.find(({ id }) => id === selectedId) ?? null;

  const remove = async (id) => {
    await api.history.delete(id);
    setEntries((list) => list.filter((entry) => entry.id !== id));
    setSelectedId(null);
  };

  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-2">
        <Input
          aria-label="Search sent requests"
          className="w-64"
          placeholder="Search, such as post 404 orders"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <Select aria-label="Outcome" className="w-36" value={outcome} onChange={(event) => setOutcome(event.target.value)}>
          <option value="all">Every outcome</option>
          <option value="ok">Succeeded</option>
          <option value="errors">Failed or 4xx/5xx</option>
        </Select>
        {project && (
          <Select aria-label="Requests of" className="w-44" value={scope} onChange={(event) => setScope(event.target.value === 'all' ? 'all' : null)}>
            <option value="project">{project.name}</option>
            <option value="all">Every project</option>
          </Select>
        )}
        <span className="flex-1" />
        <Button variant="ghost" size="icon" title="Refresh" aria-label="Refresh" onClick={load}>
          <RefreshCw />
        </Button>
        <Button variant="outline" disabled={!entries?.length} onClick={() => setConfirming(true)}>
          <Trash2 /> Clear history
        </Button>
      </div>
      {error && (
        <p role="alert" className="shrink-0 border-b bg-muted px-4 py-2 text-destructive">
          {error}
        </p>
      )}
      {entries && entries.length === 0 ? (
        <Empty>Requests you send from the API client show up here, with their responses. The latest 500 are kept.</Empty>
      ) : (
        entries && (
          <Group orientation="horizontal" className="min-h-0 flex-1" {...layout}>
            <Panel id="list" defaultSize="38" minSize={280} className="flex flex-col">
              {shown.length === 0 && <p className="p-4 text-muted-foreground">Nothing matches.</p>}
              <ul aria-label="Sent requests" className="min-h-0 flex-1 overflow-auto p-1">
                {shown.map((entry) => (
                  <li key={entry.id}>
                    <SentRow entry={entry} active={entry.id === selectedId} onSelect={() => setSelectedId(entry.id)} />
                  </li>
                ))}
              </ul>
              {shown.length > 0 && (
                <p className="shrink-0 border-t px-3 py-1.5 text-xs text-muted-foreground tabular-nums">
                  {shown.length.toLocaleString()} of {entries.length.toLocaleString()} requests
                </p>
              )}
            </Panel>
            <Separator
              aria-label="Resize the list"
              className="w-px bg-border outline-none hover:bg-ring/60 focus-visible:bg-ring data-[separator=active]:bg-ring"
            />
            <Panel id="details" minSize={360}>
              {selected ? (
                <SentDetails
                  key={selected.id}
                  summary={selected}
                  others={entries}
                  onOpenRequest={onOpenRequest}
                  onDelete={() => remove(selected.id)}
                />
              ) : (
                <p className="p-4 text-muted-foreground">Choose a request to see what was sent and what came back.</p>
              )}
            </Panel>
          </Group>
        )
      )}
      {confirming && (
        <ConfirmDialog
          title="Clear the history?"
          description="Every sent request and its response is deleted from the history. Saved requests stay."
          confirmLabel="Clear history"
          onConfirm={async () => {
            await api.history.clear();
            setEntries([]);
            setSelectedId(null);
          }}
          onClose={() => setConfirming(false)}
        />
      )}
    </>
  );
}

function SentRow({ entry, active, onSelect }) {
  const { method, url, status, name, durationMs, sentAt } = entry;
  const { host, path } = splitUrl(url);
  return (
    <button
      type="button"
      aria-current={active ? 'true' : undefined}
      title={url}
      onClick={onSelect}
      className={cn('flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-accent', active && 'bg-accent')}
    >
      <span className={cn('w-10 shrink-0 font-mono text-[11px] font-semibold', METHOD_COLORS[method])}>{SHORT_METHODS[method] ?? method}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate">{name || path}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {name ? `${host}${path}` : host} · {formatWhen(sentAt)}
        </span>
      </span>
      <span className="shrink-0 text-right text-xs tabular-nums">
        <span className={cn('rounded px-1.5 py-0.5 font-semibold', status === null ? 'bg-destructive/12 text-destructive' : statusColor(status))}>
          {status ?? 'Failed'}
        </span>
        {durationMs != null && <span className="mt-0.5 block text-muted-foreground">{formatDuration(durationMs)}</span>}
      </span>
    </button>
  );
}

/** `others` are all entries, offered to compare with: those to the same address first. */
function SentDetails({ summary, others, onOpenRequest, onDelete }) {
  const [entry, setEntry] = useState(null);
  const [error, setError] = useState(null);
  const [compareId, setCompareId] = useState('');
  const [compared, setCompared] = useState(null);
  const choices = useMemo(() => {
    const rest = others.filter(({ id }) => id !== summary.id);
    const same = (other) => other.method === summary.method && other.url === summary.url;
    return [...rest.filter(same), ...rest.filter((other) => !same(other))].slice(0, 200);
  }, [others, summary]);
  useEffect(() => {
    if (!compareId) return undefined;
    let current = true;
    setCompared(null);
    api.history.get(compareId).then(
      (loaded) => current && setCompared(loaded),
      (cause) => current && setError(cause.message),
    );
    return () => {
      current = false;
    };
  }, [compareId]);
  useEffect(() => {
    let current = true;
    api.history.get(summary.id).then(
      (loaded) => current && setEntry(loaded),
      (cause) => current && setError(cause.message),
    );
    return () => {
      current = false;
    };
  }, [summary.id]);

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-start gap-3 border-b py-2 pr-3 pl-4">
        <div className="min-w-0 flex-1">
          {summary.name && <p className="truncate font-medium">{summary.name}</p>}
          <p className="max-h-24 overflow-auto py-1 font-mono text-xs break-all select-text">
            <span className={cn('mr-2 font-semibold', METHOD_COLORS[summary.method])}>{summary.method}</span>
            {summary.url}
          </p>
          <p className="text-xs text-muted-foreground" title={new Date(summary.sentAt).toString()}>
            Sent {formatWhen(summary.sentAt)}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {choices.length > 0 && (
            <Select aria-label="Compare with" className="w-44" value={compareId} onChange={(event) => setCompareId(event.target.value)}>
              <option value="">Compare with…</option>
              {choices.map((other) => (
                <option key={other.id} value={other.id}>
                  {other.status ?? 'Failed'} · {formatWhen(other.sentAt)}
                  {other.url === summary.url ? '' : ` · ${other.name || other.url}`}
                </option>
              ))}
            </Select>
          )}
          <Button variant="ghost" size="icon" title="Delete from the history" aria-label="Delete from the history" onClick={onDelete}>
            <Trash2 />
          </Button>
          <Button
            disabled={!entry}
            title="Edit it or send it again, with the variables as they are now"
            onClick={() => onOpenRequest({ definition: entry.definition, notes: [] })}
          >
            Open in API client
          </Button>
        </div>
      </div>
      <div className="min-h-0 flex-1">
        {error && (
          <p role="alert" className="p-4 text-destructive">
            {error}
          </p>
        )}
        {entry && compareId && compared && <Comparison one={entry} other={compared} />}
        {entry && !compareId && <ResponsePanel result={entry.result} />}
      </div>
    </div>
  );
}

/** Two sent requests' responses, the older on the left. */
function Comparison({ one, other }) {
  const [before, after] = new Date(one.sentAt) <= new Date(other.sentAt) ? [one, other] : [other, one];
  const side = (entry) => ({
    label: `${entry.result.response?.status ?? 'Failed'}, ${formatWhen(entry.sentAt)}`,
    text: entry.result.response?.body ?? entry.result.error?.message ?? '',
  });
  return <DiffView before={side(before)} after={side(after)} />;
}

// --- workflow runs

function Runs({ ready, project }) {
  const [runs, setRuns] = useState(null);
  const [error, setError] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [run, setRun] = useState(null);
  const [workflow, setWorkflow] = useState('');
  const [confirming, setConfirming] = useState(false);
  const layout = useDefaultLayout({ id: 'reqo.history-runs', storage: localStorage });

  const load = useCallback(async () => {
    try {
      setRuns(await api.runs.list(project.id));
      setError(null);
    } catch (cause) {
      setError(cause.message);
    }
  }, [project.id]);
  const { revision } = useWorkspaceChanges();
  useEffect(() => {
    if (ready) load();
  }, [ready, load, revision]);

  // The chosen run, followed while it goes on.
  useEffect(() => {
    if (!selectedId) return undefined;
    let current = true;
    let timer = null;
    const fetchRun = async () => {
      try {
        const loaded = await api.runs.get(selectedId);
        if (!current) return;
        setRun(loaded);
        if (loaded.status === 'RUNNING') timer = setTimeout(fetchRun, 500);
        else setRuns((list) => list?.map((summary) => (summary.id === loaded.id ? { ...summary, ...summaryOf(loaded) } : summary)));
      } catch (cause) {
        if (current) setError(cause.message);
      }
    };
    setRun(null);
    fetchRun();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [selectedId]);

  const workflows = useMemo(
    () => [...new Map((runs ?? []).map((summary) => [summary.workflowId, summary.workflowName])).entries()],
    [runs],
  );
  const shown = (runs ?? []).filter((summary) => !workflow || summary.workflowId === workflow);

  const runAgain = async () => {
    setError(null);
    try {
      const started = await api.runs.start(run.workflowId, run.environmentId);
      await load();
      setSelectedId(started.id);
    } catch (cause) {
      setError(cause.message);
    }
  };
  const remove = async () => {
    try {
      await api.runs.delete(run.id);
      setRuns((list) => list.filter((summary) => summary.id !== run.id));
      setSelectedId(null);
      setRun(null);
    } catch (cause) {
      setError(cause.message);
    }
  };

  return (
    <>
      <div className="flex shrink-0 items-center gap-2 border-b px-3 py-2">
        {workflows.length > 1 && (
          <Select aria-label="Workflow" className="w-56" value={workflow} onChange={(event) => setWorkflow(event.target.value)}>
            <option value="">Every workflow</option>
            {workflows.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </Select>
        )}
        <span className="text-muted-foreground">in {project.name}</span>
        <span className="flex-1" />
        <Button variant="ghost" size="icon" title="Refresh" aria-label="Refresh" onClick={load}>
          <RefreshCw />
        </Button>
        <Button variant="outline" disabled={!runs?.some(({ status }) => status !== 'RUNNING')} onClick={() => setConfirming(true)}>
          <Trash2 /> Clear runs
        </Button>
      </div>
      {error && (
        <p role="alert" className="shrink-0 border-b bg-muted px-4 py-2 text-destructive">
          {error}
        </p>
      )}
      {runs && runs.length === 0 ? (
        <Empty>Runs of this project's workflows show up here. Run a workflow from its editor, with Run or Ctrl+Enter.</Empty>
      ) : (
        runs && (
          <Group orientation="horizontal" className="min-h-0 flex-1" {...layout}>
            <Panel id="list" defaultSize="30" minSize={260} className="flex flex-col">
              <ul aria-label="Runs" className="min-h-0 flex-1 overflow-auto p-1">
                {shown.map((summary) => (
                  <li key={summary.id}>
                    <RunRow summary={summary} active={summary.id === selectedId} onSelect={() => setSelectedId(summary.id)} />
                  </li>
                ))}
              </ul>
            </Panel>
            <Separator
              aria-label="Resize the list"
              className="w-px bg-border outline-none hover:bg-ring/60 focus-visible:bg-ring data-[separator=active]:bg-ring"
            />
            <Panel id="run" minSize={420} className="flex flex-col">
              {run ? (
                <>
                  <div className="flex shrink-0 items-center gap-3 border-b py-2 pr-3 pl-4">
                    <StatusIcon status={run.status} withLabel />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{run.workflowName}</p>
                      <p className={cn('truncate text-xs', run.message ? 'text-destructive' : 'text-muted-foreground')} title={run.message ?? undefined}>
                        {run.message ?? `Started ${formatWhen(run.startedAt)}`}
                      </p>
                    </div>
                    <ReportButton run={run} onError={setError} />
                    <Button variant="ghost" size="icon" title="Delete the run" aria-label="Delete the run" disabled={run.status === 'RUNNING'} onClick={remove}>
                      <Trash2 />
                    </Button>
                    {run.status === 'RUNNING' ? (
                      <Button variant="outline" onClick={() => api.runs.cancel(run.id).catch((cause) => setError(cause.message))}>
                        Stop
                      </Button>
                    ) : (
                      <Button variant="outline" title="Run the workflow as it is now, with the same environment" onClick={runAgain}>
                        Run again
                      </Button>
                    )}
                  </div>
                  <div className="min-h-0 flex-1">
                    <IteratedRunView key={run.id} run={run} />
                  </div>
                </>
              ) : (
                <p className="p-4 text-muted-foreground">{selectedId ? 'Loading…' : 'Choose a run to see what each step did.'}</p>
              )}
            </Panel>
          </Group>
        )
      )}
      {confirming && (
        <ConfirmDialog
          title="Clear the runs?"
          description={`Every run of ${project.name}'s workflows that has ended is deleted. The workflows stay.`}
          confirmLabel="Clear runs"
          onConfirm={async () => {
            await api.runs.clear(project.id);
            setSelectedId(null);
            setRun(null);
            await load();
          }}
          onClose={() => setConfirming(false)}
        />
      )}
    </>
  );
}

function summaryOf(run) {
  const count = (status) => run.steps.filter((step) => step.status === status).length;
  return { status: run.status, message: run.message, stepsPassed: count('PASSED'), stepsFailed: count('FAILED'), finishedAt: run.finishedAt };
}

function RunRow({ summary, active, onSelect }) {
  const { workflowName, status, startedAt, finishedAt, stepsPassed, stepsTotal, message } = summary;
  const duration = finishedAt ? Date.parse(finishedAt) - Date.parse(startedAt) : null;
  return (
    <button
      type="button"
      aria-current={active ? 'true' : undefined}
      title={message ?? undefined}
      onClick={onSelect}
      className={cn('flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-accent', active && 'bg-accent')}
    >
      <StatusIcon status={status} />
      <span className="min-w-0 flex-1">
        <span className="block truncate">{workflowName}</span>
        <span className="block truncate text-xs text-muted-foreground">{formatWhen(startedAt)}</span>
      </span>
      <span className="shrink-0 text-right text-xs text-muted-foreground tabular-nums">
        <span className="block">
          {stepsPassed}/{stepsTotal} steps
        </span>
        {duration !== null && <span className="block">{formatDuration(duration)}</span>}
      </span>
    </button>
  );
}

function Empty({ children }) {
  return (
    <div className="grid flex-1 place-content-center p-8">
      <p className="max-w-96 text-center text-muted-foreground">{children}</p>
    </div>
  );
}

function splitUrl(text) {
  try {
    const { host, pathname, search } = new URL(text);
    return { host, path: pathname + search };
  } catch {
    return { host: '', path: text };
  }
}
