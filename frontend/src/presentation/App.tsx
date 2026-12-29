import { Route, Routes } from 'react-router-dom';
import { RequireAdmin } from './auth/RequireAdmin';
import { RequireAuth } from './auth/RequireAuth';
import { Header } from './components/Header';
import { AdminClientsPage } from './pages/AdminClientsPage';
import { AdminUsersPage } from './pages/AdminUsersPage';
import { AdminFamiliesPage } from './pages/AdminFamiliesPage';
import { AuthCallbackPage } from './pages/AuthCallbackPage';
import { AuthErrorPage } from './pages/AuthErrorPage';
import { FamilyPage } from './pages/FamilyPage';
import { LogoutConfirmPage } from './pages/LogoutConfirmPage';
import { LoginPage } from './pages/LoginPage';
import { PrivacyPage } from './pages/PrivacyPage';
import { ProfilePage } from './pages/ProfilePage';

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/auth/callback" element={<AuthCallbackPage />} />
      <Route path="/logout/confirm" element={<LogoutConfirmPage />} />
      <Route path="/error" element={<AuthErrorPage />} />
      <Route path="/confidentialite" element={<PrivacyPage />} />
      <Route
        path="/"
        element={
          <RequireAuth>
            <div className="text-ink min-h-screen">
              <Header />
              <ProfilePage />
            </div>
          </RequireAuth>
        }
      />
      <Route
        path="/famille"
        element={
          <RequireAuth>
            <div className="text-ink min-h-screen">
              <Header />
              <FamilyPage />
            </div>
          </RequireAuth>
        }
      />
      {/* Not under /admin: that prefix belongs to the API, so a reload would show its JSON. */}
      <Route
        path="/gestion/utilisateurs"
        element={
          <RequireAdmin>
            <div className="text-ink min-h-screen">
              <Header />
              <AdminUsersPage />
            </div>
          </RequireAdmin>
        }
      />
      <Route
        path="/gestion/applications"
        element={
          <RequireAdmin>
            <div className="text-ink min-h-screen">
              <Header />
              <AdminClientsPage />
            </div>
          </RequireAdmin>
        }
      />
      <Route
        path="/gestion/familles"
        element={
          <RequireAdmin>
            <div className="text-ink min-h-screen">
              <Header />
              <AdminFamiliesPage />
            </div>
          </RequireAdmin>
        }
      />
    </Routes>
  );
}
