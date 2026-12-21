import { Play, Plus, RotateCcw, Square, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { CodeEditor } from '@/components/CodeEditor';
import { CopyButton } from '@/components/CopyButton';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { createAutosave } from '@/features/workflows/autosave';
import { METHOD_COLORS, SHORT_METHODS } from '@/features/requests/definition';
import { statusColor } from '@/features/requests/ResponsePanel';
import { useShortcuts } from '@/hooks/useShortcuts';
import { cn } from '@/lib/utils';
import { api } from '@/services/api';
import { baseUrl, emptyAnswer, newId, newResource, newRoute } from './mockFrom';

const METHODS = ['ANY', 'GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
const POLL_MS = 1000;
const MAX_LOG = 200;
const PLACEHOLDERS = ['{{path.id}}', '{{query.page}}', '{{header.name}}', '{{body.field}}', '{{uuid}}', '{{now}}'];

/**
 * Edits a mock server, starts and stops it, and shows what reached it. Changes are saved as they are made, and a running
 * mock answers from them at once.
 *
 * @param saverRef set to the autosave, so that the page can save before it moves on
 * @param onChanged called with the summary when the name, port or running state changed
 */
export function MockEditor({ mock: loaded, active, saverRef, onChanged }) {
  const [mock, setMock] = useState(() => ({ name: loaded.name, port: String(loaded.port), definition: loaded.definition }));
  const [running, setRunning] = useState(loaded.running);
  const [scenarioId, setScenarioId] = useState(loaded.scenarioId);
  const [saveState, setSaveState] = useState({ state: 'saved' });
  const [port, setPort] = useState(loaded.port); // as saved
  const [actionError, setActionError] = useState(null);
  const [selected, setSelected] = useState(() => first(loaded.definition));
  const [log, setLog] = useState([]);
  const [items, setItems] = useState({});
  const changed = useRef(onChanged);
  useEffect(() => {
    changed.current = onChanged;
  });

  const autosave = useMemo(
    () =>
      createAutosave(
        (value) => api.mocks.update(loaded.id, { ...value, port: Number(value.port) }),
        (state, detail) => {
          if (state === 'saved') {
            setSaveState({ state });
            setRunning(detail.running);
            setPort(detail.port);
            changed.current({ id: detail.id, name: detail.name, port: detail.port, running: detail.running });
          } else if (state === 'failed') {
            setSaveState({ state, message: firstProblem(detail) });
          } else {
            setSaveState({ state });
          }
        },
      ),
    [loaded.id],
  );
  useEffect(() => {
    saverRef.current = autosave;
    return () => {
      autosave.flush();
      if (saverRef.current === autosave) saverRef.current = null;
    };
  }, [autosave, saverRef]);

  const change = (changes) => {
    setMock((now) => {
      const next = { ...now, ...(typeof changes === 'function' ? changes(now) : changes) };
      autosave.change(next);
      return next;
    });
  };
  const changeDefinition = (update) => change((now) => ({ definition: update(now.definition) }));

  // What reached it, and its resources' current items, while it runs and is shown.
  const lastId = useRef(0);
  useEffect(() => {
    if (!running || !active) return undefined;
    let stopped = false;
    let timer = null;
    const poll = async () => {
      try {
        const activity = await api.mocks.activity(loaded.id, lastId.current);
        if (stopped) return;
        if (activity.log.length > 0) {
          lastId.current = activity.log.at(-1).id;
          setLog((now) => [...activity.log.toReversed(), ...now].slice(0, MAX_LOG));
        }
        setItems(activity.items);
        if (!activity.running) setRunning(false);
      } catch {
        // Tried again shortly.
      }
      if (!stopped) timer = setTimeout(poll, POLL_MS);
    };
    poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [running, active, loaded.id]);

  const act = async (action) => {
    setActionError(null);
    try {
      return await action();
    } catch (cause) {
      setActionError(cause.message);
      return null;
    }
  };
  const toggle = () =>
    act(async () => {
      if (!running && !(await autosave.flush())) throw new Error('Fix the problem shown first. The mock starts from what is saved.');
      const result = running ? await api.mocks.stop(loaded.id) : await api.mocks.start(loaded.id);
      setRunning(result.running);
      if (!result.running) setItems({});
      changed.current({ id: result.id, name: result.name, port: result.port, running: result.running });
    });
  const chooseScenario = (value) =>
    act(async () => setScenarioId((await api.mocks.scenario(loaded.id, value || null)).scenarioId));
  const reset = () => act(() => api.mocks.reset(loaded.id));
  const clearLog = () =>
    act(async () => {
      await api.mocks.clearLog(loaded.id);
      setLog([]);
    });

  useShortcuts(useMemo(() => (active ? { enter: toggle, k: clearLog } : {}), [active, running])); // eslint-disable-line react-hooks/exhaustive-deps

  const { definition } = mock;
  const url = baseUrl(port);
  const route = definition.routes.find(({ id }) => id === selected);
  const resource = definition.resources.find(({ id }) => id === selected);

  const addRoute = () => {
    const created = newRoute();
    changeDefinition((now) => ({ ...now, routes: [...now.routes, created] }));
    setSelected(created.id);
  };
  const addResource = () => {
    const taken = new Set(definition.resources.map(({ path }) => path));
    let path = '/items';
    for (let number = 2; taken.has(path); number++) path = `/items${number}`;
    const created = newResource(path);
    changeDefinition((now) => ({ ...now, resources: [...now.resources, created] }));
    setSelected(created.id);
  };
  const addScenario = () =>
    changeDefinition((now) => ({
      ...now,
      scenarios: [...now.scenarios, { id: newId(), name: `Scenario ${now.scenarios.length + 1}` }],
    }));
  const remove = (list, id) => {
    changeDefinition((now) => {
      const next = { ...now, [list]: now[list].filter((item) => item.id !== id) };
      // A scenario's answers go with it.
      if (list === 'scenarios') next.routes = now.routes.map((r) => ({ ...r, variants: r.variants.filter((v) => v.scenarioId !== id) }));
      return next;
    });
    if (list === 'scenarios' && scenarioId === id) chooseScenario('');
  };
  const update = (list, id, changes) =>
    changeDefinition((now) => ({ ...now, [list]: now[list].map((item) => (item.id === id ? { ...item, ...changes } : item)) }));

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-12 shrink-0 items-center gap-2 border-b px-3">
        <Input aria-label="Mock name" className="w-48" value={mock.name} onChange={(event) => change({ name: event.target.value })} />
        <label className="flex items-center gap-1 text-muted-foreground">
          Port
          <Input
            aria-label="Port"
            className="w-20"
            inputMode="numeric"
            value={mock.port}
            onChange={(event) => change({ port: event.target.value.replace(/\D/g, '').slice(0, 5) })}
          />
        </label>
        <span className={cn('flex items-center gap-1 font-mono text-xs', running ? '' : 'text-muted-foreground')}>
          {url}
          <CopyButton text={url} name="the address" />
        </span>
        <span className="flex-1" />
        <SaveState state={saveState} />
        {definition.scenarios.length > 0 && (
          <Select aria-label="Scenario" className="w-40" value={scenarioId ?? ''} onChange={(event) => chooseScenario(event.target.value)}>
            <option value="">Usual answers</option>
            {definition.scenarios.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </Select>
        )}
        {definition.resources.length > 0 && (
          <Button variant="ghost" size="icon" title="Reset the resources to their starting items" aria-label="Reset resources" disabled={!running} onClick={reset}>
            <RotateCcw />
          </Button>
        )}
        <Button variant={running ? 'outline' : 'default'} title={`${running ? 'Stop' : 'Start'} (Ctrl+Enter)`} onClick={toggle}>
          {running ? <Square /> : <Play />}
          {running ? 'Stop' : 'Start'}
        </Button>
      </div>
      {actionError && (
        <p role="alert" className="border-b px-3 py-1.5 text-destructive">
          {actionError}
        </p>
      )}
      <div className="flex min-h-0 flex-1">
        <nav aria-label="Routes and resources" className="flex w-60 shrink-0 flex-col overflow-auto border-r py-1">
          <ListHeading title="Routes" add="Add route" onAdd={addRoute} />
          {definition.routes.map((item) => (
            <ListRow
              key={item.id}
              selected={item.id === selected}
              onSelect={() => setSelected(item.id)}
              onRemove={() => remove('routes', item.id)}
              label={`${item.method} ${item.path}`}
            >
              <span className={cn('w-9 shrink-0 font-mono text-[10px] font-semibold', METHOD_COLORS[item.method] ?? 'text-muted-foreground')}>
                {SHORT_METHODS[item.method] ?? item.method}
              </span>
              <span className="truncate font-mono text-xs">{item.path}</span>
            </ListRow>
          ))}
          <ListHeading title="Resources" add="Add resource" onAdd={addResource} />
          {definition.resources.map((item) => (
            <ListRow
              key={item.id}
              selected={item.id === selected}
              onSelect={() => setSelected(item.id)}
              onRemove={() => remove('resources', item.id)}
              label={item.path}
            >
              <span className="w-9 shrink-0 font-mono text-[10px] font-semibold text-muted-foreground">CRUD</span>
              <span className="truncate font-mono text-xs">{item.path}</span>
              {items[item.id] && <span className="ml-auto pl-1 text-xs text-muted-foreground">{items[item.id].length}</span>}
            </ListRow>
          ))}
          <ListHeading title="Scenarios" add="Add scenario" onAdd={addScenario} />
          {definition.scenarios.map((item) => (
            <div key={item.id} className="group flex h-8 items-center gap-1 pr-1 pl-3">
              <Input
                aria-label="Scenario name"
                className="h-7 flex-1 border-transparent bg-transparent px-1 hover:border-border"
                value={item.name}
                onChange={(event) => update('scenarios', item.id, { name: event.target.value })}
              />
              <RemoveButton label={`Remove ${item.name}`} onClick={() => remove('scenarios', item.id)} />
            </div>
          ))}
          <label className="mt-auto flex items-start gap-2 px-3 pt-3 pb-2 text-xs text-muted-foreground">
            <input
              type="checkbox"
              className="mt-0.5 accent-primary"
              checked={definition.cors}
              onChange={(event) => changeDefinition((now) => ({ ...now, cors: event.target.checked }))}
            />
            <span>Let web pages call it (CORS). Leave off if it holds real data.</span>
          </label>
        </nav>
        <div className="min-w-0 flex-1 overflow-auto">
          {route && (
            <RouteEditor
              key={route.id}
              route={route}
              scenarios={definition.scenarios}
              activeScenario={scenarioId}
              url={url}
              onChange={(changes) => update('routes', route.id, changes)}
            />
          )}
          {resource && (
            <ResourceEditor
              key={resource.id}
              resource={resource}
              items={items[resource.id]}
              url={url}
              onChange={(changes) => update('resources', resource.id, changes)}
            />
          )}
          {!route && !resource && (
            <div className="grid h-full place-content-center gap-2 p-6 text-center text-muted-foreground">
              <p className="max-w-96">
                A route answers one path the same way each time. A resource is a list that changes as it is called, like a
                real API, until you reset it.
              </p>
              <div className="flex justify-center gap-2">
                <Button variant="outline" onClick={addRoute}>
                  Add route
                </Button>
                <Button variant="outline" onClick={addResource}>
                  Add resource
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
      <RequestLog log={log} running={running} url={url} onClear={clearLog} />
    </div>
  );
}

function RouteEditor({ route, scenarios, activeScenario, url, onChange }) {
  const [shown, setShown] = useState(activeScenario && scenarios.some(({ id }) => id === activeScenario) ? activeScenario : '');
  const variant = route.variants.find(({ scenarioId }) => scenarioId === shown);
  const answer = shown ? variant?.response : route.response;
  const changeAnswer = (changes) => {
    if (!shown) onChange({ response: { ...route.response, ...changes } });
    else onChange({ variants: route.variants.map((v) => (v.scenarioId === shown ? { ...v, response: { ...v.response, ...changes } } : v)) });
  };
  const example = `${url}${route.path.replace(/:([^/]+)/g, '1').replace(/\*$/, 'any')}`;

  return (
    <div className="flex h-full flex-col gap-3 p-3">
      <div className="flex items-center gap-2">
        <Select aria-label="Method" className="w-28" value={route.method} onChange={(event) => onChange({ method: event.target.value })}>
          {METHODS.map((method) => (
            <option key={method} value={method}>
              {method}
            </option>
          ))}
        </Select>
        <Input
          aria-label="Path"
          className="flex-1 font-mono"
          placeholder="/users/:id"
          value={route.path}
          onChange={(event) => onChange({ path: event.target.value })}
        />
        <CopyButton text={example} name="the URL" />
      </div>
      {scenarios.length > 0 && (
        <div role="tablist" aria-label="Answer in" className="flex flex-wrap items-center gap-1 text-xs">
          {[{ id: '', name: 'Usual' }, ...scenarios].map(({ id, name }) => {
            const differs = id !== '' && route.variants.some(({ scenarioId }) => scenarioId === id);
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={shown === id}
                className={cn('rounded-md px-2 py-1 hover:bg-accent', shown === id && 'bg-accent font-medium')}
                onClick={() => setShown(id)}
              >
                {name}
                {differs && <span className="ml-1 text-warning">•</span>}
              </button>
            );
          })}
        </div>
      )}
      {answer ? (
        <>
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-1 text-muted-foreground">
              Status
              <Input
                aria-label="Status"
                className="w-16"
                inputMode="numeric"
                value={answer.status}
                onChange={(event) => changeAnswer({ status: Number(event.target.value.replace(/\D/g, '').slice(0, 3)) })}
              />
            </label>
            <label className="flex items-center gap-1 text-muted-foreground">
              Delay
              <Input
                aria-label="Delay"
                className="w-20"
                inputMode="numeric"
                value={answer.delayMs}
                onChange={(event) => changeAnswer({ delayMs: Number(event.target.value.replace(/\D/g, '').slice(0, 5)) })}
              />
              ms
            </label>
            {shown && (
              <Button
                variant="ghost"
                className="ml-auto"
                onClick={() => onChange({ variants: route.variants.filter(({ scenarioId }) => scenarioId !== shown) })}
              >
                Answer as usual instead
              </Button>
            )}
          </div>
          <HeaderRows headers={answer.headers} onChange={(headers) => changeAnswer({ headers })} />
          <div className="min-h-40 flex-1 overflow-hidden rounded-md border">
            <CodeEditor
              ariaLabel="Response body"
              language={/^\s*[[{]/.test(answer.body) ? 'json' : 'plaintext'}
              value={answer.body}
              onChange={(body) => changeAnswer({ body })}
            />
          </div>
          <p className="text-xs text-muted-foreground">
            Filled in from the request: {PLACEHOLDERS.map((text) => <code key={text} className="mr-1.5">{text}</code>)}
          </p>
        </>
      ) : (
        <div className="space-y-2 py-6 text-center text-muted-foreground">
          <p>In this scenario the route answers as usual.</p>
          <Button
            variant="outline"
            onClick={() => onChange({ variants: [...route.variants, { scenarioId: shown, response: emptyAnswer(500, '{\n  "error": "Something went wrong"\n}') }] })}
          >
            Answer differently
          </Button>
        </div>
      )}
    </div>
  );
}

function ResourceEditor({ resource, items, url, onChange }) {
  const [showCurrent, setShowCurrent] = useState(false);
  const current = showCurrent && items;
  return (
    <div className="flex h-full flex-col gap-3 p-3">
      <div className="flex items-center gap-2">
        <Input
          aria-label="Resource path"
          className="flex-1 font-mono"
          placeholder="/users"
          value={resource.path}
          onChange={(event) => onChange({ path: event.target.value })}
        />
        <CopyButton text={`${url}${resource.path}`} name="the URL" />
        <label className="flex items-center gap-1 text-muted-foreground">
          Id field
          <Input aria-label="Id field" className="w-24 font-mono" value={resource.idField} onChange={(event) => onChange({ idField: event.target.value })} />
        </label>
      </div>
      <p className="text-xs text-muted-foreground">
        GET and POST <code>{resource.path}</code>, and GET, PUT, PATCH and DELETE <code>{resource.path}/:{resource.idField}</code>. A
        query such as <code>?name=Ada</code> filters the list. Changes last until you reset or stop the mock.
      </p>
      <div role="tablist" aria-label="Items" className="flex items-center gap-1 text-xs">
        <button type="button" role="tab" aria-selected={!current} className={cn('rounded-md px-2 py-1 hover:bg-accent', !current && 'bg-accent font-medium')} onClick={() => setShowCurrent(false)}>
          Starting items
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={Boolean(current)}
          disabled={!items}
          title={items ? undefined : 'Start the mock to see them'}
          className={cn('rounded-md px-2 py-1 hover:bg-accent disabled:opacity-50', current && 'bg-accent font-medium')}
          onClick={() => setShowCurrent(true)}
        >
          Current items{items ? ` (${items.length})` : ''}
        </button>
      </div>
      <div className="min-h-40 flex-1 overflow-hidden rounded-md border">
        {current ? (
          <CodeEditor key="current" ariaLabel="Current items" language="json" readOnly value={JSON.stringify(items, null, 2)} />
        ) : (
          <CodeEditor key="seed" ariaLabel="Starting items" language="json" value={resource.seed} onChange={(seed) => onChange({ seed })} />
        )}
      </div>
    </div>
  );
}

/** Header rows, with an empty last row to type a new one in. */
function HeaderRows({ headers, onChange }) {
  const rows = [...headers, { name: '', value: '' }];
  const set = (index, changes) => {
    const next = rows.map((row, at) => (at === index ? { ...row, ...changes } : row));
    onChange(next.filter((row, at) => at < headers.length || row.name || row.value));
  };
  return (
    <table aria-label="Response headers" className="w-full table-fixed">
      <tbody>
        {rows.map((row, index) => (
          <tr key={index}>
            <td className="w-2/5 py-0.5 pr-1">
              <Input aria-label="Header name" placeholder="Header" value={row.name} onChange={(event) => set(index, { name: event.target.value })} />
            </td>
            <td className="py-0.5">
              <Input aria-label="Header value" placeholder="Value" value={row.value} onChange={(event) => set(index, { value: event.target.value })} />
            </td>
            <td className="w-8 text-right">
              {index < headers.length && <RemoveButton label="Remove header" onClick={() => onChange(headers.filter((_, at) => at !== index))} />}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function RequestLog({ log, running, url, onClear }) {
  const [open, setOpen] = useState(null);
  const entry = log.find(({ id }) => id === open);
  return (
    <section aria-label="Requests" className="flex h-52 shrink-0 flex-col border-t">
      <div className="flex h-8 shrink-0 items-center gap-2 px-3 text-muted-foreground">
        <h2 className="text-xs font-medium">Requests</h2>
        <span className="text-xs">{running ? `Listening at ${url}` : 'Stopped'}</span>
        {log.length > 0 && (
          <Button variant="ghost" size="icon-sm" className="ml-auto" title="Clear (Ctrl+K)" aria-label="Clear requests" onClick={onClear}>
            <Trash2 />
          </Button>
        )}
      </div>
      <div className="flex min-h-0 flex-1">
        <ul className="min-w-0 flex-1 overflow-auto font-mono text-xs">
          {log.length === 0 && (
            <li className="px-3 py-2 font-sans text-muted-foreground">
              {running ? 'Nothing has called it yet.' : 'Start the mock, then point your app at its address.'}
            </li>
          )}
          {log.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                aria-current={item.id === open ? 'true' : undefined}
                className={cn('flex h-6 w-full items-center gap-2 px-3 text-left hover:bg-accent', item.id === open && 'bg-accent')}
                onClick={() => setOpen(item.id === open ? null : item.id)}
              >
                <span className="w-16 shrink-0 text-muted-foreground">{new Date(item.at).toLocaleTimeString()}</span>
                <span className={cn('w-9 shrink-0 font-semibold', METHOD_COLORS[item.method] ?? 'text-muted-foreground')}>
                  {SHORT_METHODS[item.method] ?? item.method}
                </span>
                <span className="min-w-0 flex-1 truncate">{item.path}</span>
                <span className="w-40 shrink-0 truncate text-muted-foreground">{item.matched ?? 'No match'}</span>
                <span className={cn('w-10 shrink-0 rounded px-1 text-center', statusColor(item.status))}>{item.status}</span>
                <span className="w-14 shrink-0 text-right text-muted-foreground">{item.durationMs} ms</span>
              </button>
            </li>
          ))}
        </ul>
        {entry && (
          <div className="w-2/5 shrink-0 space-y-2 overflow-auto border-l p-2 text-xs">
            <p className="font-medium">Request body</p>
            <pre className="break-all whitespace-pre-wrap text-muted-foreground">{entry.requestBody || '(empty)'}</pre>
            <p className="font-medium">Response body</p>
            <pre className="break-all whitespace-pre-wrap text-muted-foreground">{entry.responseBody || '(empty)'}</pre>
          </div>
        )}
      </div>
    </section>
  );
}

function SaveState({ state }) {
  if (state.state === 'failed') {
    return (
      <span role="alert" className="max-w-80 truncate text-xs text-destructive" title={state.message}>
        Not saved: {state.message}
      </span>
    );
  }
  return <span className="text-xs text-muted-foreground">{state.state === 'saving' ? 'Saving…' : 'Saved'}</span>;
}

function ListHeading({ title, add, onAdd }) {
  return (
    <div className="flex h-8 shrink-0 items-center justify-between pr-1 pl-3 text-muted-foreground">
      <h3 className="text-xs font-medium">{title}</h3>
      <Button variant="ghost" size="icon-sm" title={add} aria-label={add} onClick={onAdd}>
        <Plus />
      </Button>
    </div>
  );
}

function ListRow({ selected, onSelect, onRemove, label, children }) {
  return (
    <div className={cn('group flex h-7 items-center pr-1 hover:bg-accent', selected && 'bg-accent')}>
      <button
        type="button"
        aria-current={selected ? 'true' : undefined}
        title={label}
        className="flex h-full min-w-0 flex-1 items-center pl-3 text-left"
        onClick={onSelect}
      >
        {children}
      </button>
      <RemoveButton label={`Remove ${label}`} onClick={onRemove} />
    </div>
  );
}

function RemoveButton({ label, onClick }) {
  return (
    <Button variant="ghost" size="icon-sm" className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100" title={label} aria-label={label} onClick={onClick}>
      <X />
    </Button>
  );
}

function first(definition) {
  return definition.routes[0]?.id ?? definition.resources[0]?.id ?? null;
}

/** The first message of a failed save, such as one for definition.routes[0].path. */
function firstProblem(error) {
  return Object.values(error?.fields ?? {})[0] ?? error?.message ?? 'It could not be saved.';
}
