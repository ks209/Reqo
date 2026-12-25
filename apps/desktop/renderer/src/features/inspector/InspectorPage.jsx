import { ChevronDown, Circle, Copy, Download, FlaskConical, FolderTree, Link2, List, Pause, Play, Save, Square, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Group, Panel, Separator, useDefaultLayout } from 'react-resizable-panels';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input, Select } from '@/components/ui/input';
import { VirtualList } from '@/components/VirtualList';
import { BackendNotice } from '@/features/backend/BackendNotice';
import { METHOD_COLORS, SHORT_METHODS } from '@/features/requests/definition';
import { formatSize, ResponsePanel, statusColor } from '@/features/requests/ResponsePanel';
import { useShortcuts } from '@/hooks/useShortcuts';
import { useStoredState } from '@/hooks/useStoredState';
import { generateCurl, SHELLS } from '@/lib/curl-generate';
import { generateSnippet } from '@/lib/snippets';
import { cn } from '@/lib/utils';
import { api } from '@/services/api';
import { CallTree } from './CallTree';
import { capturedRequest } from './capturedRequest';
import { ConnectPanel } from './ConnectPanel';
import { toHar } from './har';
import { NewMockDialog } from '@/features/mocks/NewMockDialog';
import { ruleFor } from './rules';
import { RulesDialog } from './RulesDialog';
import { SaveCallsDialog } from './SaveCallsDialog';
import { SocketFrames } from './SocketFrames';
import { formatTime } from './time';
import { useCapture } from './useCapture';

/** The quick filters by outcome. A call without a response counts as failed. */
const OUTCOMES = [
  ['2xx', (status) => status !== null && status < 300],
  ['3xx', (status) => status !== null && status >= 300 && status < 400],
  ['4xx', (status) => status !== null && status >= 400 && status < 500],
  ['5xx', (status) => status !== null && status >= 500],
  ['Failed', (status) => status === null],
];

/**
 * Shows the HTTP calls of Android apps that include the Reqo library, as they happen.
 *
 * @param onSaved called once calls were saved in a project, which the other sections then read again
 * @param onMockMade called with a mock server made from the calls, to open it
 */
