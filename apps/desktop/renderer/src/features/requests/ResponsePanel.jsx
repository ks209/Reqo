import { Check, LoaderCircle, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { CodeEditor } from '@/components/CodeEditor';
import { DiffView } from '@/components/DiffView';
import { JsonTree, parseJsonTree } from '@/components/JsonTree';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useStoredState } from '@/hooks/useStoredState';
import { formatJson } from '@/lib/json';
import { cn } from '@/lib/utils';

/**
 * @param result  the backend's SendResult. It may be null only while sending.
 * @param request a captured request to show beside the response: { headers, body }. Hides credentials in both.
 * @param previous the response before this one, { status, body }, to compare with
 * @param progress what has arrived while sending, { status, contentType, body, sizeBytes }, such as an event stream
 */
export function ResponsePanel({ sending = false, result, request, previous = null, progress = null, onCancel }) {
  return (
    <section aria-label="Response" aria-busy={sending} className="flex h-full min-h-0 flex-col">
      {sending && progress ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <p role="status" className="flex shrink-0 items-center gap-2 border-b px-4 py-1.5 text-muted-foreground">
            <LoaderCircle className="size-4 animate-spin" />
            <span className="font-medium text-foreground tabular-nums">{progress.status}</span>
            Receiving… {formatSize(progress.sizeBytes)}
            {onCancel && (
              <Button variant="ghost" className="h-7 px-2" title="Stop and keep what arrived (Esc)" onClick={onCancel}>
                Stop
              </Button>
            )}
          </p>
          <pre aria-label="Arriving response" className="min-h-0 flex-1 overflow-auto p-4 font-mono text-xs whitespace-pre-wrap select-text">
            {progress.body}
          </pre>
        </div>
      ) : sending ? (
        <p role="status" className="flex items-center gap-2 p-4 text-muted-foreground">
          <LoaderCircle className="size-4 animate-spin" /> Waiting for the response…
          {onCancel && (
            <Button variant="ghost" className="h-7 px-2" title="Cancel (Esc)" onClick={onCancel}>
              Cancel
            </Button>
          )}
        </p>
      ) : result.forgotten ? (
        <p className="p-4 text-muted-foreground">This response was cleared to save memory. Send the request again to see it.</p>
      ) : (
        <>
          {result.error && (
            <div role="alert" className="space-y-1 p-4 select-text">
              <p className="font-medium text-destructive">
                {result.response ? 'The response was not read to its end' : 'The request got no response'}
              </p>
              <p>{result.error.message}</p>
              {result.url && <p className="font-mono text-xs break-all text-muted-foreground">{result.url}</p>}
            </div>
          )}
          {result.note && <p className="shrink-0 border-b px-4 py-1.5 text-muted-foreground">{result.note}</p>}
          {(result.response || request) && <Parts url={result.url} response={result.response} request={request} checks={result.checks ?? []} previous={previous} />}
        </>
      )}
    </section>
  );
}

/** How a JSON body is shown. The choice is kept for the next time. */
const VIEWS = [
  ['formatted', 'Formatted'],
  ['tree', 'Tree'],
  ['raw', 'Raw'],
];

