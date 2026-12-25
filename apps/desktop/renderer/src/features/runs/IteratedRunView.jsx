import { Download } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import { api } from '@/services/api';
import { RunView } from './RunView';

const COLORS = {
  PASSED: 'bg-success/70',
  FAILED: 'bg-destructive/80',
  RUNNING: 'bg-primary/60 animate-pulse',
  CANCELLED: 'bg-muted-foreground/50',
};

const describe = (iteration) => {
  const data = Object.entries(iteration.data ?? {})
    .map(([name, value]) => `${name}=${value}`)
    .join(', ');
  return `Iteration ${iteration.number}, ${iteration.status.toLowerCase()}${data ? `: ${data}` : ''}`;
};

/**
 * A run with its iterations, when it ran over data or repeated: one small square each, to pick whose steps show.
 * Without a pick it shows the first failed one, or the last.
 */
export function IteratedRunView({ run, selectedId, onSelect }) {
  const [picked, setPicked] = useState(null);
  const iterations = run.iterations ?? [];
  const iteration = iterations.find(({ number }) => number === picked);
  const shown = iteration && iteration.status !== 'RUNNING' ? { ...run, steps: iteration.steps, variables: iteration.variables } : run;

  return (
    <div className="flex h-full min-h-0 flex-col">
      {iterations.length > 0 && (
        <div className="flex shrink-0 items-center gap-2 border-b px-3 py-1.5">
          <span className="shrink-0 text-muted-foreground tabular-nums">
            {iterations.filter(({ status }) => status === 'FAILED').length} of {iterations.length} failed
          </span>
          <ol aria-label="Iterations" className="flex max-h-16 min-w-0 flex-1 flex-wrap gap-0.5 overflow-auto">
            {iterations.map((one) => (
              <li key={one.number}>
                <button
                  type="button"
                  aria-label={describe(one)}
                  title={describe(one)}
                  aria-current={one.number === picked ? 'true' : undefined}
                  onClick={() => setPicked(one.number === picked ? null : one.number)}
                  className={cn('block size-3 rounded-[3px]', COLORS[one.status], one.number === picked && 'ring-2 ring-ring ring-offset-1 ring-offset-background')}
                />
              </li>
            ))}
          </ol>
          {iteration && (
            <span className="shrink-0 text-muted-foreground">
              #{iteration.number}
              {iteration.status === 'PASSED' && iteration.number !== iterations.at(-1).number ? ', bodies not kept' : ''}
            </span>
          )}
        </div>
      )}
      <div className="min-h-0 flex-1">
        <RunView key={picked ?? 'run'} run={shown} selectedId={selectedId} onSelect={onSelect} />
      </div>
    </div>
  );
}

/** Saves a run that has ended as JUnit XML, for CI tools, or as a page to share. */
export function ReportButton({ run, onError }) {
  if (!run || run.status === 'RUNNING') return null;
  const save = (format) => api.runs.report(run.id, format).catch((cause) => onError?.(cause.message));
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Save a report" title="Save a report">
          <Download />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => save('JUNIT')}>JUnit XML</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => save('HTML')}>HTML page</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
