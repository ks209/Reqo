import { lazy, Suspense, useCallback, useMemo, useState } from 'react';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { useBackendStatus } from '@/features/backend/useBackendStatus';
import { ClientPage } from '@/features/client/ClientPage';
import { createRequestStore } from '@/features/client/requestStore';
import { DashboardPage } from '@/features/dashboard/DashboardPage';
import { HistoryPage } from '@/features/history/HistoryPage';
import { InspectorPage } from '@/features/inspector/InspectorPage';
import { PendingPage } from '@/features/pending/PendingPage';
import { QuickOpen } from '@/features/quickOpen/QuickOpen';
import { useProjects } from '@/features/projects/useProjects';
import { SettingsPage } from '@/features/settings/SettingsPage';
import { useTheme } from '@/features/settings/useTheme';
import { useShortcuts } from '@/hooks/useShortcuts';
import { useStoredState } from '@/hooks/useStoredState';
import { AppShell } from '@/layouts/AppShell';
import { sections } from '@/layouts/sections';

// Loaded on the first visit, because the canvas is large and not everyone needs it.
const WorkflowsPage = lazy(() => import('@/features/workflows/WorkflowsPage'));
const MocksPage = lazy(() => import('@/features/mocks/MocksPage'));
const PlaygroundPage = lazy(() => import('@/features/playground/PlaygroundPage').then((module) => ({ default: module.PlaygroundPage })));

export function App() {
  // Reqo opens where it was left.
  const [storedSection, setActiveId] = useStoredState('reqo.section');
  const activeId = sections.some(({ id }) => id === storedSection) ? storedSection : sections[0].id;
  const [quickOpen, setQuickOpen] = useState(false);
  const [workflowWanted, setWorkflowWanted] = useState(null); // { id }, a workflow to open from elsewhere
  const [workflowsOpened, setWorkflowsOpened] = useState(false);
  if (activeId === 'workflows' && !workflowsOpened) setWorkflowsOpened(true);
  const [mockWanted, setMockWanted] = useState(null); // { id, projectId }, a mock to open from elsewhere
  const [mocksOpened, setMocksOpened] = useState(false);
  if (activeId === 'mocks' && !mocksOpened) setMocksOpened(true);
  const [store] = useState(createRequestStore);
  const [theme, setTheme] = useTheme();
  const backendStatus = useBackendStatus();
  const projectState = useProjects(backendStatus.state === 'ready');
  const [projectId, setProjectId] = useStoredState('reqo.project');
  const { projects } = projectState;
  const project = projects?.find(({ id }) => id === projectId) ?? projects?.[0] ?? null;

  useShortcuts(
    useMemo(
      () => ({
        ...Object.fromEntries(sections.map(({ id }, index) => [index + 1, () => setActiveId(id)])),
        p: () => setQuickOpen(true),
      }),
      [setActiveId],
    ),
  );

  /** Goes where the quick-open palette says. */
  const go = ({ kind, id }) => {
    if (kind === 'section') setActiveId(id);
    else if (kind === 'project') setProjectId(id);
    else if (kind === 'request') {
      setActiveId('client');
      store.open(id, project.id).catch(() => {}); // The client shows why it could not.
    } else if (kind === 'workflow') {
      setActiveId('workflows');
      setWorkflowWanted({ id });
    }
  };

  const openProject = ({ id }) => {
    setProjectId(id);
    setActiveId('client');
  };

  const [saveKey, setSaveKey] = useState(null); // a tab opened from elsewhere, to be saved at once

  /** Opens a request from another section in the client, and asks where to keep it when `save` is set. */
  const openRequest = ({ definition, notes }, { save = false } = {}) => {
    const key = store.importDefinition(store.activeKey, definition, notes.length > 0 ? `Opened without ${notes.join(', ')}.` : null);
    if (save) setSaveKey(key);
    setActiveId('client');
  };
  const saveAsked = useCallback(() => setSaveKey(null), []);
  // Grows when another section has added to a project, so that the client reads its collections again.
  const [workspaceVersion, setWorkspaceVersion] = useState(0);

  const section = sections.find(({ id }) => id === activeId);
  return (
    <AppShell activeId={activeId} onNavigate={setActiveId} backendStatus={backendStatus}>
      {/* Always mounted, so that visiting another section keeps the open requests. */}
      <ErrorBoundary name="The API client" hidden={activeId !== 'client'}>
        <ClientPage
          active={activeId === 'client'}
          store={store}
          backendStatus={backendStatus}
          projectState={projectState}
          project={project}
          onSelectProject={setProjectId}
          saveKey={saveKey}
          onSaveAsked={saveAsked}
          workspaceVersion={workspaceVersion}
        />
      </ErrorBoundary>
      {/* Kept once visited, with its undo history and any change that is still being saved. */}
      {workflowsOpened && (
        <ErrorBoundary name="Workflows" hidden={activeId !== 'workflows'}>
          <Suspense fallback={null}>
            <WorkflowsPage
              active={activeId === 'workflows'}
              backendStatus={backendStatus}
              projectState={projectState}
              project={project}
              onSelectProject={setProjectId}
              workflowWanted={workflowWanted}
            />
          </Suspense>
        </ErrorBoundary>
      )}
      {/* Kept once visited, like the workflows, so that a change still being saved is not lost. */}
      {mocksOpened && (
        <ErrorBoundary name="Mock Servers" hidden={activeId !== 'mocks'}>
          <Suspense fallback={null}>
            <MocksPage
              active={activeId === 'mocks'}
              backendStatus={backendStatus}
              projectState={projectState}
              project={project}
              onSelectProject={setProjectId}
              mockWanted={mockWanted}
            />
          </Suspense>
        </ErrorBoundary>
      )}
      {quickOpen && (
        <QuickOpen projects={projectState.projects} project={project} onChoose={go} onClose={() => setQuickOpen(false)} />
      )}
      <ErrorBoundary key={activeId} name={section.label}>
        {activeId === 'dashboard' && (
          <DashboardPage backendStatus={backendStatus} projectState={projectState} onOpenProject={openProject} />
        )}
        {activeId === 'inspector' && (
          <InspectorPage
            backendStatus={backendStatus}
            onOpenRequest={openRequest}
            projects={projectState.projects ?? []}
            projectId={project?.id ?? null}
            onSaved={() => setWorkspaceVersion((version) => version + 1)}
            onMockMade={(mock) => {
              setProjectId(mock.projectId);
              setMockWanted({ id: mock.id, projectId: mock.projectId });
              setActiveId('mocks');
            }}
          />
        )}
        {activeId === 'history' && <HistoryPage backendStatus={backendStatus} project={project} onOpenRequest={openRequest} />}
        {activeId === 'playground' && (
          <Suspense fallback={null}>
            <PlaygroundPage backendStatus={backendStatus} project={project} />
          </Suspense>
        )}
        {activeId === 'settings' && <SettingsPage theme={theme} onThemeChange={setTheme} />}
        {section.pending && <PendingPage section={section} />}
      </ErrorBoundary>
    </AppShell>
  );
}
