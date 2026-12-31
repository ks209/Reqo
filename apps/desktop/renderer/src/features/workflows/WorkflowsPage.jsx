import { Plus } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { NameDialog } from '@/components/NameDialog';
import { RowMenu } from '@/components/RowMenu';
import { Button } from '@/components/ui/button';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { BackendNotice } from '@/features/backend/BackendNotice';
import { useWorkspace } from '@/features/collections/useWorkspace';
import { CreateProjectDialog } from '@/features/projects/CreateProjectDialog';
import { ProjectPicker } from '@/features/projects/ProjectPicker';
import { cn } from '@/lib/utils';
import { api } from '@/services/api';
import { useSaveBeforeClose } from '@/hooks/useSaveBeforeClose';
import { useWorkspaceChanges } from '@/services/workspaceChanges';
import { WorkflowEditor } from './WorkflowEditor';

/** The workflows of a project and an editor for one of them. Nothing here needs to be saved by hand. */
export default function WorkflowsPage({ active, backendStatus, projectState, project, onSelectProject, workflowWanted }) {
  const ready = backendStatus.state === 'ready';
  const projectId = project?.id ?? null;
  const { data: workspace } = useWorkspace(projectId, ready && active);
  const [loaded, setLoaded] = useState(null); // { projectId, workflows }
  const [open, setOpen] = useState(null); // the workflow being edited, as loaded
  const [error, setError] = useState(null);
  const [dialog, setDialog] = useState(null);
  const changes = useWorkspaceChanges();
  const saver = useRef(null);
  const workflows = loaded?.projectId === projectId ? loaded.workflows : null;
  const shown = open?.projectId === projectId ? open : null;

  const load = useCallback(async () => {
    try {
      setLoaded({ projectId, workflows: await api.workflows.list(projectId) });
      setError(null);
    } catch (cause) {
      setError(cause.message);
    }
  }, [projectId]);

  useEffect(() => {
    if (ready && active && projectId) load();
  }, [ready, active, projectId, load, changes.revision]);

  const openId = open?.id;
  // An assistant changed a workflow: the open one is saved, then shown as it now is.
  useEffect(() => {
    if (!openId || !changes.operation?.startsWith('workflows:')) return undefined;
    let current = true;
    (async () => {
      if (saver.current && !(await saver.current.flush())) return;
      let workflow = null;
      try {
        workflow = await api.workflows.get(openId);
      } catch {
        // Deleted.
      }
      if (!current) return;
      setOpen((now) =>
        now?.id !== openId ? now : workflow && { ...workflow, projectId: now.projectId, reloads: (now.reloads ?? 0) + 1 },
      );
    })().catch(() => {});
    return () => {
      current = false;
    };
  }, [openId, changes]);
  // Another section may have deleted or renamed requests, which changes what the steps need.
  useEffect(() => {
    if (!ready || !active || !openId) return undefined;
    let current = true;
    (async () => {
      if (!(await saver.current?.flush())) return;
      const { problems } = await api.workflows.get(openId);
      if (current) setOpen((now) => (now?.id === openId ? { ...now, problems } : now));
    })().catch(() => {}); // The next save brings them too.
    return () => {
      current = false;
    };
  }, [ready, active, openId]);

  /** Opens a workflow once the current one is saved. If that fails, the editor says so and stays. */
  const openWorkflow = async (id) => {
    if (id === shown?.id || (saver.current && !(await saver.current.flush()))) return;
    try {
      const workflow = await api.workflows.get(id);
      setOpen({ ...workflow, projectId });
      setError(null);
    } catch (cause) {
      setError(cause.message);
    }
  };
  // Asked for elsewhere, such as in the quick-open palette.
  useEffect(() => {
    if (workflowWanted) openWorkflow(workflowWanted.id);
    // Only when a new one is asked for: openWorkflow changes at every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workflowWanted]);

  const save = async (id, workflow) => {
    const saved = await api.workflows.update(id, workflow);
    setLoaded((now) => now && { ...now, workflows: now.workflows.map((item) => (item.id === id ? { id, name: saved.name } : item)) });
    return saved;
  };

  const closeDialog = () => setDialog(null);
  const newWorkflow = () =>
    setDialog(
      <NameDialog
        title="New workflow"
        submitLabel="Create workflow"
        onClose={closeDialog}
        onSubmit={async (name) => {
          const { id } = await api.workflows.create(projectId, name);
          await load();
          await openWorkflow(id);
        }}
      />,
    );
  const deleteWorkflow = ({ id, name }) =>
    setDialog(
      <ConfirmDialog
        title={`Delete ${name}?`}
        description="This deletes the workflow and its steps. It cannot be undone."
        confirmLabel="Delete workflow"
        onClose={closeDialog}
        onConfirm={async () => {
          if (id === open?.id) await saver.current?.flush();
          await api.workflows.delete(id);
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
        description="The last changes to the workflow could not be saved, and will be lost."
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
        <nav aria-label="Workflows" className="flex w-56 shrink-0 flex-col pr-2">
          <ProjectPicker projects={projectState.projects} project={project} onSelect={onSelectProject} onNew={newProject} />
          {projectState.projects && !project && (
            <p className="px-3 py-1 text-muted-foreground">Create a project first. Workflows use its saved requests.</p>
          )}
          {workflows && (
            <>
              <div className="flex h-8 shrink-0 items-center justify-between pr-1 pl-3 text-muted-foreground">
                <h2 className="text-xs font-medium">Workflows</h2>
                <Button variant="ghost" size="icon-sm" title="New workflow" aria-label="New workflow" onClick={newWorkflow}>
                  <Plus />
                </Button>
              </div>
              <ul className="min-h-0 flex-1 overflow-auto pb-2">
                {workflows.map((workflow) => (
                  <li
                    key={workflow.id}
                    className={cn('group flex h-8 items-center rounded-md pr-1 hover:bg-accent', workflow.id === shown?.id && 'bg-accent')}
                  >
                    <button
                      type="button"
                      aria-current={workflow.id === shown?.id ? 'true' : undefined}
                      title={workflow.name}
                      className="h-full min-w-0 flex-1 truncate rounded-md pl-3 text-left"
                      onClick={() => openWorkflow(workflow.id)}
                    >
                      {workflow.name}
                    </button>
                    <RowMenu label={`Options for ${workflow.name}`}>
                      <DropdownMenuItem onSelect={() => deleteWorkflow(workflow)}>Delete</DropdownMenuItem>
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
            <div className="min-h-0 flex-1">
              {shown ? (
                <WorkflowEditor
                  key={`${shown.id}:${shown.reloads ?? 0}`}
                  workflow={shown}
                  active={active && !dialog}
                  save={(workflow) => save(shown.id, workflow)}
                  saverRef={saver}
                  workspace={workspace}
                />
              ) : (
                workflows && (
                  <div className="grid h-full place-content-center justify-items-center gap-3 text-center">
                    <p className="max-w-80 text-muted-foreground">
                      {workflows.length > 0
                        ? 'Choose a workflow on the left.'
                        : 'A workflow runs your saved requests in order, and passes values from one to the next.'}
                    </p>
                    {workflows.length === 0 && <Button onClick={newWorkflow}>Create a workflow</Button>}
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