function Parts({ url, response, request, checks, previous }) {
  const [storedView, setView] = useStoredState('reqo.json-view');
  const view = VIEWS.some(([id]) => id === storedView) ? storedView : 'formatted';
  const [part, setPart] = useState(response ? 'body' : 'request');
  const shown = part === 'body' ? response?.body : part === 'request' ? request.body?.text : null;
  const isJson = useMemo(() => Boolean(shown) && formatJson(shown) !== null, [shown]);

  return (
    <Tabs value={part} onValueChange={setPart} className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-4 border-b pr-4">
        <TabsList aria-label="Response parts" className="border-b-0">
          {response && (
            <>
              <TabsTrigger value="body">Body</TabsTrigger>
              <TabsTrigger value="headers" count={response.headers.length}>
                Headers
              </TabsTrigger>
            </>
          )}
          {request && <TabsTrigger value="request">Request</TabsTrigger>}
          {checks.length > 0 && <TabsTrigger value="checks">Checks</TabsTrigger>}
          {response && previous && (
            <TabsTrigger value="compare" title="Compare with the response before">
              Compare
            </TabsTrigger>
          )}
        </TabsList>
        {isJson && (
          <div role="group" aria-label="Show the JSON" className="flex items-center gap-0.5">
            {VIEWS.map(([id, title]) => (
              <Button
                key={id}
                variant="ghost"
                className="h-7 px-2 font-normal text-muted-foreground aria-pressed:bg-accent aria-pressed:font-medium aria-pressed:text-foreground"
                aria-pressed={view === id}
                onClick={() => setView(id)}
              >
                {title}
              </Button>
            ))}
          </div>
        )}
        {response && (
          <p className="ml-auto flex shrink-0 items-center gap-3 tabular-nums" title={url}>
            <span data-testid="response-status" className={cn('rounded-md px-2 py-0.5 font-semibold', statusColor(response.status))}>
              {response.status} {response.reason}
            </span>
            {checks.length > 0 && <CheckSummary checks={checks} onShow={() => setPart('checks')} />}
            <span className="text-muted-foreground">{response.durationMs} ms</span>
            <span className="text-muted-foreground">{formatSize(response.sizeBytes)}</span>
          </p>
        )}
      </div>
      {response && (
        <>
          <TabsContent value="body" className="flex flex-col overflow-hidden">
            <Body label="Response body" view={view} text={response.body} image={response.image} contentType={response.contentType} truncated={response.truncated} empty="The response has no body." />
          </TabsContent>
          <TabsContent value="headers">
            <HeaderTable headers={response.headers} hideCredentials={Boolean(request)} />
          </TabsContent>
        </>
      )}
      {response && previous && (
        <TabsContent value="compare" className="flex flex-col overflow-hidden">
          <DiffView before={{ label: `Before (${previous.status})`, text: previous.body }} after={{ label: `Now (${response.status})`, text: response.body }} />
        </TabsContent>
      )}
      {checks.length > 0 && (
        <TabsContent value="checks">
          <CheckList checks={checks} />
        </TabsContent>
      )}
      {request && (
        <TabsContent value="request" className="flex flex-col overflow-hidden">
          <div className={cn('shrink-0 overflow-auto', request.body && 'max-h-1/2')}>
            <HeaderTable headers={request.headers} hideCredentials />
          </div>
          {request.body ? (
            <Body label="Request body" view={view} {...request.body} empty="The request has an empty body." />
          ) : (
            <p className="p-4 text-muted-foreground">The request has no body.</p>
          )}
        </TabsContent>
      )}
    </Tabs>
  );
}

/** How many checks passed, as a button that shows them. */
function CheckSummary({ checks, onShow }) {
  const failed = checks.filter(({ passed }) => !passed).length;
  return (
    <button
      type="button"
      data-testid="check-summary"
      className={cn('flex items-center gap-1 rounded-md px-2 py-0.5 font-medium', failed ? 'bg-destructive/12 text-destructive' : 'bg-success/12 text-success')}
      title="Show the checks"
      onClick={onShow}
    >
      {failed ? <X className="size-3.5" /> : <Check className="size-3.5" />}
      {failed ? `${failed} of ${checks.length} failed` : `${checks.length} passed`}
    </button>
  );
}

