import { useEffect, useState } from 'react';
import { request } from '../api/http';

/** Cancel obsolete reads and hide the previous route's data while its replacement loads. */
export function useResource(path, revision = 0) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState({ key: null, data: null, error: null, loading: true });
  const key = `${path}:${revision}:${attempt}`;

  useEffect(() => {
    if (!path) {
      return;
    }

    const controller = new AbortController();

    request(path, { signal: controller.signal }).then(
      (data) => setState({ key, data, error: null, loading: false }),
      (error) => {
        if (!controller.signal.aborted) {
          setState({ key, data: null, error, loading: false });
        }
      },
    );

    return () => controller.abort();
  }, [path, key]);

  return {
    ...(path && state.key === key ? state : { data: null, error: null, loading: Boolean(path) }),
    reload: () => setAttempt((value) => value + 1),
  };
}