export function InspectorPage({ backendStatus, onOpenRequest, projects = [], projectId = null, onSaved, onMockMade }) {
  const capture = useCapture(backendStatus.state === 'ready');
  const { state, error, change, clear } = capture;
  const [storedWifi, setStoredWifi] = useStoredState('reqo.capture-wifi');
  const [filter, setFilter] = useState('');
  const [outcome, setOutcome] = useState(null); // one of OUTCOMES, or null for all
  const [app, setApp] = useState(''); // '' for every app
  const [pausedAt, setPausedAt] = useState(null); // the latest call shown while the list is paused
  const [selectedId, setSelectedId] = useState(null);
  const [connecting, setConnecting] = useState(false);
  const [notice, setNotice] = useState(null);
  const [savingAs, setSavingAs] = useState(null); // 'collection', 'workflow' or 'mock' while asking
  const [rules, setRules] = useState([]);
  const [editingRules, setEditingRules] = useState(null); // { draft } while the rules are shown
  useEffect(() => {
    if (backendStatus.state !== 'ready') return;
    api.capture.rules().then(
      (saved) => setRules(saved.rules),
      () => {},
    );
  }, [backendStatus.state]);
  // Shown at once, and put back if the backend refuses them.
  const saveRules = async (next) => {
    const before = rules;
    setRules(next);
    try {
      setRules((await api.capture.setRules(next)).rules);
    } catch (cause) {
      setRules(before);
      throw cause;
    }
  };
  const activeRules = rules.filter(({ enabled }) => enabled).length;
  const split = useDefaultLayout({ id: 'reqo.inspector', storage: localStorage });
  const [storedView, setView] = useStoredState('reqo.inspector-view');
  const view = storedView === 'tree' ? 'tree' : 'list';
  const list = useRef(null);
  const running = state?.running ?? false;
  const wifi = running ? state.wifi : storedWifi === 'on';
  const calls = state?.calls;

  const listed = useMemo(
    () => (pausedAt === null ? (calls ?? []) : (calls ?? []).filter(({ id }) => id <= pausedAt)),
    [calls, pausedAt],
  );
  const waiting = (calls?.length ?? 0) - listed.length;
  const apps = useMemo(() => [...new Set(listed.map((call) => call.app))].sort(), [listed]);
  const inApp = useMemo(() => (app ? listed.filter((call) => call.app === app) : listed), [listed, app]);
  const counts = useMemo(
    () => Object.fromEntries(OUTCOMES.map(([name, test]) => [name, inApp.filter(({ status }) => test(status)).length])),
    [inApp],
  );

  // Newest first.
  const shown = useMemo(() => {
    const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
    const test = OUTCOMES.find(([name]) => name === outcome)?.[1];
    const matches = ({ method, url, status, app: from }) => {
      const text = `${method} ${status ?? 'failed'} ${url} ${from}`.toLowerCase();
      return (!test || test(status)) && words.every((word) => text.includes(word));
    };
    return inApp.filter(matches).reverse();
  }, [inApp, filter, outcome]);
  const selected = calls?.find(({ id }) => id === selectedId);
  const selectedIndex = shown.findIndex(({ id }) => id === selectedId);

  const changeWifi = (on) => {
    setStoredWifi(on ? 'on' : null);
    if (running) change({ running: true, wifi: on });
  };
  const connect = running && <ConnectPanel capture={capture} />;
  const connected = (state?.phones ?? []).filter((phone) => phone.connected).map(({ name }) => name);

  /** Up and down move through the calls, Home and End go to the newest and oldest. */
  const onListKey = (event) => {
    if (shown.length === 0) return;
    const moves = { ArrowDown: selectedIndex + 1, ArrowUp: selectedIndex - 1, Home: 0, End: shown.length - 1 };
    if (!(event.key in moves)) return;
    event.preventDefault();
    const index = Math.min(shown.length - 1, Math.max(0, moves[event.key]));
    setSelectedId(shown[index].id);
    // Once the list has scrolled to it, so that the keys keep working.
    requestAnimationFrame(() => list.current?.querySelector(`[data-call="${shown[index].id}"]`)?.focus());
  };

  const exportCalls = async (leaveOutCredentials) => {
    setNotice(null);
    try {
      const full = await api.capture.calls(shown.map(({ id }) => id).reverse());
      const saved = await api.capture.export(toHar(full, { leaveOutCredentials }));
      if (saved) setNotice(`Exported ${full.length.toLocaleString()} call${full.length === 1 ? '' : 's'}.`);
    } catch (cause) {
      setNotice(cause.message);
    }
  };

  const clearAll = () => {
    setPausedAt(null);
    setSelectedId(null);
    setNotice(null);
    clear();
  };
  useShortcuts(useMemo(() => (calls?.length > 0 ? { k: clearAll } : {}), [calls?.length > 0])); // eslint-disable-line react-hooks/exhaustive-deps

  const failed = shown.filter(({ status }) => status === null || status >= 400).length;
  const averageMs = shown.length === 0 ? 0 : Math.round(shown.reduce((sum, { durationMs }) => sum + (durationMs ?? 0), 0) / shown.length);

  return (
    <div className="flex min-h-0 flex-1 flex-col pt-2 pr-2">
      <section aria-label="Network Inspector" className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border bg-background">
        {backendStatus.state === 'failed' && <BackendNotice status={backendStatus} />}
        <div className="flex h-12 shrink-0 items-center gap-2 border-b px-3">
          <Button
            variant={running ? 'outline' : 'default'}
            disabled={!state}
            onClick={() => change({ running: !running, wifi })}
          >
            {running ? <Square className="text-destructive" /> : <Circle />}
            {running ? 'Stop' : 'Start capture'}
          </Button>
          <label className="flex items-center gap-1.5 px-1 whitespace-nowrap" title="Also accept phones in the same network, not only over USB">
            <input type="checkbox" className="accent-primary" checked={wifi} onChange={(event) => changeWifi(event.target.checked)} />
            Wi-Fi
          </label>
          {running && (
            <p role="status" className="min-w-0 truncate px-1 text-muted-foreground">
              {connected.length > 0 ? `Connected: ${connected.join(', ')}` : 'Waiting for an app…'}
            </p>
          )}
          <span className="flex-1" />
          {state && (
            <Button
              variant="ghost"
              title="Mock, slow down or fail calls on the phone"
              aria-label={activeRules > 0 ? `Rules, ${activeRules} on` : 'Rules'}
              onClick={() => setEditingRules({ draft: null })}
            >
              <FlaskConical className={cn(activeRules > 0 && 'text-amber-500')} />
              <span className="max-xl:sr-only">Rules</span>
              {activeRules > 0 && <span className="text-xs text-amber-500 tabular-nums">{activeRules}</span>}
            </Button>
          )}
          {calls?.length > 0 && (
            <>
              <Input
                aria-label="Filter calls"
                className="w-56"
                placeholder="Filter, such as post 404"
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
              />
              <Button
                variant="ghost"
                aria-pressed={pausedAt !== null}
                title={pausedAt === null ? 'Pause the list. Capture goes on.' : 'Show new calls again'}
                aria-label={pausedAt === null ? 'Pause the list' : 'Resume the list'}
                onClick={() => setPausedAt(pausedAt === null ? (calls.at(-1)?.id ?? 0) : null)}
              >
                {pausedAt === null ? <Pause /> : <Play />}
                <span className="max-xl:sr-only">{pausedAt === null ? 'Pause' : 'Resume'}</span>
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" title="Export the calls shown" aria-label="Export" disabled={shown.length === 0}>
                    <Download />
                    <span className="max-xl:sr-only">Export</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => exportCalls(false)}>Export as HAR</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => exportCalls(true)}>Export as HAR, without credentials</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" title="Save the calls shown in a project" aria-label="Save the calls" disabled={shown.length === 0}>
                    <Save />
                    <span className="max-xl:sr-only">Save</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => setSavingAs('collection')}>Save as a collection…</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setSavingAs('workflow')}>Make a workflow…</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setSavingAs('mock')}>Make a mock server…</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              {running && (
                <Button variant="ghost" title="Connect an app" aria-label="Connect an app" onClick={() => setConnecting(true)}>
                  <Link2 />
                  <span className="max-xl:sr-only">Connect</span>
                </Button>
              )}
              <span aria-hidden className="mx-1 h-5 w-px bg-border" />
              <Button variant="outline" title="Clear the list (Ctrl+K). Capture goes on." aria-label="Clear the list" onClick={clearAll}>
                <Trash2 />
                Clear
              </Button>
            </>
          )}
        </div>
        {error && (
          <p role="alert" className="shrink-0 border-b bg-muted px-4 py-2 text-destructive">
            {error}
          </p>
        )}
        {notice && (
          <p role="status" className="shrink-0 border-b bg-muted px-4 py-2">
            {notice}
          </p>
        )}

        {calls?.length > 0 ? (
          <Group orientation="horizontal" className="min-h-0 flex-1" {...split}>
            <Panel id="calls" defaultSize="38" minSize={280} className="flex flex-col">
              <div className="flex shrink-0 flex-wrap items-center gap-1 border-b px-2 py-1.5" role="group" aria-label="Outcome">
                <FilterChip active={outcome === null} onClick={() => setOutcome(null)}>
                  All <span className="text-muted-foreground tabular-nums">{inApp.length}</span>
                </FilterChip>
                {OUTCOMES.map(([name]) =>
                  counts[name] > 0 || outcome === name ? (
                    <FilterChip key={name} active={outcome === name} onClick={() => setOutcome(outcome === name ? null : name)}>
                      {name} <span className="text-muted-foreground tabular-nums">{counts[name]}</span>
                    </FilterChip>
                  ) : null,
                )}
                <span className="flex-1" />
                {apps.length > 1 && (
                  <Select aria-label="App" className="h-7 w-36" value={app} onChange={(event) => setApp(event.target.value)}>
                    <option value="">Every app</option>
                    {apps.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </Select>
                )}
                <div role="group" aria-label="Show the calls" className="flex items-center rounded-md border p-0.5">
                  {[
                    ['list', 'As a list', List],
                    ['tree', 'By endpoint', FolderTree],
                  ].map(([id, title, Icon]) => (
                    <button
                      key={id}
                      type="button"
                      title={title}
                      aria-label={title}
                      aria-pressed={view === id}
                      onClick={() => setView(id)}
                      className="inline-flex size-6 items-center justify-center rounded text-muted-foreground hover:text-foreground aria-pressed:bg-accent aria-pressed:text-foreground"
                    >
                      <Icon className="size-3.5" />
                    </button>
                  ))}
                </div>
              </div>
              {pausedAt !== null && (
                <button
                  type="button"
                  className="shrink-0 border-b bg-muted px-3 py-1.5 text-left hover:bg-accent"
                  onClick={() => setPausedAt(null)}
                >
                  Paused.{' '}
                  {waiting > 0 ? `${waiting.toLocaleString()} new call${waiting === 1 ? '' : 's'}. Show them` : 'Resume'}
                </button>
              )}
              {shown.length === 0 && <p className="p-4 text-muted-foreground">No call matches the filter.</p>}
              <div ref={list} className="flex min-h-0 flex-1 flex-col" onKeyDown={view === 'list' ? onListKey : undefined}>
                {view === 'tree' ? (
                  <CallTree calls={shown} selectedId={selectedId} onSelect={setSelectedId} />
                ) : (
                <VirtualList
                  label="Calls"
                  count={shown.length}
                  rowHeight={44}
                  activeIndex={selectedIndex}
                  getKey={(index) => shown[index].id}
                  className="flex-1 p-1"
                >
                  {(index) => (
                    <CallRow call={shown[index]} active={shown[index].id === selectedId} onSelect={() => setSelectedId(shown[index].id)} />
                  )}
                </VirtualList>
                )}
              </div>
              {shown.length > 0 && (
                <p aria-label="Totals" className="flex shrink-0 gap-3 border-t px-3 py-1.5 text-xs text-muted-foreground tabular-nums">
                  <span>
                    {shown.length.toLocaleString()} call{shown.length === 1 ? '' : 's'}
                  </span>
                  {failed > 0 && <span className="text-destructive">{failed.toLocaleString()} failed or 4xx/5xx</span>}
                  <span className="ml-auto">{averageMs} ms on average</span>
                </p>
              )}
            </Panel>
            <Separator
              aria-label="Resize the list"
              className="w-px bg-border outline-none hover:bg-ring/60 focus-visible:bg-ring data-[separator=active]:bg-ring"
            />
            <Panel id="call" minSize={360}>
              {selected ? (
                <CallDetails
                  key={selected.id}
                  summary={selected}
                  onOpenRequest={onOpenRequest}
                  onMakeRule={(draft) => setEditingRules({ draft })}
                  onNotice={setNotice}
                />
              ) : (
                <p className="p-4 text-muted-foreground">Choose a call to see it. Up and down move through the list.</p>
              )}
            </Panel>
          </Group>
        ) : (
          state && (
            <div className="min-h-0 flex-1 overflow-auto p-8">
              <div className="mx-auto max-w-2xl">
                {connect || (
                  <div className="space-y-2 pt-16 text-center">
                    <p className="font-medium">See every API call your Android app makes</p>
                    <p className="text-muted-foreground">
                      Works with HTTPS and pinned certificates, without a proxy. Start capture to connect an app.
                    </p>
                  </div>
                )}
              </div>
            </div>
          )
        )}
      </section>
      {savingAs === 'mock' && (
        <NewMockDialog
          calls={shown}
          projects={projects ?? []}
          projectId={projectId}
          onClose={() => setSavingAs(null)}
          onDone={(mock) => {
            setSavingAs(null);
            onMockMade?.(mock);
          }}
        />
      )}
      {savingAs && savingAs !== 'mock' && (
        <SaveCallsDialog
          workflow={savingAs === 'workflow'}
          calls={shown}
          projects={projects ?? []}
          projectId={projectId}
          onCancel={() => setSavingAs(null)}
          onDone={(message) => {
            setSavingAs(null);
            setNotice(message);
            onSaved?.();
          }}
        />
      )}
      {editingRules && (
        <RulesDialog rules={rules} draft={editingRules.draft} onSave={saveRules} onClose={() => setEditingRules(null)} />
      )}
      {connecting && connect && (
        <Dialog open onOpenChange={() => setConnecting(false)}>
          <DialogContent className="max-h-[90vh] max-w-2xl overflow-auto">
            <DialogTitle>Connect an app</DialogTitle>
            <DialogDescription className="mb-5">Several apps can be connected at once.</DialogDescription>
            {connect}
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

function FilterChip({ active, onClick, children }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'inline-flex h-7 items-center gap-1.5 rounded-md border border-transparent px-2 text-xs hover:bg-accent',
        active && 'border-border bg-accent font-medium',
      )}
    >
      {children}
    </button>
  );
}

