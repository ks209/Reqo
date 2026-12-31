import { useCallback, useEffect, useState } from 'react';
import { api } from '@/services/api';

const CHANGED = 'reqo:updates-changed';

/** Whether Reqo looks for newer releases, and the one it found. Shared by Settings and the status bar. */
export function useUpdates() {
  const [state, setState] = useState(null);

  useEffect(() => {
    if (!window.reqo?.updates) return undefined; // as in tests of other parts
    let alive = true;
    const read = () =>
      api.updates
        .state()
        .then((next) => alive && setState(next))
        .catch(() => {});
    read();
    const stop = api.updates.onFound(read);
    window.addEventListener(CHANGED, read);
    return () => {
      alive = false;
      stop();
      window.removeEventListener(CHANGED, read);
    };
  }, []);

  const setEnabled = useCallback(async (enabled) => {
    setState((before) => before && { ...before, enabled });
    setState(await api.updates.setEnabled(enabled));
    window.dispatchEvent(new Event(CHANGED));
  }, []);

  return { state, setEnabled, open: () => api.updates.open() };
}
