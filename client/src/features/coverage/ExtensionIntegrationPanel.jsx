import { useEffect, useState } from 'react';
import { request } from '../../api/http';
import { Button, ErrorNotice } from '../../components/ui';
import { useResource } from '../../hooks/useResource';
import { dateLabel } from '../shared/format';
import { useAuth } from '../../hooks/useAuth';

/** Describe authorization without implying that a browser is currently running. */
function installationStatus(item) {
  if (item.revokedAt) {
    return 'Revoked';
  }
  if (new Date(item.expiresAt) <= new Date()) {
    return 'Expired';
  }
  return 'Paired';
}

/** Manage per-browser pairing and revocation without retaining plaintext installation tokens. */
export function ExtensionIntegrationPanel() {
  const resource = useResource('/integrations/extension');
  const { user } = useAuth();
  const [pairing, setPairing] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!pairing) {
      return;
    }
    const timeout = setTimeout(
      () => setPairing(null),
      Math.max(0, Date.parse(pairing.expiresAt) - Date.now()),
    );
    return () => clearTimeout(timeout);
  }, [pairing]);

  /** Generate an expiring code only after an explicit owner action. */
  async function pair() {
    setBusy(true);
    setError(null);
    try {
      setPairing(await request('/integrations/extension/pairing', { method: 'POST', body: {} }));
    } catch (error) {
      setError(error);
    } finally {
      setBusy(false);
    }
  }

  /** Revoke the selected owned installation and refresh its visible status. */
  async function revoke(id) {
    setBusy(true);
    setError(null);
    try {
      await request(`/integrations/extension/${encodeURIComponent(id)}`, { method: 'DELETE' });
      resource.reload();
    } catch (error) {
      setError(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <h2>Browser capture</h2>
          <p className="muted">Save opportunities and confirm applications from your browser.</p>
        </div>
        <Button onClick={pair} disabled={busy}>
          Pair a browser
        </Button>
      </div>
      <ErrorNotice error={error || resource.error} />
      {pairing && (
        <div className="notice mt-4">
          <div>
            <p>
              Enter this code in the HireOrbit extension. Expires{' '}
              {dateLabel(pairing.expiresAt, user.timezone, true)}.
            </p>
            <code style={{ overflowWrap: 'anywhere' }}>{pairing.code}</code>
            <div className="actions mt-2">
              <Button
                variant="secondary"
                onClick={() => {
                  setPairing(null);
                  resource.reload();
                }}
              >
                Dismiss code
              </Button>
            </div>
          </div>
        </div>
      )}
      {resource.loading && <p role="status">Loading browsers…</p>}
      {resource.data?.installations.length === 0 && (
        <p className="muted mt-4">No browsers paired yet.</p>
      )}
      {resource.data?.installations.map((item) => (
        <div className="source-row" key={item.id}>
          <div>
            <strong>{item.name}</strong>
            <p className="muted">
              {installationStatus(item)} · Expires {dateLabel(item.expiresAt, user.timezone)}
            </p>
          </div>
          {!item.revokedAt && (
            <Button variant="secondary" disabled={busy} onClick={() => revoke(item.id)}>
              Revoke
            </Button>
          )}
        </div>
      ))}
      <details className="integration-details mt-4">
        <summary>Portal capture modes</summary>
        <p className="muted mt-3">
          Manual entry works independently of inbox capture. No automatic portal observer is
          enabled.
        </p>
        {resource.data?.platforms?.map((platform) => (
          <div className="source-row" key={platform.id}>
            <div>
              <strong>{platform.name} · Manual entry</strong>
              <p className="muted">{platform.reason}</p>
              <small>
                Policy review:{' '}
                {platform.policyStatus === 'UNVERIFIED' ? 'Incomplete' : 'Page reading restricted'}{' '}
                · {platform.reviewedAt}
              </small>
              <p>
                <a href={platform.policyUrl} target="_blank" rel="noreferrer">
                  Platform terms ↗
                </a>
              </p>
            </div>
          </div>
        ))}
      </details>
      <Button variant="secondary" onClick={resource.reload} disabled={resource.loading}>
        Refresh browsers
      </Button>
    </section>
  );
}
