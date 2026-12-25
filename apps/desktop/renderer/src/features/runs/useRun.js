import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/services/api';

const POLL_MS = 400;

/** Starts a run of a workflow and follows it until it ends. */
export function useRun() {
  const [run, setRun] = useState(null);
  const [error, setError] = useState(null);
  const [starting, setStarting] = useState(false);
  const timer = useRef(null);
  const following = useRef(null); // the id of the run followed

  const follow = useCallback(async (id) => {
    if (following.current !== id) return;
    try {
      const next = await api.runs.get(id);
      if (following.current !== id) return;
      setRun(next);
      if (next.status === 'RUNNING') timer.current = setTimeout(() => follow(id), POLL_MS);
    } catch (cause) {
      if (following.current === id) setError(cause.message);
    }
  }, []);

  useEffect(
    () => () => {
      following.current = null;
      clearTimeout(timer.current);
    },
    [],
  );

  /** `options` are { keepGoing, resetMocks, seed }. `before` runs first, such as saving, and may refuse with a message. */
  const start = useCallback(
    async (workflowId, environmentId, options, before) => {
      clearTimeout(timer.current);
      setError(null);
      setStarting(true);
      try {
        const refusal = before ? await before() : null;
        if (refusal) {
          setError(refusal);
          return;
        }
        const started = await api.runs.start(workflowId, environmentId, options);
        following.current = started.id;
        setRun(started);
        timer.current = setTimeout(() => follow(started.id), POLL_MS / 2);
      } catch (cause) {
        setError(cause.message);
      } finally {
        setStarting(false);
      }
    },
    [follow],
  );

  const stop = useCallback(() => {
    if (run?.status === 'RUNNING') api.runs.cancel(run.id).catch((cause) => setError(cause.message));
  }, [run]);

  const close = useCallback(() => {
    following.current = null;
    clearTimeout(timer.current);
    setRun(null);
    setError(null);
  }, []);

  return { run, error, starting, start, stop, close };
}