/** What Reqo did to a call: a rule changed it, or it was made again from here. */
function Marks({ call }) {
  return (
    <>
      {call.socket && <span className="text-violet-500"> · WebSocket</span>}
      {call.rule && <span className="text-amber-500"> · {call.rule}</span>}
      {call.replayed && <span className="text-sky-500"> · Replayed</span>}
    </>
  );
}

function CallRow({ call, active, onSelect }) {
  const { method, url, status, durationMs, app } = call;
  const { path, host } = splitUrl(url);
  return (
    <button
      type="button"
      aria-current={active ? 'true' : undefined}
      data-call={call.id}
      title={url}
      onClick={onSelect}
      className={cn('flex size-full items-center gap-2.5 rounded-md px-2 text-left hover:bg-accent', active && 'bg-accent')}
    >
      <span className={cn('w-10 shrink-0 font-mono text-[11px] font-semibold', METHOD_COLORS[method])}>
        {SHORT_METHODS[method] ?? method}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate">{path}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {host} · {app}
          <Marks call={call} />
        </span>
      </span>
      <span className="shrink-0 text-right text-xs tabular-nums">
        <span className={cn('rounded px-1.5 py-0.5 font-semibold', status === null ? 'bg-destructive/12 text-destructive' : statusColor(status))}>
          {status ?? 'Failed'}
        </span>
        <span className="mt-0.5 block text-muted-foreground">{durationMs} ms</span>
      </span>
    </button>
  );
}

