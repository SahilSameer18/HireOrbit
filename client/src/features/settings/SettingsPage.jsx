import { useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { request } from '../../api/http';
import { Modal } from '../../components/Modal';
import { Button, ErrorNotice, Field, PageHeader } from '../../components/ui';
import { useAuth } from '../../hooks/useAuth';
import { useWorkspace } from '../../hooks/useWorkspace';

/** Keep secondary coverage navigation separate from the main working navigation. */
export function SettingsLayout() {
  return (
    <>
      <PageHeader title="Settings" description="A workspace that fits the way you work." />
      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Settings navigation">
          <NavLink to="/settings" end>
            Account & preferences
          </NavLink>
          <NavLink to="/settings/coverage">Source coverage</NavLink>
        </nav>
        <Outlet />
      </div>
    </>
  );
}

/** Edit only server-supported preferences and keep export/deletion explicit. */
export function SettingsPage() {
  const { user, setUser } = useAuth();
  const { changed } = useWorkspace();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [deleting, setDeleting] = useState(false);

  async function save(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError(null);

    try {
      const result = await request('/me/preferences', {
        method: 'PATCH',
        body: {
          timezone: data.get('timezone'),
          settings: {
            quietHoursStart: data.get('quietHoursStart'),
            quietHoursEnd: data.get('quietHoursEnd'),
            dailyBriefingEnabled: data.get('dailyBriefingEnabled') === 'on',
            telegramPrivacyMode: data.get('telegramPrivacyMode'),
          },
        },
      });
      setUser(result.user);
      changed('Preferences saved.');
    } catch (error) {
      setError(error);
    } finally {
      setBusy(false);
    }
  }

  async function exportAccount() {
    setBusy(true);
    setError(null);

    try {
      const data = await request('/account/export');
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = `hireorbit-export-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      changed('Export downloaded. Keep it somewhere private.');
    } catch (error) {
      setError(error);
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    setBusy(true);
    setError(null);

    try {
      await request('/auth/logout', { method: 'POST', body: {} });
      setUser(null);
    } catch (error) {
      setError(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel">
      <form className="stack" onSubmit={save}>
        <ErrorNotice error={error} />
        <section className="settings-section">
          <h2>Account</h2>
          <div className="stack">
            <Field label="Email address" value={user.email} readOnly />
            <Field
              label="Timezone"
              name="timezone"
              required
              defaultValue={user.timezone}
              maxLength={100}
              hint="Use an IANA timezone, for example Asia/Kolkata or Europe/London."
            />
          </div>
        </section>
        <section className="settings-section">
          <h2>Quiet hours & preferences</h2>
          <div className="form-grid">
            <Field
              label="Quiet hours start"
              name="quietHoursStart"
              type="time"
              defaultValue={user.settings?.quietHoursStart || '22:00'}
              required
            />
            <Field
              label="Quiet hours end"
              name="quietHoursEnd"
              type="time"
              defaultValue={user.settings?.quietHoursEnd || '08:00'}
              required
            />
          </div>
          <label className="checkbox-row mt-4">
            <input
              type="checkbox"
              name="dailyBriefingEnabled"
              defaultChecked={user.settings?.dailyBriefingEnabled || false}
            />
            Daily briefing preference
          </label>
          <p className="muted mb-4">
            Delivery is not connected yet. Preferences are saved for when notifications become
            available.
          </p>
          <Field
            label="Telegram privacy preference"
            name="telegramPrivacyMode"
            defaultValue={user.settings?.telegramPrivacyMode || 'GENERIC'}
          >
            <option value="GENERIC">Generic reminders</option>
            <option value="MINIMAL_DETAILS">Minimal application details</option>
          </Field>
        </section>
        <div>
          <Button type="submit" variant="primary" busy={busy}>
            Save preferences
          </Button>
        </div>
      </form>
      <section className="settings-section mt-6">
        <h2>Your data</h2>
        <p className="muted mb-4">
          Download your account data as JSON, including applications and their history.
        </p>
        <div className="actions">
          <Button disabled={busy} onClick={exportAccount}>
            Export JSON
          </Button>
          <Button disabled={busy} onClick={logout}>
            Sign out
          </Button>
        </div>
      </section>
      <section className="settings-section">
        <h2>Delete account</h2>
        <p className="muted mb-4">
          Permanently delete your account and its stored data. Export anything you want to keep
          first.
        </p>
        <Button variant="danger" disabled={busy} onClick={() => setDeleting(true)}>
          Delete account
        </Button>
      </section>
      {deleting && <DeleteAccount onClose={() => setDeleting(false)} />}
    </section>
  );
}

/** Require password reauthentication and explicit confirmation before the destructive account request. */
function DeleteAccount({ onClose }) {
  const { setUser } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function submit(event) {
    event.preventDefault();
    const password = new FormData(event.currentTarget).get('password');
    setBusy(true);
    setError(null);

    try {
      await request('/account', { method: 'DELETE', body: { password } });
      setUser(null);
    } catch (error) {
      setError(error);
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Permanently delete your account?"
      description="Your applications, history, tasks, contacts, and sessions will be removed. This cannot be undone."
      onClose={onClose}
      busy={busy}
    >
      <form className="stack" onSubmit={submit}>
        <ErrorNotice error={error} />
        <Field
          label="Confirm your password"
          name="password"
          type="password"
          required
          maxLength={200}
          autoComplete="current-password"
        />
        <label className="checkbox-row">
          <input type="checkbox" required />I understand that my data will be permanently deleted.
        </label>
        <div className="form-footer">
          <Button onClick={onClose} disabled={busy}>
            Keep account
          </Button>
          <Button type="submit" variant="danger" busy={busy}>
            Delete permanently
          </Button>
        </div>
      </form>
    </Modal>
  );
}
