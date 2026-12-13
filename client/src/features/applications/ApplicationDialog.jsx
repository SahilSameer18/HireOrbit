import { useRef, useState } from 'react';
import { request } from '../../api/http';
import { Modal } from '../../components/Modal';
import { Button, ErrorNotice, Field, Options } from '../../components/ui';
import { useAuth } from '../../hooks/useAuth';
import { useWorkspace } from '../../hooks/useWorkspace';
import { CHANNELS, EVENT_KINDS, localDateTime, STAGES } from '../shared/format';

const TITLES = {
  edit: 'Edit application',
  event: 'Record an event',
  touchpoint: 'Record a touchpoint',
  contact: 'Link a contact',
  archive: 'Archive application?',
};

/** Perform explicit, version-checked changes while preserving entered values after a stale write. */
export function ApplicationDialog({ mode, application, onClose }) {
  const { user } = useAuth();
  const { changed } = useWorkspace();
  const [version, setVersion] = useState(application.version);
  const [tasks, setTasks] = useState(application.tasks);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [kind, setKind] = useState('APPLICATION_CONFIRMED');
  const [dateMode, setDateMode] = useState('none');
  const [contactMode, setContactMode] = useState('new');
  const [contacts, setContacts] = useState([]);
  const [contactCursor, setContactCursor] = useState(null);
  const [contactId, setContactId] = useState(null);
  const intent = useRef(null);
  const path = `/applications/${application.id}`;

  async function refreshVersion() {
    setBusy(true);

    try {
      const result = await request(path);
      setVersion(result.application.version);
      setTasks(result.application.tasks);
      setError(null);
    } catch (error) {
      setError(error);
    } finally {
      setBusy(false);
    }
  }

  async function loadContacts(cursor) {
    setBusy(true);

    try {
      const result = await request(
        `/contacts?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
      );
      setContacts((previous) => (cursor ? [...previous, ...result.items] : result.items));
      setContactCursor(result.nextCursor);
      setContactMode('existing');
    } catch (error) {
      setError(error);
    } finally {
      setBusy(false);
    }
  }

  async function submit(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const body = { expectedVersion: version };
    let endpoint = path;
    let method = 'POST';
    setBusy(true);
    setError(null);

    try {
      if (mode === 'edit') {
        method = 'PATCH';

        for (const field of ['company', 'roleTitle', 'jobUrl', 'location', 'salaryText']) {
          body[field] = data.get(field).trim() || null;
        }
      } else if (mode === 'archive') {
        endpoint += '/archive';
      } else if (mode === 'contact') {
        let selectedId = contactMode === 'existing' ? data.get('contactId') : contactId;

        if (!selectedId) {
          const input = {
            name: data.get('name').trim(),
            company: application.company,
            noFollowUp: data.get('noFollowUp') === 'on',
          };

          for (const field of ['email', 'role', 'profileUrl']) {
            if (data.get(field)?.trim()) {
              input[field] = data.get(field).trim();
            }
          }

          const result = await request('/contacts', { method: 'POST', body: input });
          selectedId = result.contact.id;
          // Retain a successfully created contact when linking fails, rather than creating it twice.
          setContactId(selectedId);
        }

        body.contactId = selectedId;
        endpoint += '/contacts';
      } else {
        body.channel = data.get('channel');
        body.occurredAt = new Date(data.get('occurredAt')).toISOString();

        if (mode === 'touchpoint') {
          endpoint += '/touchpoints';
          body.direction = data.get('direction');
          body.purpose = data.get('purpose');

          if (data.get('contactId')) {
            body.contactId = data.get('contactId');
          }
        } else {
          endpoint += '/events';
          body.kind = kind;
          body.fields = kind === 'USER_CORRECTED' ? { stage: data.get('stage') } : {};

          if (dateMode !== 'none') {
            body.timing = {
              timezone: data.get('timezone'),
              confirmed: true,
              ...(dateMode === 'date'
                ? { dueDate: data.get('dueDate') }
                : { dueAt: new Date(data.get('dueAt')).toISOString() }),
            };
          }

          if (['INTERVIEW_RESCHEDULED', 'INTERVIEW_CANCELLED'].includes(kind)) {
            const task = tasks.find((item) => item.id === data.get('targetTaskId'));
            body.targetTaskId = task?.id;
            body.expectedTaskGeneration = task?.generation;
          }
        }

        const signature = JSON.stringify(body);

        if (intent.current?.signature !== signature) {
          intent.current = { signature, captureId: crypto.randomUUID() };
        }

        body.captureId = intent.current.captureId;
      }

      const result = await request(endpoint, { method, body });
      changed(
        result.state === 'NEEDS_REVIEW'
          ? 'Event saved for review. Resolve it in Review.'
          : 'Application updated.',
        result.auditId,
      );
      onClose();
    } catch (error) {
      setError(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={TITLES[mode]} onClose={onClose} busy={busy}>
      <form className="stack" onSubmit={submit}>
        <ErrorNotice error={error} onRetry={error?.status === 409 ? refreshVersion : undefined} />
        {mode === 'edit' && (
          <>
            <Field
              label="Company"
              name="company"
              defaultValue={application.company}
              required
              maxLength={200}
            />
            <Field
              label="Role"
              name="roleTitle"
              defaultValue={application.roleTitle}
              required
              maxLength={200}
            />
            <Field
              label="Job URL"
              name="jobUrl"
              type="url"
              defaultValue={application.jobUrl || ''}
              maxLength={2048}
            />
            <Field
              label="Location"
              name="location"
              defaultValue={application.location || ''}
              maxLength={200}
            />
            <Field
              label="Salary"
              name="salaryText"
              defaultValue={application.salaryText || ''}
              maxLength={200}
            />
          </>
        )}
        {mode === 'archive' && (
          <p className="muted">
            Archive {application.company} and cancel its open tasks. Its history remains available.
            You can undo this change while its version permits.
          </p>
        )}
        {['event', 'touchpoint'].includes(mode) && (
          <>
            <Field label="Channel" name="channel" defaultValue="UNKNOWN">
              <Options values={CHANNELS} />
            </Field>
            <Field
              label="Occurred at"
              name="occurredAt"
              type="datetime-local"
              step="1"
              required
              defaultValue={localDateTime()}
              hint={`Times use this device’s timezone (${Intl.DateTimeFormat().resolvedOptions().timeZone}).`}
            />
          </>
        )}
        {mode === 'event' && (
          <>
            <Field label="Event" value={kind} onChange={(event) => setKind(event.target.value)}>
              <Options values={EVENT_KINDS} />
            </Field>
            {kind === 'USER_CORRECTED' && (
              <Field label="Correct stage" name="stage" defaultValue={application.stage}>
                <Options values={STAGES} />
              </Field>
            )}
            {['INTERVIEW_RESCHEDULED', 'INTERVIEW_CANCELLED'].includes(kind) && (
              <Field label="Interview to update" name="targetTaskId" required>
                <option value="">Select an open interview</option>
                {tasks
                  .filter((task) => task.state === 'OPEN' && task.type === 'INTERVIEW')
                  .map((task) => (
                    <option key={task.id} value={task.id}>
                      {task.title} · {task.dueDate || task.dueAt}
                    </option>
                  ))}
              </Field>
            )}
            <Field
              label="Confirmed deadline / appointment"
              value={dateMode}
              onChange={(event) => setDateMode(event.target.value)}
            >
              <option value="none">No confirmed date yet</option>
              <option value="date">Date only</option>
              <option value="exact">Exact time</option>
            </Field>
            {dateMode !== 'none' && (
              <>
                <Field
                  label="Timezone"
                  name="timezone"
                  defaultValue={user.timezone}
                  required
                  maxLength={100}
                />
                {dateMode === 'date' ? (
                  <Field label="Deadline date" name="dueDate" type="date" required />
                ) : (
                  <Field
                    label="Appointment / deadline"
                    name="dueAt"
                    type="datetime-local"
                    required
                    hint="Exact times use this device’s timezone. The selected timezone controls deadline display."
                  />
                )}
              </>
            )}
          </>
        )}
        {mode === 'touchpoint' && (
          <>
            <Field label="Direction" name="direction" defaultValue="OUTBOUND">
              <Options values={['OUTBOUND', 'INBOUND', 'INTERNAL']} />
            </Field>
            <Field label="Purpose" name="purpose" defaultValue="FOLLOWUP">
              <Options
                values={[
                  'DISCOVERED',
                  'SUBMITTED',
                  'OUTREACH',
                  'FOLLOWUP',
                  'REPLY',
                  'SCREENING',
                  'ASSESSMENT',
                  'INTERVIEW',
                  'DOCUMENTS',
                  'OFFER',
                  'REJECTION',
                  'OTHER',
                ]}
              />
            </Field>
            <Field label="Contact (optional)" name="contactId">
              <option value="">No contact</option>
              {application.contacts.map(({ contact }) => (
                <option key={contact.id} value={contact.id}>
                  {contact.name}
                </option>
              ))}
            </Field>
          </>
        )}
        {mode === 'contact' && (
          <>
            <div className="actions">
              <Button disabled={busy || Boolean(contactId)} onClick={() => setContactMode('new')}>
                New contact
              </Button>
              <Button disabled={busy || Boolean(contactId)} onClick={() => loadContacts()}>
                Existing contact
              </Button>
            </div>
            {contactId ? (
              <div className="notice">Contact created. Save again to retry linking it.</div>
            ) : contactMode === 'new' ? (
              <>
                <Field label="Name" name="name" required maxLength={200} />
                <Field label="Email (optional)" name="email" type="email" maxLength={320} />
                <Field label="Role (optional)" name="role" maxLength={200} />
                <Field
                  label="Profile URL (optional)"
                  name="profileUrl"
                  type="url"
                  maxLength={2048}
                />
                <label className="checkbox-row">
                  <input type="checkbox" name="noFollowUp" />
                  Do not follow up with this contact
                </label>
              </>
            ) : (
              <>
                <Field label="Contact" name="contactId" required>
                  <option value="">Choose a contact</option>
                  {contacts.map((contact) => (
                    <option key={contact.id} value={contact.id}>
                      {contact.name} · {contact.company || contact.email}
                    </option>
                  ))}
                </Field>
                {contactCursor && (
                  <Button onClick={() => loadContacts(contactCursor)}>Load more contacts</Button>
                )}
              </>
            )}
          </>
        )}
        <div className="form-footer">
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant={mode === 'archive' ? 'danger' : 'primary'} busy={busy}>
            {mode === 'archive' ? 'Archive application' : 'Save changes'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
