import { ChevronRight, FolderPlus, Import } from 'lucide-react';
import { useState } from 'react';
import { RowMenu } from '@/components/RowMenu';
import { Button } from '@/components/ui/button';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { useStore } from '@/features/client/requestStore';
import { ProjectPicker } from '@/features/projects/ProjectPicker';
import { METHOD_COLORS, SHORT_METHODS } from '@/features/requests/definition';
import { cn } from '@/lib/utils';

/** The current project and its collections. `store` supplies the edited names and methods of open requests. */
export function CollectionTree({
  projects,
  project,
  onSelectProject,
  onNewProject,
  data,
  error,
  onRetry,
  store,
  activeRequestId,
  actions,
}) {
  return (
    <nav aria-label="Collections" className="flex min-h-0 flex-1 flex-col">
      <ProjectPicker projects={projects} project={project} onSelect={onSelectProject} onNew={onNewProject} />
      {project && data && (
        <>
          <div className="flex h-8 shrink-0 items-center justify-between pr-1 pl-3 text-muted-foreground">
            <h2 className="text-xs font-medium">Collections</h2>
            <span className="flex">
              <Button variant="ghost" size="icon-sm" title="Import an OpenAPI, Swagger or Postman file" aria-label="Import OpenAPI or Postman" onClick={actions.importApi}>
                <Import />
              </Button>
              <Button variant="ghost" size="icon-sm" title="New collection" aria-label="New collection" onClick={actions.newCollection}>
                <FolderPlus />
              </Button>
            </span>
          </div>
          <div className="min-h-0 flex-1 overflow-auto pb-2">
            {data.collections.length === 0 && (
              <p className="px-3 py-1 text-muted-foreground">Save a request to start a collection.</p>
            )}
            {data.collections.map((collection) => (
              <Collection
                key={collection.id}
                collection={collection}
                requests={data.requests.filter(({ collectionId }) => collectionId === collection.id)}
                store={store}
                activeRequestId={activeRequestId}
                actions={actions}
              />
            ))}
          </div>
        </>
      )}
      {projects && !project && (
        <p className="px-3 py-1 text-muted-foreground">
          Test anything without one. When you save a request, you choose the project and collection for it.
        </p>
      )}
      {error && (
        <div role="alert" className="space-y-2 px-3 py-2">
          <p>Collections could not be loaded. {error}</p>
          <Button variant="outline" onClick={onRetry}>
            Try again
          </Button>
        </div>
      )}
    </nav>
  );
}

function Collection({ collection, requests, store, activeRequestId, actions }) {
  const [open, setOpen] = useState(true);
  return (
    <section aria-label={collection.name}>
      <div className="group flex h-8 items-center rounded-md pr-1 hover:bg-accent">
        <h3 className="flex h-full min-w-0 flex-1">
          <button
            type="button"
            aria-expanded={open}
            title={collection.name}
            onClick={() => setOpen(!open)}
            className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md pl-2 text-left font-medium"
          >
            <ChevronRight className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform', open && 'rotate-90')} />
            <span className="truncate">{collection.name}</span>
            <span className="text-xs font-normal text-muted-foreground tabular-nums">{requests.length}</span>
          </button>
        </h3>
        <RowMenu label={`Options for ${collection.name}`}>
          <DropdownMenuItem onSelect={() => actions.renameCollection(collection)}>Rename</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => actions.deleteCollection(collection)}>Delete</DropdownMenuItem>
        </RowMenu>
      </div>
      {open && (
        <ul>
          {requests.map((request) => (
            <SavedRequest key={request.id} saved={request} store={store} active={request.id === activeRequestId} actions={actions} />
          ))}
        </ul>
      )}
    </section>
  );
}

function SavedRequest({ saved, store, active, actions }) {
  const tab = useStore(store, () => store.ofRequest(saved.id));
  const name = tab?.name ?? saved.name;
  const method = tab?.definition.method ?? saved.method;
  return (
    <li
      className={cn(
        // Rows out of view are skipped when drawing, which keeps long collections fast.
        'group flex h-8 items-center rounded-md pr-1 [contain-intrinsic-size:auto_32px] [content-visibility:auto] hover:bg-accent',
        active && 'bg-accent',
      )}
    >
      <button
        type="button"
        aria-current={active ? 'true' : undefined}
        title={name}
        onClick={() => actions.openRequest(saved.id)}
        className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-md pl-7 text-left"
      >
        <span className={cn('w-9 shrink-0 font-mono text-[10px] font-semibold', METHOD_COLORS[method])}>
          {SHORT_METHODS[method] ?? method}
        </span>
        <span className={cn('truncate', !active && 'text-muted-foreground group-hover:text-foreground')}>{name}</span>
      </button>
      <RowMenu label={`Options for ${name}`}>
        <DropdownMenuItem onSelect={() => actions.deleteRequest({ ...saved, name })}>Delete</DropdownMenuItem>
      </RowMenu>
    </li>
  );
}
