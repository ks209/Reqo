import { SlidersHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useState } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

export const DEFAULT_RUN_OPTIONS = { keepGoing: false, resetMocks: false, seed: null, iterations: null };

const MAX_ITERATIONS = 1000;
const MAX_DATA_BYTES = 1_000_000;

/** The options kept as JSON for a workflow, with the usual ones for anything missing or unreadable. */
export function readRunOptions(stored) {
  try {
    const parsed = stored ? JSON.parse(stored) : {};
    return {
      keepGoing: parsed.keepGoing === true,
      resetMocks: parsed.resetMocks === true,
      seed: Number.isSafeInteger(parsed.seed) ? parsed.seed : null,
      iterations: Number.isInteger(parsed.iterations) && parsed.iterations > 1 ? Math.min(parsed.iterations, MAX_ITERATIONS) : null,
    };
  } catch {
    return DEFAULT_RUN_OPTIONS;
  }
}

/** About how many rows the data has, to show. The backend reads it for real. */
function countRows(data) {
  const text = data?.trim();
  if (!text) return 0;
  if (text.startsWith('[')) {
    try {
      const parsed = JSON.parse(text);
      return Array.isArray(parsed) ? parsed.length : 0;
    } catch {
      return 0;
    }
  }
  return Math.max(text.split(/\r?\n/).filter((line) => line.trim()).length - 1, 0);
}

/** Whether any option differs from the usual, so the button can show it. */
export function hasRunOptions(options) {
  return Boolean(options.keepGoing || options.resetMocks || options.seed != null || options.iterations || options.data);
}

/**
 * How a run goes, beside the Run button. `data` is the text of a CSV or JSON table, or '': it is user data, so the caller
 * keeps it in memory only.
 */
export function RunOptions({ options, data, disabled, onChange, onDataChange }) {
  const set = (changes) => onChange({ ...options, ...changes });
  const [dataProblem, setDataProblem] = useState(null);
  const loadFile = async (file) => {
    if (!file) return;
    if (file.size > MAX_DATA_BYTES) {
      setDataProblem('Use a file of 1 MB or less.');
      return;
    }
    setDataProblem(null);
    onDataChange(await file.text());
  };
  const rows = countRows(data);
  const changed = hasRunOptions({ ...options, data });
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Run options"
          title={changed ? 'Run options (changed)' : 'Run options'}
          disabled={disabled}
          className={cn(changed && 'text-primary')}
        >
          <SlidersHorizontal />
        </Button>
      </PopoverTrigger>
      <PopoverContent aria-label="Run options" className="space-y-2.5">
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-0.5 accent-primary" checked={options.keepGoing} onChange={(event) => set({ keepGoing: event.target.checked })} />
          <span>
            Keep going after a failure
            <span className="block text-muted-foreground">Steps that do not depend on a failed one still run.</span>
          </span>
        </label>
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-0.5 accent-primary" checked={options.resetMocks} onChange={(event) => set({ resetMocks: event.target.checked })} />
          <span>
            Reset mock servers first
            <span className="block text-muted-foreground">Running mocks of the project go back to their starting data.</span>
          </span>
        </label>
        <label className="flex items-center gap-2">
          Seed
          <Input
            type="number"
            className="h-8 w-28 tabular-nums"
            placeholder="None"
            value={options.seed ?? ''}
            onChange={(event) => {
              const seed = Math.trunc(Number(event.target.value));
              set({ seed: event.target.value === '' || !Number.isSafeInteger(seed) ? null : seed });
            }}
          />
        </label>
        <div className="space-y-1.5 border-t pt-2.5">
          <label className="flex items-center gap-2">
            Repeat
            <Input
              type="number"
              aria-label="Repeat"
              min={1}
              max={MAX_ITERATIONS}
              className="h-8 w-20 tabular-nums"
              placeholder="1"
              disabled={Boolean(data)}
              value={options.iterations ?? ''}
              onChange={(event) => {
                const count = Math.trunc(Number(event.target.value));
                set({ iterations: count > 1 ? Math.min(count, MAX_ITERATIONS) : null });
              }}
            />
            times
          </label>
          <div className="flex items-center gap-2">
            <span>Data</span>
            <label className="cursor-pointer rounded-md px-2 py-1 hover:bg-accent">
              Load CSV or JSON…
              <input type="file" accept=".csv,.json,text/csv,application/json" className="sr-only" aria-label="Load data" onChange={(event) => loadFile(event.target.files?.[0])} />
            </label>
            {data && (
              <Button variant="ghost" className="h-7 px-2" onClick={() => onDataChange('')}>
                Clear
              </Button>
            )}
          </div>
          <textarea
            aria-label="Data"
            className="h-20 w-full rounded-md border border-input bg-transparent px-2 py-1 font-mono text-xs"
            placeholder={'email,password\nann@x.test,secret'}
            spellCheck={false}
            value={data}
            onChange={(event) => onDataChange(event.target.value)}
          />
          <p className={cn('text-muted-foreground', dataProblem && 'text-destructive')}>
            {dataProblem ?? (rows ? `One run for each of the ${rows} rows, with its columns as variables.` : 'A run for each row, with its columns as {{variables}}. Kept until the app closes.')}
          </p>
        </div>
        <p className="text-muted-foreground">
          A seed makes <code className="font-mono">{'{{$randomEmail}}'}</code> and the other made-up values the same in every run.
        </p>
      </PopoverContent>
    </Popover>
  );
}
