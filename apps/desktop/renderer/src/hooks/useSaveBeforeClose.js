import { useEffect, useRef } from 'react';

/** Holds back closing the window until the last change is saved. Calls `onFailed` if it cannot be. */
export function useSaveBeforeClose(saver, onFailed) {
  const failed = useRef(onFailed);
  useEffect(() => {
    failed.current = onFailed;
  });
  useEffect(() => {
    const onBeforeUnload = (event) => {
      if (!saver.current || saver.current.settled()) return;
      event.preventDefault();
      saver.current.flush().then((saved) => (saved ? window.close() : failed.current()));
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [saver]);
}
