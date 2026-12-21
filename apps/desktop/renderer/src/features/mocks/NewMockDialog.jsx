import { useEffect, useState } from 'react';
import { Field } from '@/components/Field';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input, Select } from '@/components/ui/input';
import { useSubmit } from '@/hooks/useSubmit';
import { api } from '@/services/api';
import { emptyDefinition, exampleDefinition, MAX_ROUTES, routesFrom } from './mockFrom';

export const DEFAULT_PORT = 4010;

/**
 * Makes a mock server. Without `calls` it starts from an example, nothing, or a collection's requests answered as they
 * were last answered. With `calls`, the captured calls shown, newest first, become its routes. Mount it only while open.
 *
 * @param onDone called with the new mock and what to tell
 */
export function NewMockDialog({ projects, projectId, calls, port: suggestedPort = DEFAULT_PORT, onDone, onClose }) {
  const [project, setProject] = useState(projectId ?? projects[0]?.id ?? '');
  const [name, setName] = useState(calls ? 'Mock of captured calls' : 'Mock API');
  const [port, setPort] = useState(String(suggestedPort));
  const [start, setStart] = useState('example');
  const [collections, setCollections] = useState([]);
  const [progress, setProgress] = useState(null);

  useEffect(() => {
    if (calls || !project) return;
    api.collections.list(project).then(setCollections, () => setCollections([]));
  }, [calls, project]);

  const { submit, pending, fields, message } = useSubmit(async () => {
    let definition = start === 'example' ? exampleDefinition() : emptyDefinition();
    let told = null;
    if (calls) {
      const full = await api.capture.calls(calls.map(({ id }) => id).reverse()); // oldest first
      definition.routes = routesFrom(full);
      told = `${definition.routes.length.toLocaleString()} routes`;
    } else if (start !== 'example' && start !== 'empty') {
      definition.routes = routesFrom(await answeredRequests(project, start, setProgress));
      told = `${definition.routes.length.toLocaleString()} routes`;
    }
    const mock = await api.mocks.create(project, { name: name.trim(), port: Number(port), definition });
    onDone(mock, told ? `Made the mock “${mock.name}” with ${told}.` : null);
  });

  const problem = message ?? Object.entries(fields).find(([field]) => !['name', 'port'].includes(field))?.[1];
  const tooMany = calls && calls.length > MAX_ROUTES * 4;
  return (
    <Dialog open onOpenChange={pending ? undefined : onClose}>
      <DialogContent onInteractOutside={(event) => event.preventDefault()}>
        <DialogTitle>{calls ? 'Make a mock server from the calls' : 'New mock server'}</DialogTitle>
        <DialogDescription>
          {calls
            ? `Each call shown becomes a route that answers as the app was answered. It listens on 127.0.0.1 once started.`
            : 'It listens on 127.0.0.1 once you start it.'}
        </DialogDescription>
        {projects.length === 0 ? (
          <p className="mt-5 text-muted-foreground">Create a project in the API client first.</p>
        ) : (
          <form onSubmit={submit} noValidate className="mt-5 space-y-4">
            {calls && (
              <Field id="new-mock-project" label="Project">
                {(props) => (
                  <Select {...props} value={project} onChange={(event) => setProject(event.target.value)}>
                    {projects.map(({ id, name: projectName }) => (
                      <option key={id} value={id}>
                        {projectName}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            )}
            <div className="flex gap-3">
              <div className="flex-1">
                <Field id="new-mock-name" label="Name" error={fields.name}>
                  {(props) => (
                    <Input
                      {...props}
                      autoFocus
                      onFocus={(event) => event.target.select()}
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                    />
                  )}
                </Field>
              </div>
              <div className="w-28">
                <Field id="new-mock-port" label="Port" error={fields.port}>
                  {(props) => (
                    <Input {...props} inputMode="numeric" value={port} onChange={(event) => setPort(event.target.value.replace(/\D/g, ''))} />
                  )}
                </Field>
              </div>
            </div>
            {!calls && (
              <Field id="new-mock-start" label="Start from">
                {(props) => (
                  <Select {...props} value={start} onChange={(event) => setStart(event.target.value)}>
                    <option value="example">An example: users, and a scenario</option>
                    <option value="empty">Nothing</option>
                    {collections.length > 0 && (
                      <optgroup label="A collection, answered as in History">
                        {collections.map(({ id, name: collectionName }) => (
                          <option key={id} value={id}>
                            {collectionName}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </Select>
                )}
              </Field>
            )}
            {tooMany && (
              <p role="alert" className="text-destructive">
                Filter the list down first: a mock has up to {MAX_ROUTES} routes.
              </p>
            )}
            {problem && (
              <p role="alert" className="text-destructive">
                {problem}
              </p>
            )}
            <div className="flex items-center gap-2 pt-1">
              {pending && progress && (
                <p role="status" className="text-muted-foreground">
                  {progress}
                </p>
              )}
              <Button variant="ghost" className="ml-auto" disabled={pending} onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending || tooMany || !name.trim() || !project}>
                Create
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** The requests of a collection as calls, with the answer each last had in History, if any. */
async function answeredRequests(projectId, collectionId, setProgress) {
  const requests = (await api.requests.list(projectId)).filter((request) => request.collectionId === collectionId);
  const history = await api.history.list(); // newest first
  const calls = [];
  for (const request of requests) {
    setProgress(`Reading ${(calls.length + 1).toLocaleString()} of ${requests.length.toLocaleString()}…`);
    const last = history.find((entry) => entry.requestId === request.id && entry.status !== null);
    if (last) {
      const entry = await api.history.get(last.id);
      calls.push({ method: entry.definition.method, url: entry.definition.url, response: entry.result?.response });
    } else {
      const { definition } = await api.requests.get(request.id);
      calls.push({ method: definition.method, url: definition.url, response: null });
    }
  }
  return calls;
}
