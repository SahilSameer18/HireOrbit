import { useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { request } from '../../api/http';
import { Modal } from '../../components/Modal';
import { Button, ErrorNotice, Field, PageHeader } from '../../components/ui';
import { useAuth } from '../../hooks/useAuth';
import { useWorkspace } from '../../hooks/useWorkspace';
import { buildPreferencesPayload, resolvePreferenceDefaults } from './preferences';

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
  const defaults = resolvePreferenceDefaults(user);

  async function save(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError(null);

    try {
      const result = await request('/me/preferences', {
        method: 'PATCH',
        body: buildPreferencesPayload(data),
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
          <h2>Quiet hours &amp; briefings</h2>
          <div className="form-grid">
            <Field
              label="Quiet hours start"
              name="quietHoursStart"
              type="time"
              defaultValue={defaults.quietHoursStart}
              required
            />
            <Field
              label="Quiet hours end"
              name="quietHoursEnd"
              type="time"
              defaultValue={defaults.quietHoursEnd}
              required
              hint="Set start and end equal to disable quiet hours."
            />
          </div>
          <label className="checkbox-row mt-4">
            <input
              type="checkbox"
              name="allowUrgentDuringQuietHours"
              defaultChecked={defaults.allowUrgentDuringQuietHours}
            />
            Allow urgent deadline alerts during quiet hours
          </label>
          <div className="form-grid mt-4">
            <label className="checkbox-row">
              <input
                type="checkbox"
                name="dailyBriefingEnabled"
                defaultChecked={defaults.dailyBriefingEnabled}
              />
              Enable opt-in daily briefing
            </label>
            <Field
              label="Daily briefing time"
              name="dailyBriefingTime"
              type="time"
              defaultValue={defaults.dailyBriefingTime}
              required
              hint="Dispatched once per local calendar day."
            />
          </div>
          <Field
            label="Telegram privacy mode"
            name="telegramPrivacyMode"
            defaultValue={defaults.telegramPrivacyMode}
            hint="Generic mode hides company, role, and deadlines from Telegram messages."
          >
            <option value="GENERIC">Generic reminders (recommended)</option>
            <option value="MINIMAL_DETAILS">Minimal application details</option>
          </Field>
        </section>
        <section className="settings-section">
          <h2>Reminder cadences</h2>
          <p className="muted mb-4">
            Applies to future automatic follow-ups and deadline nudges. Existing manual reminders
            and snoozes stay unchanged.
          </p>
          <div className="form-grid">
            <Field
              label="Initial cold follow-up (days)"
              name="followUpInitialDays"
              type="number"
              min={1}
              max={30}
              defaultValue={defaults.followUpInitialDays}
              required
            />
            <Field
              label="Repeat follow-up (days)"
              name="followUpRepeatDays"
              type="number"
              min={1}
              max={30}
              defaultValue={defaults.followUpRepeatDays}
              required
            />
            <Field
              label="Max unanswered follow-ups"
              name="maxUnansweredFollowUps"
              type="number"
              min={0}
              max={2}
              defaultValue={defaults.maxUnansweredFollowUps}
              required
              hint="Capped at 2 confirmed sends."
            />
            <Field
              label="Portal check-in (days)"
              name="portalCheckinDays"
              type="number"
              min={1}
              max={30}
              defaultValue={defaults.portalCheckinDays}
              required
            />
            <Field
              label="Post-interview follow-up (business days)"
              name="postInterviewBusinessDays"
              type="number"
              min={1}
              max={14}
              defaultValue={defaults.postInterviewBusinessDays}
              required
            />
            <Field
              label="Reply nudge (hours)"
              name="replyNudgeHours"
              type="number"
              min={1}
              max={168}
              defaultValue={defaults.replyNudgeHours}
              required
            />
          </div>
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
