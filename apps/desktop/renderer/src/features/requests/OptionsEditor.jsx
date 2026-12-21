import { Input } from '@/components/ui/input';
import { MAX_TIMEOUT_SECONDS } from './checks';

/** How the request is sent: redirects and the time limit. */
export function OptionsEditor({ options, onChange }) {
  const set = (changes) => onChange({ ...options, ...changes });
  return (
    <div className="space-y-3 p-4">
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          className="accent-primary"
          checked={options.followRedirects}
          onChange={(event) => set({ followRedirects: event.target.checked })}
        />
        Follow redirects
        <span className="text-muted-foreground">
          Up to 10. Credentials go only to the same host. Off shows the redirect itself.
        </span>
      </label>
      <label className="flex items-center gap-2">
        Time limit
        <Input
          type="number"
          min={1}
          max={MAX_TIMEOUT_SECONDS}
          className="h-8 w-20 tabular-nums"
          placeholder="30"
          value={options.timeoutSeconds ?? ''}
          onChange={(event) => {
            const seconds = Math.round(Number(event.target.value));
            set({ timeoutSeconds: event.target.value === '' || !seconds ? null : Math.min(Math.max(seconds, 1), MAX_TIMEOUT_SECONDS) });
          }}
        />
        <span className="text-muted-foreground">seconds, for the whole exchange. Empty means 30.</span>
      </label>
    </div>
  );
}
