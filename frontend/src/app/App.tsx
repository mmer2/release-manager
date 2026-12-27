import { lazy, Suspense } from "react";
import { Route, Routes } from "react-router-dom";
import { AuditLogPage } from "../admin/audit/AuditLogPage";
import { ComponentsPage } from "../admin/components/ComponentsPage";
import { DestinationsPage } from "../admin/destinations/DestinationsPage";
import { SystemSettingsPage } from "../admin/settings/SystemSettingsPage";
import { UsersPage } from "../admin/users/UsersPage";
import { AccountPasswordPage } from "../auth/AccountPasswordPage";
import { ChangePasswordPage } from "../auth/ChangePasswordPage";
import { ForgotPasswordPage } from "../auth/ForgotPasswordPage";
import { LoginPage } from "../auth/LoginPage";
import { RequireAuth } from "../auth/RequireAuth";
import { ResetPasswordPage } from "../auth/ResetPasswordPage";
import { HomePage } from "../home/HomePage";
import { NotFoundPage } from "./NotFoundPage";
import { Layout } from "./Layout";

// Markdown rendering and drag-and-drop are only needed here; keep them out of the main bundle.
const TemplatePage = lazy(() =>
  import("../admin/template/TemplatePage").then((m) => ({ default: m.TemplatePage })),
);

// Releases render Markdown summaries; lazy-loading keeps the Markdown renderer out of the main bundle.
const ReleasesPage = lazy(() =>
  import("../releases/ReleasesPage").then((m) => ({ default: m.ReleasesPage })),
);
const ReleasePage = lazy(() =>
  import("../releases/ReleasePage").then((m) => ({ default: m.ReleasePage })),
);

const pageLoading = (
  <p className="status-note" role="status">
    Loading
  </p>
);

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/change-password" element={<ChangePasswordPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route
        element={
          <RequireAuth>
            <Layout />
          </RequireAuth>
        }
      >
        <Route index element={<HomePage />} />
        <Route path="account/password" element={<AccountPasswordPage />} />
        <Route path="*" element={<NotFoundPage />} />
        <Route
          path="releases"
          element={
            <Suspense fallback={pageLoading}>
              <ReleasesPage />
            </Suspense>
          }
        />
        <Route
          path="releases/:version"
          element={
            <Suspense fallback={pageLoading}>
              <ReleasePage />
            </Suspense>
          }
        />
        <Route
          path="admin/components"
          element={
            <RequireAuth permission="manage_catalogue">
              <ComponentsPage />
            </RequireAuth>
          }
        />
        <Route
          path="admin/destinations"
          element={
            <RequireAuth permission="manage_catalogue">
              <DestinationsPage />
            </RequireAuth>
          }
        />
        <Route
          path="admin/template"
          element={
            <RequireAuth permission="manage_template">
              <Suspense fallback={pageLoading}>
                <TemplatePage />
              </Suspense>
            </RequireAuth>
          }
        />
        <Route
          path="admin/users"
          element={
            <RequireAuth permission="manage_users">
              <UsersPage />
            </RequireAuth>
          }
        />
        <Route
          path="admin/audit"
          element={
            <RequireAuth permission="view_audit">
              <AuditLogPage />
            </RequireAuth>
          }
        />
        <Route
          path="admin/settings"
          element={
            <RequireAuth permission="manage_system">
              <SystemSettingsPage />
            </RequireAuth>
          }
        />
      </Route>
    </Routes>
  );
}
