import { useAuth } from '../hooks/useAuth';
import { ErrorNotice } from './ui';

/** Resolve startup authentication before mounting public or protected routes. */
export function AuthBoundary({ children }) {
  const auth = useAuth();

  if (auth.loading) {
    return (
      <div className="loading-state" role="status">
        <span className="spinner" />
        Opening HireOrbit…
      </div>
    );
  }

  if (auth.error) {
    return (
      <main className="panel m-6">
        <ErrorNotice error={auth.error} onRetry={auth.refresh} />
      </main>
    );
  }

  return children;
}