function CheckList({ checks }) {
  return (
    <ul aria-label="Checks" className="divide-y divide-border/60 select-text">
      {checks.map(({ description, passed, actual }, index) => (
        <li key={index} className="flex items-start gap-2 px-4 py-1.5">
          {passed ? <Check aria-label="Passed" className="mt-0.5 size-3.5 shrink-0 text-success" /> : <X aria-label="Failed" className="mt-0.5 size-3.5 shrink-0 text-destructive" />}
          <span className="min-w-0 flex-1 font-mono text-xs break-all">{description}</span>
          {!passed && (
            <span className="max-w-1/2 font-mono text-xs break-all text-muted-foreground">
              {actual === null ? 'nothing found' : `found ${actual.length > 200 ? `${actual.slice(0, 200)}…` : actual}`}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * @param text  null when the body is binary
 * @param image the body as base64 when it is a whole image, as the Inspector gets them
 */
function Body({ label, view, text, image, contentType, truncated, empty }) {
  const formatted = useMemo(() => (text === null ? null : formatJson(text)), [text]);
  const tree = useMemo(() => (view === 'tree' && formatted !== null ? parseJsonTree(text) : null), [view, formatted, text]);
  if (text === null && image) {
    return <ImageBody base64={image} contentType={contentType} />;
  }
  if (text === null) {
    return (
      <p className="p-4 text-muted-foreground">
        The body is binary{contentType ? ` (${contentType})` : ''} and cannot be shown as text.
      </p>
    );
  }
  if (text === '') return <p className="p-4 text-muted-foreground">{empty}</p>;
  return (
    <>
      {truncated && (
        <p className="shrink-0 px-4 py-2 text-warning">The body is too large. Only the first {formatSize(text.length)} are shown.</p>
      )}
      <div className="min-h-0 flex-1">
        {tree ? (
          <JsonTree key={text} tree={tree} label={label} />
        ) : (
          <CodeEditor
            ariaLabel={label}
            readOnly
            language={formatted !== null ? 'json' : languageOf(contentType)}
            value={view === 'raw' || formatted === null ? text : formatted}
          />
        )}
      </div>
    </>
  );
}

function ImageBody({ base64, contentType }) {
  const [size, setSize] = useState(null);
  const type = contentType.split(';')[0].trim().toLowerCase();
  return (
    <div className="flex min-h-0 flex-1 flex-col items-start gap-2 overflow-auto p-4">
      <p className="text-xs text-muted-foreground tabular-nums">
        {type}
        {size && ` · ${size.width} × ${size.height}`}
      </p>
      {/* A checkerboard behind it shows where the image is transparent. */}
      <img
        alt="Response image"
        src={`data:${type};base64,${base64}`}
        onLoad={(event) => setSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
        className="max-w-full rounded border bg-[repeating-conic-gradient(var(--color-muted)_0_25%,transparent_0_50%)] bg-[length:16px_16px] [image-rendering:auto]"
      />
    </div>
  );
}

export const CREDENTIAL = /authorization|cookie|token|secret|password|api-?key/i;

function HeaderTable({ headers, hideCredentials = false }) {
  const [shown, setShown] = useState(!hideCredentials);
  const hidden = (name) => !shown && CREDENTIAL.test(name);
  return (
    <>
      <table className="w-full table-fixed text-left font-mono text-xs select-text">
        <tbody>
          {headers.map(({ name, value }, index) => (
            <tr key={index} className="border-b border-border/60 align-top">
              <th className="w-64 px-4 py-1.5 font-normal break-all text-muted-foreground">{name}</th>
              <td className="py-1.5 pr-4 break-all">{hidden(name) ? '••••••••' : value}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {headers.some(({ name }) => hidden(name)) && (
        <Button variant="ghost" className="mx-2 my-1 h-7 px-2" onClick={() => setShown(true)}>
          Show credentials
        </Button>
      )}
    </>
  );
}

export function statusColor(status) {
  if (status >= 500) return 'bg-destructive/12 text-destructive';
  if (status >= 400) return 'bg-warning/12 text-warning';
  return status >= 300 ? 'bg-info/12 text-info' : 'bg-success/12 text-success';
}

function languageOf(contentType) {
  if (/html/i.test(contentType ?? '')) return 'html';
  return /xml/i.test(contentType ?? '') ? 'xml' : 'plaintext';
}

export function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
