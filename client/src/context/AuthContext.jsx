import { useEffect, useState } from 'react';
import { request } from '../api/http';
import { AuthContext } from './auth';

/** Resolve cookie authentication and clear private screens immediately on session expiry. */
export function AuthProvider({ children }) {
  const [state, setState] = useState({ user: null, loading: true, error: null, expired: false });

  async function refresh() {
    try {
      const { user } = await request('/me', { publicRequest: true });
      setState({ user, loading: false, error: null, expired: false });
    } catch (error) {
      setState({
        user: null,
        loading: false,
        error: error.status === 401 ? null : error,
        expired: false,
      });
    }
  }

  useEffect(() => {
    // Startup reads are asynchronous external synchronization, not derived render state.
    const controller = new AbortController();
    request('/me', { publicRequest: true, signal: controller.signal }).then(
      ({ user }) => setState({ user, loading: false, error: null, expired: false }),
      (error) => {
        if (!controller.signal.aborted) {
          setState({
            user: null,
            loading: false,
            error: error.status === 401 ? null : error,
            expired: false,
          });
        }
      },
    );
    const expire = () => setState({ user: null, loading: false, error: null, expired: true });
    window.addEventListener('hireorbit:session-expired', expire);
    return () => {
      controller.abort();
      window.removeEventListener('hireorbit:session-expired', expire);
    };
  }, []);

  function setUser(user) {
    setState({ user, loading: false, error: null, expired: false });
  }

  return (
    <AuthContext.Provider value={{ ...state, setUser, refresh }}>{children}</AuthContext.Provider>
  );
}
