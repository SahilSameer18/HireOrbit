import { Navigate, Route, Routes } from 'react-router-dom';
import { AppLayout } from '../components/layout/AppLayout';
import { EmptyState } from '../components/ui';
import { ProtectedRoute } from './ProtectedRoute';
import { AuthPage } from '../features/auth/AuthPage';
import { TodayPage } from '../features/today/TodayPage';
import { ApplicationsPage } from '../features/applications/ApplicationsPage';
import { ApplicationPage } from '../features/applications/ApplicationPage';
import { ReviewPage } from '../features/review/ReviewPage';
import { SettingsPage, SettingsLayout } from '../features/settings/SettingsPage';
import { CoveragePage } from '../features/coverage/CoveragePage';

/** Route declarations contain no data fetching or feature logic. */
export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<AuthPage />} />
      <Route path="/invite" element={<AuthPage invite />} />
      <Route path="/invite/accept" element={<AuthPage invite />} />
      <Route element={<ProtectedRoute />}>
        <Route element={<AppLayout />}>
          <Route index element={<Navigate to="/today" replace />} />
          <Route path="today" element={<TodayPage />} />
          <Route path="applications" element={<ApplicationsPage />} />
          <Route path="applications/:id" element={<ApplicationPage />} />
          <Route path="review" element={<ReviewPage />} />
          <Route path="settings" element={<SettingsLayout />}>
            <Route index element={<SettingsPage />} />
            <Route path="coverage" element={<CoveragePage />} />
          </Route>
          <Route
            path="*"
            element={
              <EmptyState title="Page not found">
                Use the navigation above to return to your workspace.
              </EmptyState>
            }
          />
        </Route>
      </Route>
    </Routes>
  );
}
