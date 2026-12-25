import { Columns2, Rows2, SlidersHorizontal, Sparkles, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Group, Panel, Separator, useDefaultLayout } from 'react-resizable-panels';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { NameDialog } from '@/components/NameDialog';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { BackendNotice } from '@/features/backend/BackendNotice';
import { CollectionTree } from '@/features/collections/CollectionTree';
import { useWorkspace } from '@/features/collections/useWorkspace';
import { EnvironmentsDialog } from '@/features/environments/EnvironmentsDialog';
import { SuggestionBar, SuggestionDialog } from '@/features/environments/VariableSuggestion';
import { CreateProjectDialog } from '@/features/projects/CreateProjectDialog';
import { RequestBar } from '@/features/requests/RequestBar';
import { RequestEditor } from '@/features/requests/RequestEditor';
import { ResponsePanel } from '@/features/requests/ResponsePanel';
import { useShortcuts } from '@/hooks/useShortcuts';
import { useStoredState } from '@/hooks/useStoredState';
import { isCurl, parseCurl } from '@/lib/curl-parse';
import { applyVariables, findVariables } from '@/lib/suggest-variables';
import { cn } from '@/lib/utils';
import { api } from '@/services/api';
import { ImportCurlDialog } from './ImportCurlDialog';
import { OpenRequests } from './OpenRequests';
import { tabTitle, useStore } from './requestStore';
import { SaveDialog } from './SaveDialog';

const NONE = [];
const NO_SHORTCUTS = {};
const environmentKey = (projectId) => `reqo.environment.${projectId ?? 'none'}`;

/**
 * Tests requests in tabs, and keeps them in a project's collections. Nothing needs a project until it is saved.
 *
 * @param store the open requests, from createRequestStore. Other sections can add to it.
 */
