import { SlidersHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

export const DEFAULT_RUN_OPTIONS = { keepGoing: false, resetMocks: false, seed: null };

/** The options kept as JSON for a workflow, with the usual ones for anything missing or unreadable. */
export function readRunOptions(stored) {
  try {
    const parsed = stored ? JSON.parse(stored) : {};
    return {
      keepGoing: parsed.keepGoing === true,
      resetMocks: parsed.resetMocks === true,
      seed: Number.isSafeInteger(parsed.seed) ? parsed.seed : null,
    };
  } catch {
    return DEFAULT_RUN_OPTIONS;
  }
}

/** Whether any option differs from the usual, so the button can show it. */
export function hasRunOptions(options) {
  return Boolean(options.keepGoing || options.resetMocks || options.seed != null);
}

/** How a run goes, beside the Run button. */
export function RunOptions({ options, disabled, onChange }) {
  const set = (changes) => onChange({ ...options, ...changes });
  const changed = hasRunOptions(options);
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
        <p className="text-muted-foreground">
          A seed makes <code className="font-mono">{'{{$randomEmail}}'}</code> and the other made-up values the same in every run.
        </p>
      </PopoverContent>
    </Popover>
  );
}