function CallDetails({ summary, onOpenRequest, onMakeRule, onNotice }) {
  const [call, setCall] = useState(null);
  const [error, setError] = useState(null);
  const [copied, setCopied] = useState(null);
  const [storedShell] = useStoredState('reqo.curl-shell');
  const shell = SHELLS.some(([id]) => id === storedShell) ? storedShell : 'bash';
  const { id } = summary;
  useEffect(() => {
    let current = true;
    api.capture.call(id).then(
      (loaded) => current && setCall(loaded),
      (cause) => current && setError(cause.message),
    );
    return () => {
      current = false;
    };
  }, [id]);
  useEffect(() => {
    if (copied === null) return undefined;
    const timer = setTimeout(() => setCopied(null), 1500);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = (what, text) =>
    navigator.clipboard.writeText(text).then(
      () => setCopied(`Copied ${what}`),
      () => setCopied('Copying did not work'),
    );
  const response = call?.response;
  // A gRPC call is not HTTP that Reqo can send, so it is not opened or copied as a request.
  const grpc = summary.url.startsWith('grpc://');
  const [view, setView] = useState('messages'); // of a WebSocket: 'messages' or 'handshake'

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-start gap-3 border-b py-2 pr-3 pl-4">
        <div className="min-w-0 flex-1">
          <p className="max-h-24 overflow-auto py-1.5 font-mono text-xs break-all select-text">
            <span className={cn('mr-2 font-semibold', METHOD_COLORS[summary.method])}>{summary.method}</span>
            {summary.url}
          </p>
          <p className="flex flex-wrap gap-x-3 text-xs text-muted-foreground tabular-nums" aria-label="Summary">
            <span>
              {summary.app}
              <Marks call={summary} />
            </span>
            <span title={new Date(summary.startedAt).toString()}>{formatTime(summary.startedAt)}</span>
            <span>{summary.durationMs} ms</span>
            {call?.requestBody && <span>Sent {formatSize(call.requestBody.sizeBytes)}</span>}
            {response && <span>Received {formatSize(response.sizeBytes)}</span>}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {copied && (
            <span role="status" className="text-xs text-muted-foreground">
              {copied}
            </span>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" disabled={!call} aria-label="Copy">
                <Copy />
                <ChevronDown className="size-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => copy('the URL', call.url)}>Copy URL</DropdownMenuItem>
              {!grpc && (
                <>
                  <DropdownMenuItem onSelect={() => copy('the cURL command', generateCurl(capturedRequest(call).definition, shell))}>
                    Copy as cURL
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => copy('the OkHttp code', generateSnippet(capturedRequest(call).definition, 'okhttp'))}>
                    Copy as OkHttp
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => copy('the Retrofit code', generateSnippet(capturedRequest(call).definition, 'retrofit'))}>
                    Copy as Retrofit
                  </DropdownMenuItem>
                </>
              )}
              {response?.body ? (
                <DropdownMenuItem onSelect={() => copy('the response body', response.body)}>Copy response body</DropdownMenuItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" disabled={!call} title="Replay, mock, slow down or fail it on the phone" aria-label="Change on the phone">
                <FlaskConical />
                <ChevronDown className="size-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                onSelect={() =>
                  api.capture.replay(summary.id).then(
                    () => onNotice('Asked the app to make the call again. It appears at the top once made.'),
                    (cause) => onNotice(cause.message),
                  )
                }
              >
                Replay on the phone
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onMakeRule(ruleFor(call, 'mock'))}>Mock this call…</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onMakeRule(ruleFor(call, 'slow'))}>Slow this call down…</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onMakeRule(ruleFor(call, 'fail'))}>Make this call fail…</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button
            variant="outline"
            disabled={!call || grpc}
            title={grpc ? 'gRPC calls cannot be sent from Reqo yet' : 'Edit it or send it again'}
            onClick={() => onOpenRequest(capturedRequest(call))}
          >
            Open as request
          </Button>
          <Button
            disabled={!call || grpc}
            title="Keep it in a project's collection"
            onClick={() => onOpenRequest(capturedRequest(call), { save: true })}
          >
            <Save />
            Save request
          </Button>
        </div>
      </div>
      <div className={cn('min-h-0 flex-1', call?.socket && 'flex flex-col')}>
        {error && (
          <p role="alert" className="p-4 text-destructive">
            {error}
          </p>
        )}
        {call?.socket && (
          <div role="group" aria-label="Show" className="flex shrink-0 gap-1 border-b px-3 py-1.5">
            {[
              ['messages', 'Messages'],
              ['handshake', 'Handshake'],
            ].map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={view === id}
                onClick={() => setView(id)}
                className="rounded-md px-2 py-0.5 text-muted-foreground hover:text-foreground aria-pressed:bg-accent aria-pressed:text-foreground"
              >
                {label}
              </button>
            ))}
          </div>
        )}
        {call?.socket && view === 'messages' && (
          <div className="min-h-0 flex-1">
            <SocketFrames callId={call.id} />
          </div>
        )}
        {call && (!call.socket || view === 'handshake') && (
          <div className={cn(call.socket ? 'min-h-0 flex-1' : 'h-full')}>
            <ResponsePanel
              result={{
                url: null,
                response: call.response && { ...call.response, image: call.responseImage ?? null },
                error: call.error && { message: call.error },
              }}
              request={{ headers: call.requestHeaders, body: call.requestBody }}
            />
          </div>
        )}
      </div>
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