export function ClientPage({
  active,
  store,
  backendStatus,
  projectState,
  project,
  onSelectProject,
  saveKey,
  onSaveAsked,
  workspaceVersion = 0,
}) {
  const ready = backendStatus.state === 'ready';
  const { data, error, load } = useWorkspace(project?.id ?? null, ready);
  useEffect(() => {
    if (workspaceVersion > 0) load();
  }, [workspaceVersion, load]);
  useStore(store, () => store.version);
  const [storedEnvironmentId, setEnvironmentId] = useStoredState(environmentKey(project?.id));
  const [dialog, setDialog] = useState(null); // 'environments', 'curl', 'project', 'suggestions' or an element
  const [saving, setSaving] = useState(null); // { keys, closing, quitting }
  const [notice, setNotice] = useState(null);
  const [imported, setImported] = useState(null);
  const urlRef = useRef(null);
  const mayQuit = useRef(false);
  const sidebarLayout = useDefaultLayout({ id: 'reqo.sidebar', storage: localStorage });

  const keys = store.visibleKeys(project?.id);
  const tab = useStore(store, () => {
    const chosen = store.get(store.activeKey);
    return chosen && (!chosen.requestId || chosen.projectId === project?.id) ? chosen : store.get(keys.at(-1));
  });
  const environments = data?.environments ?? NONE;
  // The remembered environment may have been deleted.
  const environment = environments.find(({ id }) => id === storedEnvironmentId) ?? null;

  const noTabs = keys.length === 0;
  useEffect(() => {
    if (noTabs && store.visibleKeys(project?.id).length === 0) store.add();
  }, [noTabs, store, project?.id]);

  const newTab = useCallback(() => {
    store.add();
    setTimeout(() => urlRef.current?.focus()); // once the new tab is shown
  }, [store]);

  /** Runs an action and shows its failure above the request, or clears the last one. */
  const attempt = async (action) => {
    try {
      await action();
      setNotice(null);
    } catch (cause) {
      setNotice(Object.values(cause.fields ?? {})[0] ?? cause.message);
    }
  };

  const importCurl = (text) => {
    const { definition, notes } = parseCurl(text);
    store.importDefinition(tab.key, definition, notes.length > 0 ? `Imported from cURL, without ${notes.join(', ')}.` : null);
  };
  const pasteCurl = (text) => attempt(async () => importCurl(text));

  const closeTabs = (closed) => store.remove(closed, project?.id);
  const closeTabsOf = (requestIds) =>
    closeTabs(requestIds.map((id) => store.ofRequest(id)?.key).filter(Boolean));
  const requestClose = (key) => {
    if (store.isUnsaved(key)) setSaving({ keys: [key], closing: true });
    else closeTabs([key]);
  };
  const saveTab = () => {
    if (!tab.requestId) setSaving({ keys: [tab.key], closing: false });
    else if (store.isUnsaved(tab.key)) {
      attempt(async () => {
        await store.save(tab.key);
        await load();
      });
    }
  };
  /** Finishes what the save dialog was opened for. `place` is where quick tests were saved, if any. */
  const finishSaving = (place) => {
    setSaving(null);
    if (saving.quitting) {
      mayQuit.current = true;
      window.close();
      return;
    }
    // Show a saved request where it went, unless it is being closed.
    if (place && (!saving.closing || !project)) onSelectProject(place.projectId);
    if (saving.closing) closeTabs(saving.keys);
    load();
  };

  // Another section, such as the inspector, opened a request here and asked to save it.
  useEffect(() => {
    if (!active || !saveKey) return;
    onSaveAsked();
    if (!store.get(saveKey)) return;
    store.activate(saveKey);
    setDialog(null);
    setSaving({ keys: [saveKey], closing: false });
  }, [active, saveKey, onSaveAsked, store]);

  const unsaved = useStore(store, () => store.unsavedCount > 0);
  useCloseGuard(unsaved, mayQuit, () => {
    setDialog(null);
    setSaving((now) => (now?.quitting ? now : { keys: store.unsavedKeys(), closing: true, quitting: true }));
  });

  // --- environments from values in the request

  const suggestions = useMemo(() => (tab ? findVariables(tab.definition) : NONE), [tab]);
  const applySuggestions = ({ projectId, environmentId, names }) => {
    store.patch(tab.key, { definition: applyVariables(tab.definition, names) });
    localStorage.setItem(environmentKey(projectId), environmentId);
    onSelectProject(projectId);
    load();
  };

  const sendTab = () => ready && store.send(tab.key, environment?.id ?? null, project?.id ?? null);
  useShortcuts(
    active && tab
      ? {
          s: saveTab,
          enter: sendTab,
          t: () => newTab(),
          w: () => requestClose(tab.key),
          tab: () => store.activate(keys[(keys.indexOf(tab.key) + 1) % keys.length]),
          l: () => urlRef.current?.select(),
        }
      : NO_SHORTCUTS,
  );
  usePaste(active && !dialog && !saving, pasteCurl);

  const closeDialog = () => setDialog(null);
  const treeActions = {
    importApi: () =>
      attempt(async () => {
        const result = await api.transfer.importApi(project.id);
        if (!result) return;
        await load();
        if (result.firstRequestId) await store.open(result.firstRequestId, project.id);
        setImported(describeImport(result));
      }),
    openRequest: (id) => attempt(() => store.open(id, project.id)),
    newCollection: () =>
      setDialog(
        <NameDialog
          title="New collection"
          submitLabel="Create collection"
          onClose={closeDialog}
          onSubmit={async (name) => {
            await api.collections.create(project.id, name);
            await load();
          }}
        />,
      ),
    renameCollection: (collection) =>
      setDialog(
        <NameDialog
          title="Rename collection"
          submitLabel="Rename"
          initialName={collection.name}
          onClose={closeDialog}
          onSubmit={async (name) => {
            await api.collections.rename(collection.id, name);
            await load();
          }}
        />,
      ),
    deleteCollection: (collection) => {
      const inside = data.requests.filter(({ collectionId }) => collectionId === collection.id).map(({ id }) => id);
      setDialog(
        <ConfirmDialog
          title={`Delete ${collection.name}?`}
          description={`This also deletes the ${inside.length} request${inside.length === 1 ? '' : 's'} inside. It cannot be undone.`}
          confirmLabel="Delete collection"
          onClose={closeDialog}
          onConfirm={async () => {
            await api.collections.delete(collection.id);
            closeTabsOf(inside);
            await load();
          }}
        />,
      );
    },
    deleteRequest: (request) =>
      setDialog(
        <ConfirmDialog
          title={`Delete ${request.name}?`}
          description="It cannot be undone."
          confirmLabel="Delete request"
          onClose={closeDialog}
          onConfirm={async () => {
            await api.requests.delete(request.id);
            closeTabsOf([request.id]);
            await load();
          }}
        />,
      ),
  };

  return (
    <div hidden={!active} className="min-h-0 flex-1 pr-2">
      <Group orientation="horizontal" {...sidebarLayout}>
        <Panel id="sidebar" defaultSize={240} minSize={190} maxSize={420} groupResizeBehavior="preserve-pixel-size">
          <div className="flex h-full flex-col">
            <OpenRequests
              store={store}
              keys={keys}
              activeKey={tab?.key}
              onClose={requestClose}
              onNew={() => newTab()}
              onImport={() => setDialog('curl')}
            />
            <CollectionTree
              projects={projectState.projects}
              project={project}
              onSelectProject={onSelectProject}
              onNewProject={() => setDialog('project')}
              data={data}
              error={error}
              onRetry={load}
              store={store}
              activeRequestId={tab?.requestId}
              actions={treeActions}
            />
          </div>
        </Panel>
        <ResizeHandle className="w-2" />
        <Panel id="requests" minSize={420}>
          <div className="h-full pt-2">
            <div className="flex h-full flex-col overflow-hidden rounded-xl border bg-background">
              {backendStatus.state === 'failed' && <BackendNotice status={backendStatus} />}
              {notice && <Banner role="alert" className="text-destructive" text={notice} onClose={() => setNotice(null)} />}
              {imported && <Banner role="status" text={imported} onClose={() => setImported(null)} />}
              {tab && (
                <RequestView
                  key={tab.key}
                  tab={tab}
                  unsaved={store.isUnsaved(tab.key)}
                  ready={ready}
                  collectionName={collectionOf(data, tab)?.name}
                  variables={environment?.variables ?? NONE}
                  environmentId={environment?.id ?? null}
                  onChange={(changes) => store.patch(tab.key, changes)}
                  onSave={saveTab}
                  onSend={sendTab}
                  onCancel={() => store.cancel(tab.key)}
                  onPasteCurl={pasteCurl}
                  urlRef={urlRef}
                  suggestions={projectState.projects ? suggestions : NONE}
                  onReviewSuggestions={() => setDialog('suggestions')}
                >
                  {data && (
                    <>
                      <Select
                        aria-label="Environment"
                        className="w-40 shrink-0"
                        value={environment?.id ?? ''}
                        onChange={(event) => setEnvironmentId(event.target.value || null)}
                      >
                        <option value="">No environment</option>
                        {environments.map(({ id, name }) => (
                          <option key={id} value={id}>
                            {name}
                          </option>
                        ))}
                      </Select>
                      <Button
                        variant="ghost"
                        size="icon"
                        title="Environments"
                        aria-label="Environments"
                        onClick={() => setDialog('environments')}
                      >
                        <SlidersHorizontal />
                      </Button>
                    </>
                  )}
                </RequestView>
              )}
            </div>
          </div>
        </Panel>
      </Group>

      {saving ? (
        <SaveDialog
          key={saving.quitting ? 'quitting' : saving.keys[0]}
          store={store}
          keys={saving.keys}
          closing={saving.closing}
          projects={projectState.projects}
          projectId={project?.id}
          onCreateProject={projectState.create}
          onDone={finishSaving}
          onCancel={() => setSaving(null)}
        />
      ) : dialog === 'environments' ? (
        <EnvironmentsDialog
          projectId={project.id}
          environments={environments}
          initialId={environment?.id}
          onChanged={load}
          onClose={closeDialog}
        />
      ) : dialog === 'suggestions' ? (
        <SuggestionDialog
          suggestions={suggestions}
          environments={environments}
          selectedId={environment?.id}
          projectId={project?.id ?? null}
          onCreateProject={projectState.create}
          onApply={applySuggestions}
          onClose={closeDialog}
        />
      ) : dialog === 'curl' ? (
        <ImportCurlDialog onImport={importCurl} onClose={closeDialog} />
      ) : dialog === 'project' ? (
        <CreateProjectDialog
          open
          onOpenChange={closeDialog}
          onCreate={async (input) => onSelectProject((await projectState.create(input)).id)}
        />
      ) : (
        dialog
      )}
    </div>
  );
}

