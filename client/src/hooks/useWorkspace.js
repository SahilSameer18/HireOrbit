import { useContext } from 'react';
import { WorkspaceContext } from '../context/workspace';

/** Access invalidation, coverage, and action notifications from feature components. */
export function useWorkspace() {
  return useContext(WorkspaceContext);
}
