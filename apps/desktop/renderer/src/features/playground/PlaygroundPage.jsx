import { CircleAlert, CircleCheck, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Group, Panel, Separator, useDefaultLayout } from 'react-resizable-panels';
import { CodeEditor } from '@/components/CodeEditor';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/input';
import { formatWhen } from '@/features/runs/runFormat';
import { formatJson } from '@/lib/json';
import { cn } from '@/lib/utils';
import { api } from '@/services/api';
import { SAMPLE_DATA, TEMPLATES } from './templates';

const CODE_KEY = 'reqo.playground.code';
const RENDER_DELAY_MS = 350;

const separator = 'w-px bg-border outline-none hover:bg-ring/60 focus-visible:bg-ring data-[separator=active]:bg-ring';

/**
 * Builds a React component around JSON, such as an API response, and shows it as it is typed. The component runs in a
 * sandboxed frame (preview.html), which has no access to the app, its data or the network. Data from a mock server is
 * read through the backend, as a GET of one of its paths.
 */
export function PlaygroundPage({ backendStatus, project }) {
  // The code is kept between launches. The data is not, as it may be a real response.
  const [code, setCode] = useState(() => localStorage.getItem(CODE_KEY) ?? TEMPLATES[0].code);
  const [dataText, setDataText] = useState(SAMPLE_DATA);
  const [source, setSource] = useState('sample');
  const [history, setHistory] = useState(null);
  const [mockPaths, setMockPaths] = useState([]); // { value, label } of what the project's mocks answer to GET
  const [outcome, setOutcome] = useState({ state: 'waiting' }); // waiting, rendered or failed with a message
  const [frameReady, setFrameReady] = useState(false);
  const [frameKey, setFrameKey] = useState(0); // a new one starts the preview afresh
  const frame = useRef(null);
  const layout = useDefaultLayout({ id: 'reqo.playground', storage: localStorage });
  const ready = backendStatus.state === 'ready';

  useEffect(() => {
    localStorage.setItem(CODE_KEY, code);
  }, [code]);

  // Responses to choose from: the latest requests that were answered.
  useEffect(() => {
    if (!ready) return;
    api.history.list().then(
      (entries) => setHistory(entries.filter((entry) => entry.status !== null && entry.sizeBytes > 0).slice(0, 50)),
      () => setHistory([]),
    );
  }, [ready]);

  const projectId = project?.id ?? null;
  useEffect(() => {
    if (!ready || !projectId) return undefined;
    let current = true;
    mockPathsOf(projectId).then(
      (paths) => current && setMockPaths(paths),
      () => current && setMockPaths([]),
    );
    return () => {
      current = false;
    };
  }, [ready, projectId]);

  const chooseSource = async (value) => {
    setSource(value);
    if (value.startsWith('mock ')) {
      const [, mockId, path] = value.split(' ');
      try {
        const { status, body } = await api.mocks.peek(mockId, path);
        if (status >= 400) throw new Error(`The mock answered ${status}.`);
        setDataText(formatJson(body) ?? body);
      } catch (cause) {
        setOutcome({ state: 'failed', message: cause.message });
      }
    } else if (value === 'sample') {
      setDataText(SAMPLE_DATA);
    } else if (value !== 'own') {
      try {
        const entry = await api.history.get(value);
        const body = entry.result.response?.body ?? '';
        // Keeps numbers as they were written, also those too large for JavaScript.
        setDataText(formatJson(body) ?? body);
      } catch (cause) {
        setOutcome({ state: 'failed', message: cause.message });
      }
    }
  };

  // The frame tells when it is ready, and how each render went.
  useEffect(() => {
    const onMessage = (event) => {
      if (event.source !== frame.current?.contentWindow) return;
      const { type, message, line } = event.data ?? {};
      if (type === 'ready') setFrameReady(true);
      else if (type === 'rendered') setOutcome({ state: 'rendered' });
      else if (type === 'error') setOutcome({ state: 'failed', message: String(message), line: line ?? null });
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  useEffect(() => {
    if (!frameReady) return undefined;
    const timer = setTimeout(() => {
      let data;
      try {
        data = dataText.trim() === '' ? null : JSON.parse(dataText);
      } catch (cause) {
        setOutcome({ state: 'failed', message: `The data is not valid JSON: ${cause.message}` });
        return;
      }
      const theme = window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
      // The frame has no origin of its own, so there is no narrower target to name.
      frame.current?.contentWindow?.postMessage({ type: 'render', code, data, theme }, '*');
    }, RENDER_DELAY_MS);
    return () => clearTimeout(timer);
  }, [frameReady, code, dataText]);

  return (
    <div className="flex min-h-0 flex-1 flex-col pt-2 pr-2">
      <section aria-label="UI Playground" className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border bg-background">
        <div className="flex h-12 shrink-0 items-center gap-2 border-b px-3">
          <label className="flex items-center gap-2">
            <span className="text-muted-foreground">Data from</span>
            <Select aria-label="Data from" className="w-72" value={source} onChange={(event) => chooseSource(event.target.value)}>
              <option value="sample">Sample orders</option>
              <option value="own">My own JSON</option>
              {mockPaths.length > 0 && (
                <optgroup label="Mock servers">
                  {mockPaths.map(({ value, label }) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </optgroup>
              )}
              {history?.length > 0 && (
                <optgroup label="Responses from History">
                  {history.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.status} {entry.method} {entry.name || shortUrl(entry.url)} · {formatWhen(entry.sentAt)}
                    </option>
                  ))}
                </optgroup>
              )}
            </Select>
          </label>
          <span className="flex-1" />
          <label className="flex items-center gap-2">
            <span className="text-muted-foreground">Start from</span>
            <Select
              aria-label="Start from"
              className="w-36"
              value=""
              onChange={(event) => {
                const template = TEMPLATES.find(({ id }) => id === event.target.value);
                if (template) setCode(template.code);
              }}
            >
              <option value="" disabled>
                A template…
              </option>
              {TEMPLATES.map((template) => (
                <option key={template.id} value={template.id}>
                  {template.label}
                </option>
              ))}
            </Select>
          </label>
          <Button
            variant="ghost"
            size="icon"
            title="Run the preview afresh"
            aria-label="Reload the preview"
            onClick={() => {
              setFrameReady(false);
              setOutcome({ state: 'waiting' });
              setFrameKey((key) => key + 1);
            }}
          >
            <RotateCcw />
          </Button>
        </div>
        <Group orientation="horizontal" className="min-h-0 flex-1" {...layout}>
          <Panel id="data" defaultSize="24" minSize={200} className="flex flex-col">
            <p className="shrink-0 border-b px-3 py-1.5 text-xs text-muted-foreground">
              The component gets this as <code className="font-mono">data</code>
            </p>
            <div className="min-h-0 flex-1">
              <CodeEditor
                ariaLabel="Data"
                language="json"
                value={dataText}
                onChange={(next) => {
                  setDataText(next);
                  setSource('own');
                }}
              />
            </div>
          </Panel>
          <Separator aria-label="Resize the data" className={separator} />
          <Panel id="code" defaultSize="38" minSize={260} className="flex flex-col">
            <p className="shrink-0 border-b px-3 py-1.5 text-xs text-muted-foreground">
              A React component, exported by default. JSX works, and <code className="font-mono">react</code> can be imported.
            </p>
            <div className="min-h-0 flex-1">
              <CodeEditor ariaLabel="Component code" language="javascript" value={code} onChange={setCode} />
            </div>
          </Panel>
          <Separator aria-label="Resize the preview" className={separator} />
          <Panel id="preview" minSize={260} className="flex flex-col">
            <p
              role="status"
              className={cn(
                'flex shrink-0 items-center gap-1.5 border-b px-3 py-1.5 text-xs',
                outcome.state === 'failed' ? 'text-destructive' : 'text-muted-foreground',
              )}
            >
              {outcome.state === 'failed' ? (
                <>
                  <CircleAlert className="size-3.5 shrink-0" />
                  <span className="min-w-0 truncate select-text" title={outcome.message}>
                    {outcome.line ? `Line ${outcome.line}: ` : ''}
                    {outcome.message}
                  </span>
                </>
              ) : outcome.state === 'rendered' ? (
                <>
                  <CircleCheck className="size-3.5 shrink-0 text-success" /> Preview, updated as you type
                </>
              ) : (
                'Starting the preview…'
              )}
            </p>
            <iframe
              key={frameKey}
              ref={frame}
              title="Preview"
              src="/preview.html"
              sandbox="allow-scripts"
              className={cn('min-h-0 w-full flex-1 bg-background', outcome.state === 'failed' && 'opacity-50')}
            />
          </Panel>
        </Group>
      </section>
    </div>
  );
}

/** The paths that a project's mocks answer to GET: their resources, and GET routes, with 1 for each parameter. */
async function mockPathsOf(projectId) {
  const paths = [];
  for (const summary of await api.mocks.list(projectId)) {
    const { definition } = await api.mocks.get(summary.id);
    const add = (path) => paths.push({ value: `mock ${summary.id} ${path}`, label: `${summary.name} · GET ${path}` });
    definition.resources.forEach(({ path }) => add(path));
    definition.routes
      .filter(({ method }) => method === 'GET' || method === 'ANY')
      .forEach(({ path }) => add(path.replace(/:[^/]+/g, '1').replace(/\*$/, '')));
  }
  return paths.slice(0, 200);
}

function shortUrl(url) {
  try {
    const { pathname, search } = new URL(url);
    return pathname + search;
  } catch {
    return url;
  }
}
