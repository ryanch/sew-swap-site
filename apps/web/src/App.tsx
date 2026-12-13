import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { AuthProvider, RequireAuth, RequireRole, useAuth } from './auth/AuthContext';
import AdminUsersPage from './pages/AdminUsersPage';
import EmailsPage from './pages/EmailsPage';
import HelperInvitePage from './pages/HelperInvitePage';
import HelpersPage from './pages/HelpersPage';
import HomePage from './pages/HomePage';
import LandingPage from './pages/LandingPage';
import LoginPage from './pages/LoginPage';
import MakesPage from './pages/MakesPage';
import MyPodsPage from './pages/MyPodsPage';
import PodPage from './pages/PodPage';
import SiteFooter from './SiteFooter';
import SiteHeader from './SiteHeader';
import SwapDetailPage from './pages/SwapDetailPage';
import SwapJoinPage from './pages/SwapJoinPage';
import SwapMemberPage from './pages/SwapMemberPage';
import SwapMembersPage from './pages/SwapMembersPage';
import SwapFormPage from './pages/SwapFormPage';
import SwapPodsPage from './pages/SwapPodsPage';
import SwapsPage from './pages/SwapsPage';
import StatusPage from './pages/StatusPage';
import VerifyPage from './pages/VerifyPage';

/** Signed-in people get their home page; everyone else sees the public landing page. */
function Home() {
  const { user, loading } = useAuth();
  if (loading) return <main><p className="muted">Loading…</p></main>;
  return user ? <HomePage /> : <LandingPage />;
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <SiteHeader />
        <Routes>
          <Route
            path="/"
            element={<Home />}
          />
          <Route
            path="/makes"
            element={
              <RequireAuth>
                <MakesPage />
              </RequireAuth>
            }
          />
          <Route
            path="/emails"
            element={
              <RequireAuth>
                <EmailsPage />
              </RequireAuth>
            }
          />
          <Route
            path="/admin/users"
            element={
              <RequireAuth>
                <RequireRole role="admin">
                  <AdminUsersPage />
                </RequireRole>
              </RequireAuth>
            }
          />
          <Route
            path="/swaps"
            element={
              <RequireAuth>
                <SwapsPage />
              </RequireAuth>
            }
          />
          <Route
            path="/swaps/:swapId"
            element={
              <RequireAuth>
                <SwapDetailPage />
              </RequireAuth>
            }
          />
          <Route
            path="/swaps/:swapId/join"
            element={
              <RequireAuth>
                <SwapJoinPage />
              </RequireAuth>
            }
          />
          <Route
            path="/manage/swaps"
            element={
              <RequireAuth>
                <RequireRole role="swap_manager">
                  <SwapsPage mine />
                </RequireRole>
              </RequireAuth>
            }
          />
          <Route
            path="/manage/swaps/new"
            element={
              <RequireAuth>
                <RequireRole role="swap_manager">
                  <SwapFormPage />
                </RequireRole>
              </RequireAuth>
            }
          />
          <Route
            path="/manage/swaps/:swapId/edit"
            element={
              // Not gated on swap_manager: super helpers may edit too. The page checks canEdit.
              <RequireAuth>
                <SwapFormPage />
              </RequireAuth>
            }
          />
          <Route
            path="/manage/swaps/:swapId/members"
            element={
              <RequireAuth>
                <SwapMembersPage />
              </RequireAuth>
            }
          />
          <Route
            path="/manage/swaps/:swapId/members/:userId"
            element={
              <RequireAuth>
                <SwapMemberPage />
              </RequireAuth>
            }
          />
          <Route
            path="/manage/swaps/:swapId/pods"
            element={
              <RequireAuth>
                <SwapPodsPage />
              </RequireAuth>
            }
          />
          <Route
            path="/manage/swaps/:swapId/pods/:podId"
            element={
              <RequireAuth>
                <PodPage />
              </RequireAuth>
            }
          />
          <Route
            path="/manage/swaps/:swapId/helpers"
            element={
              <RequireAuth>
                <HelpersPage />
              </RequireAuth>
            }
          />
          <Route
            path="/my-pods"
            element={
              <RequireAuth>
                <MyPodsPage />
              </RequireAuth>
            }
          />
          <Route
            path="/my-pods/:swapId"
            element={
              <RequireAuth>
                <MyPodsPage />
              </RequireAuth>
            }
          />
          <Route
            path="/helper-invite/:token"
            element={
              <RequireAuth>
                <HelperInvitePage />
              </RequireAuth>
            }
          />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/login/verify" element={<VerifyPage />} />
          <Route path="/status" element={<StatusPage />} />
        </Routes>
        <SiteFooter />
      </AuthProvider>
    </BrowserRouter>
  );
}
