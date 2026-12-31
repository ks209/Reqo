import { useUpdates } from './useUpdates';

/** Whether Reqo tells when a newer version is out. */
export function UpdateSettings() {
  const { state, setEnabled, open } = useUpdates();
  if (!state) return null;
  return (
    <section aria-labelledby="updates-heading">
      <h2 id="updates-heading" className="mb-2 font-medium">
        Updates
      </h2>
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          className="mt-1 accent-primary"
          checked={state.enabled}
          onChange={(event) => setEnabled(event.target.checked)}
        />
        <span>
          Tell me when a new version is out
          <span className="block text-muted-foreground">
            Reqo asks GitHub for its latest release once at each start, and installs nothing itself.
            {state.current && ` This is version ${state.current}.`}
            {!state.packaged && ' It does not ask while it runs from the source code.'}
          </span>
        </span>
      </label>
      {state.latest && (
        <p className="mt-2">
          Version {state.latest.version} is out.{' '}
          <button type="button" className="text-primary underline-offset-2 hover:underline" onClick={open}>
            Open the download page
          </button>
        </p>
      )}
    </section>
  );
}

/** A short link beside the version in the status bar, once a newer one is found. */
export function UpdateLink() {
  const { state, open } = useUpdates();
  if (!state?.latest) return null;
  return (
    <button type="button" className="text-primary hover:underline" title="Open the download page" onClick={open}>
      v{state.latest.version} is out
    </button>
  );
}
