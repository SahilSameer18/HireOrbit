import { BrowserRouter } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { AppRoutes } from './routes/AppRoutes';
import { AuthBoundary } from './components/AuthBoundary';

/** Compose shared providers; feature behavior lives with its corresponding page. */
export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <AuthBoundary>
          <AppRoutes />
        </AuthBoundary>
      </AuthProvider>
    </BrowserRouter>
  );
}
