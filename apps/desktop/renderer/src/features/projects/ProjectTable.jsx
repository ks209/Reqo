import { FolderDown } from 'lucide-react';
import { Button } from '@/components/ui/button';

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** @param onExport writes a project as plain files, to keep in git or share */
export function ProjectTable({ projects, onOpen, onExport }) {
  return (
    <table className="w-full table-fixed text-left">
      <thead className="border-b text-xs text-muted-foreground">
        <tr>
          <th className="w-[32%] py-2 pr-4 pl-6 font-medium">Name</th>
          <th className="py-2 pr-4 font-medium">Description</th>
          <th className="w-48 py-2 pr-4 font-medium">Created</th>
          {onExport && <th className="w-12 pr-4"><span className="sr-only">Export</span></th>}
        </tr>
      </thead>
      <tbody>
        {projects.map((project) => (
          <tr key={project.id} className="relative border-b border-border/60 hover:bg-muted/50">
            <td className="truncate py-2.5 pr-4 pl-6 font-medium" title={project.name}>
              {/* The button's ::after covers the row, so the whole row opens the project. */}
              <button type="button" className="after:absolute after:inset-0" onClick={() => onOpen(project)}>
                {project.name}
              </button>
            </td>
            <td className="truncate py-2.5 pr-4 text-muted-foreground" title={project.description}>
              {project.description}
            </td>
            <td className="py-2.5 pr-4 text-muted-foreground tabular-nums">
              <time dateTime={project.createdAt}>{dateFormat.format(new Date(project.createdAt))}</time>
            </td>
            {onExport && (
              <td className="pr-4">
                {/* Above the row's button, so it does not open the project. */}
                <Button variant="ghost" size="icon-sm" className="relative z-10" title="Export as files, to keep in git or share" aria-label="Export as files" onClick={() => onExport(project)}>
                  <FolderDown />
                </Button>
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
