import { useEffect, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { request } from '../../api/http';
import { Button, ErrorNotice, Field } from '../../components/ui';
import { useAuth } from '../../hooks/useAuth';
import { AuthArtwork } from './AuthArtwork';

/** Authenticate private accounts; invitation confirmation stays client-side, outside the API payload. */
export function AuthPage({ invite = false }) {
  const auth = useAuth();
  const [params, setParams] = useSearchParams();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [showPassword, setShowPassword] = useState(false);
  // Remove token-bearing URLs after reading them; do not persist invitations in browser storage.
  const [token] = useState(() => params.get('token') || '');

  useEffect(() => {
    document.title = `${invite ? 'Accept invitation' : 'Sign in'} · HireOrbit`;
  }, [invite]);

  useEffect(() => {
    if (params.has('token')) {
      const cleanParams = new URLSearchParams(params);
      cleanParams.delete('token');
      setParams(cleanParams, { replace: true });
    }
  }, [params, setParams]);

  async function submit(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const password = data.get('password');

    if (invite && password !== data.get('confirmPassword')) {
      setError(new Error('The passwords do not match.'));
      return;
    }

    setBusy(true);
    setError(null);

    try {
      const body = { email: data.get('email').trim(), password };

      if (invite) {
        body.token = token || data.get('token').trim();
        body.timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      }

      const result = await request(invite ? '/auth/invite/accept' : '/auth/login', {
        method: 'POST',
        body,
        publicRequest: true,
      });
      auth.setUser(result.user);
    } catch (error) {
      setError(error);
    } finally {
      setBusy(false);
    }
  }

  if (auth.user) {
    return <Navigate to="/today" replace />;
  }

  return (
    <main className="auth-layout">
      <AuthArtwork invite={invite} />
      <section className="auth-form">
        <h1>{invite ? 'Accept invitation' : 'Sign in'}</h1>
        <p>{invite ? 'Accept your invitation to HireOrbit.' : 'Access is invite-only.'}</p>
        <form className="stack" onSubmit={submit}>
          {auth.expired && (
            <div className="notice" role="status">
              Your session expired. Sign in again to continue.
            </div>
          )}
          <ErrorNotice error={error} />
          {invite && !token && (
            <Field
              label="Invitation code"
              name="token"
              required
              minLength={16}
              maxLength={256}
              autoComplete="off"
            />
          )}
          <Field
            label="Email address"
            name="email"
            type="email"
            required
            maxLength={320}
            autoComplete="email"
            defaultValue={params.get('email') || ''}
          />
          <Field
            label={invite ? 'Create password' : 'Password'}
            name="password"
            type={showPassword ? 'text' : 'password'}
            required
            minLength={invite ? 10 : 1}
            maxLength={200}
            autoComplete={invite ? 'new-password' : 'current-password'}
            hint={invite ? 'Use at least 10 characters.' : undefined}
          />
          {invite && (
            <Field
              label="Confirm password"
              name="confirmPassword"
              type={showPassword ? 'text' : 'password'}
              required
              minLength={10}
              maxLength={200}
              autoComplete="new-password"
            />
          )}
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={showPassword}
              onChange={(event) => setShowPassword(event.target.checked)}
            />
            Show password
          </label>
          <Button type="submit" variant="primary" busy={busy}>
            {invite ? 'Accept invitation' : 'Sign in'}
          </Button>
        </form>
        <div className="auth-footnote">
          {invite ? (
            <Link className="text-link" to="/login">
              Already have an account? Sign in
            </Link>
          ) : (
            'Access is invite-only. Your workspace stays private.'
          )}
        </div>
      </section>
    </main>
  );
}
