import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { Brand, Button } from '../ui';
import { Icon } from '../Icon';
import { QuickCapture } from '../../features/capture/QuickCapture';
import { NotificationHistoryDrawer } from '../../features/notifications/NotificationHistoryDrawer';

/** Keep navigation and capture global while page components own their feature content. */
export function AppLayout() {
  const [captureOpen, setCaptureOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const location = useLocation();

  useEffect(() => {
    document.getElementById('main-content')?.focus();
    document.title = `${location.pathname.split('/')[1]?.replace(/^./, (letter) => letter.toUpperCase()) || 'Today'} · HireOrbit`;
  }, [location.pathname]);

  return (
    <div className="app-shell">
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>
      <header className="topbar">
        <Link to="/today" aria-label="HireOrbit home">
          <Brand />
        </Link>
        <nav aria-label="Main navigation" className="nav-capsule">
          <NavLink to="/today">Today</NavLink>
          <NavLink to="/applications">Applications</NavLink>
          <NavLink to="/review">Review</NavLink>
        </nav>
        <div className="topbar-actions">
          <Button variant="primary" onClick={() => setCaptureOpen(true)}>
            <Icon name="plus" />
            Quick capture
          </Button>
          <Button
            variant="secondary"
            aria-label="Notifications"
            onClick={() => setNotificationsOpen(true)}
          >
            <Icon name="bell" />
            <span>Alerts</span>
          </Button>
          <NavLink to="/settings" className="settings-link" aria-label="Settings">
            <Icon name="settings" />
            <span>Settings</span>
          </NavLink>
        </div>
      </header>
      <main id="main-content" tabIndex={-1} className="page-content" style={{ outline: 'none' }}>
        <Outlet />
      </main>
      {captureOpen && <QuickCapture onClose={() => setCaptureOpen(false)} />}
      {notificationsOpen && (
        <NotificationHistoryDrawer onClose={() => setNotificationsOpen(false)} />
      )}
    </div>
  );
}
