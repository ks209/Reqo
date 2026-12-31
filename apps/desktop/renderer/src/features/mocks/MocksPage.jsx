import { Plus } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { RowMenu } from '@/components/RowMenu';
import { Button } from '@/components/ui/button';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { BackendNotice } from '@/features/backend/BackendNotice';
import { CreateProjectDialog } from '@/features/projects/CreateProjectDialog';
import { ProjectPicker } from '@/features/projects/ProjectPicker';
import { useSaveBeforeClose } from '@/hooks/useSaveBeforeClose';
import { cn } from '@/lib/utils';
import { api } from '@/services/api';
import { MockEditor } from './MockEditor';
import { DEFAULT_PORT, NewMockDialog } from './NewMockDialog';

/** The mock servers of a project, and an editor for one of them. Nothing here needs to be saved by hand. */
export default function MocksPage({ active, backendStatus, projectState, project, onSelectProject, mockWanted }) {
  const ready = backendStatus.state === 'ready';
  const projectId = project?.id ?? null;
  const [loaded, setLoaded] = useState(null); // { projectId, mocks }
  const [open, setOpen] = useState(null); // the mock being edited, as loaded
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [dialog, setDialog] = useState(null);
  const saver = useRef(null);
  const mocks = loaded?.projectId === projectId ? loaded.mocks : null;
  const shown = open?.projectId === projectId ? open : null;

  const load = useCallback(async () => {
    try {
      setLoaded({ projectId, mocks: await api.mocks.list(projectId) });
      setError(null);
    } catch (cause) {
      setError(cause.message);
    }
  }, [projectId]);

  useEffect(() => {
    if (ready && active && projectId) load();
  }, [ready, active, projectId, load]);

  /** Opens a mock once the current one is saved. If that fails, the editor says so and stays. */
  const openMock = async (id) => {
    if (id === shown?.id || (saver.current && !(await saver.current.flush()))) return;
    try {
      setOpen({ ...(await api.mocks.get(id)), projectId });
      setError(null);
      setNotice(null);
    } catch (cause) {
      setError(cause.message);
    }
  };
  // Asked for elsewhere, such as after the inspector made one.
  useEffect(() => {
    if (mockWanted && mockWanted.projectId === projectId) openMock(mockWanted.id);
    // Only when a new one is asked for: openMock changes at every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mockWanted, projectId]);

  const changed = useCallback((summary) => {
    setLoaded((now) => now && { ...now, mocks: now.mocks.map((item) => (item.id === summary.id ? summary : item)) });
  }, []);

  const closeDialog = () => setDialog(null);
  const nextPort = () => Math.max(DEFAULT_PORT - 1, ...(mocks ?? []).map(({ port }) => port)) + 1;
  const newMock = () =>
    setDialog(
      <NewMockDialog
        projects={projectState.projects ?? []}
        projectId={projectId}
        port={nextPort()}
        onClose={closeDialog}
        onDone={async (mock, message) => {
          closeDialog();
          await load();
          await openMock(mock.id);
          setNotice(message);
        }}
      />,
    );
  const deleteMock = ({ id, name }) =>
    setDialog(
      <ConfirmDialog
        title={`Delete ${name}?`}
        description="This stops it, and deletes its routes, resources and scenarios. It cannot be undone."
        confirmLabel="Delete mock"
        onClose={closeDialog}
        onConfirm={async () => {
          if (id === open?.id) await saver.current?.flush();
          await api.mocks.delete(id);
          if (id === open?.id) setOpen(null);
          await load();
        }}
      />,
    );
  const newProject = () =>
    setDialog(
      <CreateProjectDialog
        open
        onOpenChange={closeDialog}
        onCreate={async (input) => onSelectProject((await projectState.create(input)).id)}
      />,
    );

  useSaveBeforeClose(saver, () =>
    setDialog(
      <ConfirmDialog
        title="Close without saving?"
        description="The last changes to the mock could not be saved, and will be lost."
        confirmLabel="Close anyway"
        onClose={closeDialog}
        onConfirm={async () => {
          saver.current = null;
          window.close();
        }}
      />,
    ),
  );

  return (
    <div hidden={!active} className="min-h-0 flex-1 pr-2">
      <div className="flex h-full">
        <nav aria-label="Mock servers" className="flex w-56 shrink-0 flex-col pr-2">
          <ProjectPicker projects={projectState.projects} project={project} onSelect={onSelectProject} onNew={newProject} />
          {projectState.projects && !project && <p className="px-3 py-1 text-muted-foreground">Create a project first.</p>}
          {mocks && (
            <>
              <div className="flex h-8 shrink-0 items-center justify-between pr-1 pl-3 text-muted-foreground">
                <h2 className="text-xs font-medium">Mock servers</h2>
                <Button variant="ghost" size="icon-sm" title="New mock server" aria-label="New mock server" onClick={newMock}>
                  <Plus />
                </Button>
              </div>
              <ul className="min-h-0 flex-1 overflow-auto pb-2">
                {mocks.map((mock) => (
                  <li key={mock.id} className={cn('group flex h-8 items-center rounded-md pr-1 hover:bg-accent', mock.id === shown?.id && 'bg-accent')}>
                    <button
                      type="button"
                      aria-current={mock.id === shown?.id ? 'true' : undefined}
                      title={`${mock.name}, port ${mock.port}${mock.running ? ', running' : ''}`}
                      className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-md pl-3 text-left"
                      onClick={() => openMock(mock.id)}
                    >
                      <span
                        aria-label={mock.running ? 'Running' : 'Stopped'}
                        className={cn('size-1.5 shrink-0 rounded-full', mock.running ? 'bg-success' : 'bg-muted-foreground/40')}
                      />
                      <span className="truncate">{mock.name}</span>
                      <span className="ml-auto font-mono text-xs text-muted-foreground">{mock.port}</span>
                    </button>
                    <RowMenu label={`Options for ${mock.name}`}>
                      <DropdownMenuItem onSelect={() => deleteMock(mock)}>Delete</DropdownMenuItem>
                    </RowMenu>
                  </li>
                ))}
              </ul>
            </>
          )}
          {error && (
            <div role="alert" className="space-y-2 px-3 py-2">
              <p>{error}</p>
              <Button variant="outline" onClick={load}>
                Try again
              </Button>
            </div>
          )}
        </nav>
        <div className="min-w-0 flex-1 pt-2">
          <div className="flex h-full flex-col overflow-hidden rounded-xl border bg-background">
            {backendStatus.state === 'failed' && <BackendNotice status={backendStatus} />}
            {notice && (
              <p role="status" className="border-b px-3 py-1.5 text-muted-foreground">
                {notice}
              </p>
            )}
            <div className="min-h-0 flex-1">
              {shown ? (
                <MockEditor key={shown.id} mock={shown} active={active && !dialog} saverRef={saver} onChanged={changed} />
              ) : (
                mocks && (
                  <div className="grid h-full place-content-center justify-items-center gap-3 text-center">
                    <p className="max-w-96 text-muted-foreground">
                      {mocks.length > 0
                        ? 'Choose a mock server on the left.'
                        : 'A mock server stands in for an API that is not ready or not reachable. It runs on this computer, on 127.0.0.1, while you need it.'}
                    </p>
                    {mocks.length === 0 && <Button onClick={newMock}>Create a mock server</Button>}
                  </div>
                )
              )}
            </div>
          </div>
        </div>
      </div>
      {dialog}
    </div>
  );
}
