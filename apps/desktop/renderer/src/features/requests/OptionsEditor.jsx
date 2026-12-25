import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api } from '@/services/api';
import { MAX_TIMEOUT_SECONDS } from './checks';

/**
 * How the request is sent: redirects, the time limit and cookies.
 *
 * @param environmentId the environment whose cookie jar is shown, or null for the jar of requests without one
 */
export function OptionsEditor({ options, environmentId = null, onChange }) {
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
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          className="accent-primary"
          checked={Boolean(options.keepCookies)}
          onChange={(event) => set({ keepCookies: event.target.checked })}
        />
        Keep cookies
        <span className="text-muted-foreground">
          Cookies from responses are sent with later requests that keep them too. One jar for each environment, until
          the app closes.
        </span>
      </label>
      {options.keepCookies && <CookieJar environmentId={environmentId} />}
    </div>
  );
}

function CookieJar({ environmentId }) {
  const [cookies, setCookies] = useState(null);
  const [shown, setShown] = useState(false);
  const [error, setError] = useState(null);
  const load = useCallback(() => {
    api.requests.cookies(environmentId).then(setCookies, (cause) => setError(cause.message));
  }, [environmentId]);
  useEffect(load, [load]);

  const clear = async () => {
    try {
      await api.requests.clearCookies(environmentId);
      setCookies([]);
    } catch (cause) {
      setError(cause.message);
    }
  };

  return (
    <section aria-label="Kept cookies" className="ml-6 space-y-1.5">
      <div className="flex items-center gap-2">
        <span className="font-medium">{cookies === null ? 'Cookies' : `${cookies.length} kept`}</span>
        <Button variant="ghost" className="h-7 px-2" onClick={load}>
          Refresh
        </Button>
        {cookies?.length > 0 && (
          <>
            <Button variant="ghost" className="h-7 px-2" onClick={() => setShown(!shown)}>
              {shown ? 'Hide values' : 'Show values'}
            </Button>
            <Button variant="ghost" className="h-7 px-2 text-destructive" onClick={clear}>
              Clear cookies
            </Button>
          </>
        )}
      </div>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {cookies?.length > 0 && (
        <table className="w-full table-fixed text-left font-mono text-xs select-text">
          <tbody>
            {cookies.map((cookie) => (
              <tr key={`${cookie.domain} ${cookie.path} ${cookie.name}`} className="border-b border-border/60 align-top">
                <td className="w-56 py-1 pr-2 break-all text-muted-foreground">
                  {cookie.domain}
                  {cookie.path}
                </td>
                <td className="w-40 py-1 pr-2 break-all">{cookie.name}</td>
                <td className="py-1 break-all">{shown ? cookie.value : '••••••••'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
