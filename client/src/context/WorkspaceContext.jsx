import { useState } from 'react';
import { request } from '../api/http';
import { useResource } from '../hooks/useResource';
import { Button, ErrorNotice } from '../components/ui';

import { WorkspaceContext } from './workspace';

/** Refresh owner data after successful writes; offer undo only for returned audit references. */
export function WorkspaceProvider({ children }) {
  const [revision, setRevision] = useState(0);
  const [toast, setToast] = useState(null);
  const [undoBusy, setUndoBusy] = useState(false);
  const [undoError, setUndoError] = useState(null);
  const coverage = useResource('/coverage', revision);

  function changed(message, auditId) {
    setRevision((value) => value + 1);
    setToast({ message, auditId });
    setUndoError(null);
  }

  async function undo() {
    setUndoBusy(true);
    setUndoError(null);

    try {
      await request(`/audit/${toast.auditId}/undo`, { method: 'POST', body: {} });
      changed('Change undone.');
    } catch (error) {
      setUndoError(error);
    } finally {
      setUndoBusy(false);
    }
  }

  return (
    <WorkspaceContext.Provider value={{ revision, changed, coverage }}>
      {children}
      {toast && (
        <aside className="toast" aria-label="Notification">
          <div role="status">{toast.message}</div>
          {toast.auditId && (
            <Button onClick={undo} busy={undoBusy}>
              Undo
            </Button>
          )}
          <Button
            disabled={undoBusy}
            onClick={() => {
              setToast(null);
              setUndoError(null);
            }}
            aria-label="Dismiss notification"
          >
            ×
          </Button>
          <ErrorNotice error={undoError} />
        </aside>
      )}
    </WorkspaceContext.Provider>
  );
}
