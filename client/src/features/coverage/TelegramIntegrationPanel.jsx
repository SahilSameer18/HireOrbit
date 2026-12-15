import { useEffect, useState } from 'react';
import { request } from '../../api/http';
import { Modal } from '../../components/Modal';
import { Badge, Button, ErrorNotice } from '../../components/ui';
import { useAuth } from '../../hooks/useAuth';
import { useWorkspace } from '../../hooks/useWorkspace';
import { dateLabel, safeUrl } from '../shared/format';
import { describeTelegramPanelState } from './telegramStatus';

const PAIR_POLL_INTERVAL_MS = 4000;

/**
 * Manage Telegram pairing codes, polling, status inspection, and local disconnect on Coverage.
 * Pairing codes live strictly in temporary component state and clear on dismissal or expiry.
 */
export function TelegramIntegrationPanel() {
  const { user } = useAuth();
  const { changed, revision } = useWorkspace();
  const [statusState, setStatusState] = useState({
    loading: true,
    disabled: false,
    data: null,
    error: null,
  });
  const [pairing, setPairing] = useState(null);
  const [pairingExpired, setPairingExpired] = useState(false);
  const [copied, setCopied] = useState(false);
  const [busyKey, setBusyKey] = useState('');
  const [actionError, setActionError] = useState(null);

  useEffect(() => {
    let active = true;

    async function load() {
      setStatusState((prev) => ({ ...prev, loading: true, error: null }));

      try {
        const data = await request('/integrations/telegram/status');

        if (!active) {
          return;
        }

        setStatusState({ loading: false, disabled: false, data, error: null });
      } catch (error) {
        if (!active) {
          return;
        }

        if (error?.status === 404) {
          setStatusState({ loading: false, disabled: true, data: null, error: null });
        } else {
          setStatusState({ loading: false, disabled: false, data: null, error });
        }
      }
    }

    load();
    return () => {
      active = false;
    };
  }, [revision]);

  useEffect(() => {
    if (!pairing) {
      return undefined;
    }

    const expiryMs = new Date(pairing.expiresAt).getTime();

    if (!Number.isFinite(expiryMs) || expiryMs <= Date.now()) {
      const expireSoon = setTimeout(() => setPairingExpired(true), 0);
      return () => clearTimeout(expireSoon);
    }

    let active = true;

    const timer = setInterval(async () => {
      if (!active) {
        return;
      }

      if (Date.now() >= expiryMs) {
        setPairingExpired(true);
        clearInterval(timer);
        return;
      }

      try {
        const latest = await request('/integrations/telegram/status');

        if (!active) {
          return;
        }

        if (latest?.isPaired && latest?.status === 'CONNECTED') {
          setPairing(null);
          setPairingExpired(false);
          setStatusState({ loading: false, disabled: false, data: latest, error: null });
          changed('Telegram paired.');
        }
      } catch {
        // Keep polling until expiry or explicit dismissal; status panel surfaces fatal errors separately.
      }
    }, PAIR_POLL_INTERVAL_MS);

    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [pairing, changed]);

  async function startPairing() {
    setBusyKey('pair');
    setActionError(null);
    setCopied(false);
    setPairingExpired(false);

    try {
      const result = await request('/integrations/telegram/pair', { method: 'POST', body: {} });
      setPairing(result);
    } catch (error) {
      setActionError(error);
    } finally {
      setBusyKey('');
    }
  }

  async function disconnect() {
    setBusyKey('disconnect');
    setActionError(null);

    try {
      await request('/integrations/telegram/disconnect', { method: 'POST', body: {} });
      setPairing(null);
      setPairingExpired(false);
      changed('Telegram disconnected locally from HireOrbit.');
    } catch (error) {
      setActionError(error);
    } finally {
      setBusyKey('');
    }
  }

  async function copyCommand() {
    if (!pairing?.startCommand || !navigator.clipboard?.writeText) {
      return;
    }

    try {
      await navigator.clipboard.writeText(pairing.startCommand);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  function closePairingModal() {
    setPairing(null);
    setPairingExpired(false);
    setCopied(false);
  }

  const summary = describeTelegramPanelState(statusState);
  const data = statusState.data;
  const safeDeepLink = safeUrl(pairing?.deepLink);
  const isPairingExpired = Boolean(pairing && pairingExpired);

  return (
    <section className="panel">
      <div className="panel-header integration-heading">
        <div>
          <h2>Telegram alerts</h2>
          <p className="muted">
            Optional private-chat reminders, daily briefings, and safe quick actions. In-app alerts
            still work when Telegram is disabled or disconnected.
          </p>
        </div>
        {!statusState.loading && !statusState.disabled && !statusState.error && (
          <div className="actions">
            {summary.kind === 'connected' ? (
              <Button
                variant="secondary"
                busy={busyKey === 'disconnect'}
                disabled={Boolean(busyKey)}
                onClick={disconnect}
              >
                Disconnect Telegram
              </Button>
            ) : (
              <Button
                variant="primary"
                busy={busyKey === 'pair'}
                disabled={Boolean(busyKey)}
                onClick={startPairing}
              >
                {summary.kind === 'revoked' ? 'Reconnect Telegram' : 'Pair Telegram'}
              </Button>
            )}
          </div>
        )}
      </div>

      <ErrorNotice error={statusState.error || actionError} />

      {statusState.loading && <p className="muted mt-4">Loading Telegram status…</p>}

      {!statusState.loading && statusState.disabled && (
        <div className="notice mt-4">
          <div>
            <strong>Telegram is unavailable / disabled</strong>
            <p>
              Set <code>TELEGRAM_ENABLED=true</code> with bot credentials on the server to enable
              private-chat pairing.
            </p>
          </div>
        </div>
      )}

      {!statusState.loading && !statusState.disabled && !statusState.error && (
        <div className="integration-connection mt-4">
          <div className="integration-account">
            <div className="actions">
              <h3>{summary.title}</h3>
              <Badge value={summary.badge} />
            </div>
            <p className="muted mt-2">
              Detail mode:{' '}
              {data?.detailMode === 'MINIMAL_DETAILS'
                ? 'Minimal application details'
                : 'Generic reminders (default)'}
            </p>
            <small className="tabular-nums">
              {data?.pairedAt
                ? `Paired ${dateLabel(data.pairedAt, user.timezone, true)}`
                : 'Not paired yet'}
              {' · '}
              Last accepted by Telegram:{' '}
              {data?.lastAcceptedAt
                ? dateLabel(data.lastAcceptedAt, user.timezone, true)
                : 'None recorded'}
            </small>
            {summary.kind === 'revoked' && (
              <div className="notice notice-warning mt-4">
                <div>
                  <strong>Telegram blocked the bot</strong>
                  <p>
                    Telegram rejected delivery because the bot was blocked or the chat was
                    deactivated. Unblock the bot inside Telegram first, then click Reconnect
                    Telegram.
                  </p>
                </div>
              </div>
            )}
            {summary.kind === 'disconnected' && (
              <p className="muted mt-2">
                Disconnected locally in HireOrbit. Queued Telegram alerts were cancelled; your
                Telegram app history is unchanged.
              </p>
            )}
            {data?.openGap && summary.kind !== 'revoked' && (
              <div className="notice notice-warning mt-4">
                <div>
                  <strong>Delivery gap: {data.openGap.reason}</strong>
                  <p>Since {dateLabel(data.openGap.observedFrom, user.timezone, true)}</p>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {pairing && (
        <Modal
          title="Pair your private Telegram chat"
          description="Send this one-time command to your HireOrbit bot in a private chat before it expires."
          onClose={closePairingModal}
        >
          <div className="stack">
            {isPairingExpired ? (
              <div className="notice notice-warning">
                <div>
                  <strong>Pairing code expired</strong>
                  <p>This 10-minute code has expired. Generate a fresh code to continue.</p>
                </div>
              </div>
            ) : (
              <p className="muted tabular-nums">
                Expires {dateLabel(pairing.expiresAt, user.timezone, true)}. Waiting for Telegram
                confirmation…
              </p>
            )}
            <div className="notice">
              <code style={{ wordBreak: 'break-all' }}>{pairing.startCommand}</code>
            </div>
            <div className="actions">
              <Button variant="secondary" onClick={copyCommand}>
                {copied ? 'Copied' : 'Copy command'}
              </Button>
              {safeDeepLink && !isPairingExpired && (
                <a
                  className="button button-primary"
                  href={safeDeepLink}
                  target="_blank"
                  rel="noreferrer"
                >
                  Open in Telegram
                </a>
              )}
              {isPairingExpired && (
                <Button variant="primary" busy={busyKey === 'pair'} onClick={startPairing}>
                  Generate new code
                </Button>
              )}
            </div>
          </div>
        </Modal>
      )}
    </section>
  );
}