/** `children` are extra controls for the header. */
function RequestView({
  tab,
  unsaved,
  ready,
  collectionName,
  variables,
  environmentId,
  onChange,
  onSave,
  onSend,
  onCancel,
  onPasteCurl,
  urlRef,
  suggestions,
  onReviewSuggestions,
  children,
}) {
  const [position, setPosition] = useStoredState('reqo.response-position');
  const below = position === 'below';
  const splitLayout = useDefaultLayout({ id: `reqo.response-${below ? 'below' : 'beside'}`, storage: localStorage });
  const { definition } = tab;
  const answered = tab.sending || tab.result !== null;
  // Esc stops a send that takes too long, wherever the focus is.
  useEffect(() => {
    if (!tab.sending) return undefined;
    const onKey = (event) => event.key === 'Escape' && onCancel();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tab.sending, onCancel]);
  // Offered once the request has proved useful, and not again for a server where the answer was "Not now".
  const [storedDismissals, setDismissals] = useStoredState('reqo.suggestions-dismissed');
  const dismissals = storedDismissals?.split(' ') ?? NONE;
  const address = suggestions.find(({ id }) => id === 'url')?.value;
  const offer = address && (tab.imported || tab.result?.response) && !dismissals.includes(address);
  const changeDefinition = (next) => onChange({ definition: next });
  const moveLabel = below ? 'Show the response beside the request' : 'Show the response below the request';

  return (
    <>
      {tab.note && <Banner role="status" text={tab.note} onClose={() => onChange({ note: null })} />}
      <div className="flex h-12 shrink-0 items-center gap-1 px-3">
        {tab.requestId ? (
          <>
            <span className="max-w-48 shrink-0 truncate pl-1 text-muted-foreground">{collectionName}</span>
            <span className="pl-1 text-muted-foreground">/</span>
            <Input
              aria-label="Request name"
              className="h-7 min-w-0 border-transparent bg-transparent px-1.5 font-medium hover:border-input"
              value={tab.name}
              onChange={(event) => onChange({ name: event.target.value })}
            />
          </>
        ) : (
          <p className="min-w-0 flex-1 truncate pl-1">
            <span className="font-medium">{tabTitle(tab)}</span>
            <span className="ml-2 text-muted-foreground">Quick test, not saved</span>
          </p>
        )}
        {suggestions.length > 0 && !offer && (
          <Button variant="ghost" size="icon" title="Set up variables" aria-label="Set up variables" onClick={onReviewSuggestions}>
            <Sparkles />
          </Button>
        )}
        {children}
        {answered && (
          <Button variant="ghost" size="icon" title={moveLabel} aria-label={moveLabel} onClick={() => setPosition(below ? null : 'below')}>
            {below ? <Columns2 /> : <Rows2 />}
          </Button>
        )}
        <Button variant="outline" disabled={!unsaved} title="Save (Ctrl+S)" onClick={onSave}>
          Save
        </Button>
      </div>
      <RequestBar
        definition={definition}
        sending={tab.sending}
        disabled={!ready}
        onChange={changeDefinition}
        onSend={onSend}
        onCancel={onCancel}
        onPasteCurl={onPasteCurl}
        urlRef={urlRef}
      />
      {offer && (
        <SuggestionBar
          suggestions={suggestions}
          onReview={onReviewSuggestions}
          onDismiss={() => setDismissals([...dismissals.slice(-49), address].join(' '))}
        />
      )}
      <div className="min-h-0 flex-1 border-t">
        <Group key={position} orientation={below ? 'vertical' : 'horizontal'} {...splitLayout}>
          <Panel id="request" minSize={below ? 130 : 260}>
            <section aria-label="Request" className="h-full">
              <RequestEditor
                definition={definition}
                part={tab.part}
                variables={variables}
                environmentId={environmentId}
                onChange={changeDefinition}
                onPartChange={(part) => onChange({ part })}
              />
            </section>
          </Panel>
          {answered && (
            <>
              <ResizeHandle className={cn('bg-border', below ? 'h-px' : 'w-px')} />
              <Panel id="response" minSize={below ? 130 : 260}>
                <ResponsePanel sending={tab.sending} result={tab.result} previous={tab.previous} progress={tab.progress} onCancel={onCancel} />
              </Panel>
            </>
          )}
        </Group>
      </div>
    </>
  );
}

