import { useContext } from 'react';
import { AuthContext } from '../context/auth';

/** Access session state without coupling consumers to the provider component. */
export function useAuth() {
  return useContext(AuthContext);
}
