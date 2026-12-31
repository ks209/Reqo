import { FolderOpen, Plus, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { BackendNotice } from '@/features/backend/BackendNotice';
import { CreateProjectDialog } from '@/features/projects/CreateProjectDialog';
import { ProjectTable } from '@/features/projects/ProjectTable';
import { useShortcuts } from '@/hooks/useShortcuts';
import { Page } from '@/layouts/AppShell';
import { cn } from '@/lib/utils';
import { api } from '@/services/api';

/** @param projectState the result of useProjects */
export function DashboardPage({ backendStatus, projectState, onOpenProject }) {
  const ready = backendStatus.state === 'ready';
  const { projects, error, load, create } = projectState;
  const [creating, setCreating] = useState(false);
  // { text, failed }: what the last import or export did.
  const [message, setMessage] = useState(null);
  const transfer = async (action) => {
    try {
      const text = await action();
      if (text) setMessage({ text, failed: false });
    } catch (cause) {
      setMessage({ text: Object.values(cause.fields ?? {})[0] ?? cause.message, failed: true });
    }
  };
  const openFromFiles = () =>
    transfer(async () => {
      const project = await api.transfer.importProject();
      if (!project) return null;
      await load();
      const kept = project.secretsKept
        ? ` Its ${project.secretsKept === 1 ? 'secret variable took its value' : `${project.secretsKept} secret variables took their values`} from “${project.keptFrom}”.`
        : '';
      return `Opened “${project.name}” from its files.${kept} Fill in the other passwords, tokens and secret variables: exports leave them out.`;
    });
  const exportProject = (project) =>
    transfer(async () => {
      const folder = await api.transfer.exportProject(project.id);
      return folder && `Exported “${project.name}” to ${folder}. Passwords, tokens and secret variables were left out.`;
    });
  useShortcuts(useMemo(() => ({ n: () => ready && setCreating(true) }), [ready]));

  return (
    <>
      <Page
        title="Projects"
        actions={
          <div className="flex gap-2">
            <Button variant="outline" disabled={!ready} title="Open a project folder exported from Reqo" onClick={openFromFiles}>
              <FolderOpen /> Open from files
            </Button>
            <Button disabled={!ready} title="New project (Ctrl+N)" onClick={() => setCreating(true)}>
              <Plus /> New project
            </Button>
          </div>
        }
      >
        {message && (
          <div role={message.failed ? 'alert' : 'status'} className={cn('flex items-center gap-2 border-b bg-muted px-6 py-1.5', message.failed && 'text-destructive')}>
            <p className="min-w-0 flex-1 select-text">{message.text}</p>
            <Button variant="ghost" size="icon-sm" aria-label="Dismiss" onClick={() => setMessage(null)}>
              <X />
            </Button>
          </div>
        )}
        {ready ? (
          <ProjectList projects={projects} error={error} onRetry={load} onOpen={onOpenProject} onExport={exportProject} />
        ) : (
          <BackendNotice status={backendStatus} />
        )}
      </Page>
      {/* Outside the ready check, so a backend restart does not discard what was typed. */}
      <CreateProjectDialog open={creating} onOpenChange={setCreating} onCreate={create} />
    </>
  );
}

function ProjectList({ projects, error, onRetry, onOpen, onExport }) {
  if (error) {
    return (
      <div role="alert" className="space-y-3 px-6 py-10">
        <p>Projects could not be loaded. {error}</p>
        <Button variant="outline" onClick={onRetry}>
          Try again
        </Button>
      </div>
    );
  }
  if (!projects) return <p className="px-6 py-10 text-muted-foreground">Loading projects…</p>;
  if (projects.length === 0) {
    return (
      <div className="px-6 py-10">
        <p className="font-medium">No projects yet</p>
        <p className="mt-1 text-muted-foreground">Create one to get started. It is stored on this computer only.</p>
      </div>
    );
  }
  return <ProjectTable projects={projects} onOpen={onOpen} onExport={onExport} />;
}