function ResizeHandle({ className }) {
  return (
    <Separator
      className={cn('outline-none hover:bg-ring/60 focus-visible:bg-ring data-[separator=active]:bg-ring', className)}
    />
  );
}

/** What an import added, and what it left out. */
export function describeImport({ requests, environmentIds, fileName, kind, warnings }) {
  const parts = [];
  if (requests) parts.push(`${requests} request${requests === 1 ? '' : 's'}`);
  if (environmentIds.length) parts.push(`${environmentIds.length === 1 ? 'an environment' : `${environmentIds.length} environments`}`);
  return [`Imported ${parts.join(' and ')} from ${fileName} (${kind}).`, ...warnings].join(' ');
}

function Banner({ role, className, text, onClose }) {
  return (
    <div role={role} className={cn('flex shrink-0 items-center gap-2 border-b bg-muted px-4 py-1.5', className)}>
      <p className="min-w-0 flex-1 select-text">{text}</p>
      <Button variant="ghost" size="icon-sm" aria-label="Dismiss" onClick={onClose}>
        <X />
      </Button>
    </div>
  );
}

function collectionOf(data, tab) {
  const saved = data?.requests.find(({ id }) => id === tab.requestId);
  return saved && data.collections.find(({ id }) => id === saved.collectionId);
}

/** While something is unsaved, closing the window asks in the page first, until `mayQuit` is set. */
function useCloseGuard(unsaved, mayQuit, onAsk) {
  const ask = useRef(onAsk);
  useEffect(() => {
    ask.current = onAsk;
  });
  useEffect(() => {
    if (!unsaved) return undefined;
    const onBeforeUnload = (event) => {
      if (mayQuit.current) {
        mayQuit.current = false; // It covers this one close, in case something else keeps the window open.
        return;
      }
      event.preventDefault();
      ask.current();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [unsaved, mayQuit]);
}

/** Imports a cURL command pasted anywhere on the page, except into a text field. */
function usePaste(enabled, onCurl) {
  const latest = useRef(onCurl);
  useEffect(() => {
    latest.current = onCurl;
  });
  useEffect(() => {
    if (!enabled) return undefined;
    const onPaste = (event) => {
      if (event.target.closest?.('input, textarea, [contenteditable="true"], .monaco-editor')) return;
      const text = event.clipboardData?.getData('text') ?? '';
      if (isCurl(text)) latest.current(text);
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, [enabled]);
}
