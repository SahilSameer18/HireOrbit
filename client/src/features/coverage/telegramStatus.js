/**
 * Classify GET /api/v1/integrations/telegram/status responses and errors into clear UI state.
 */
export function describeTelegramPanelState({ loading, disabled, data, error }) {
  if (loading) {
    return { kind: 'loading', badge: 'LOADING', title: 'Checking Telegram connection' };
  }

  if (error) {
    return { kind: 'error', badge: 'ERROR', title: 'Could not load Telegram status' };
  }

  if (disabled) {
    return {
      kind: 'disabled',
      badge: 'DISABLED',
      title: 'Telegram alerts are disabled on this server',
    };
  }

  const status = data?.status || 'NOT_CONNECTED';

  if (status === 'CONNECTED' && data?.isPaired) {
    return { kind: 'connected', badge: 'CONNECTED', title: 'Private Telegram chat paired' };
  }

  if (status === 'REVOKED' || data?.blockedAt) {
    return {
      kind: 'revoked',
      badge: 'REVOKED',
      title: 'Bot blocked or deactivated in Telegram',
    };
  }

  if (status === 'DISCONNECTED') {
    return {
      kind: 'disconnected',
      badge: 'DISCONNECTED',
      title: 'Telegram disconnected locally from HireOrbit',
    };
  }

  return {
    kind: 'not_connected',
    badge: 'DISCONNECTED',
    title: 'Telegram is not paired yet',
  };
}
