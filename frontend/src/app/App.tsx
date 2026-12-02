import { lazy, Suspense } from "react";
import { Link, Route, Routes, useParams } from "react-router-dom";
import { AuditLogPage } from "../admin/audit/AuditLogPage";
import { ComponentsPage } from "../admin/components/ComponentsPage";
import { DestinationsPage } from "../admin/destinations/DestinationsPage";
import { UsersPage } from "../admin/users/UsersPage";
import { ChangePasswordPage } from "../auth/ChangePasswordPage";
import { LoginPage } from "../auth/LoginPage";
import { RequireAuth } from "../auth/RequireAuth";
import { HomePage } from "./HomePage";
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

const pageLoading = (
  <p className="status-note" role="status">
    Loading
  </p>
);

function ReleasePlaceholder() {
  const { version } = useParams();
  return (
    <>
      <h1 className="page-title">Release {version}</h1>
      <p className="page-lede">
        <Link to="/releases">Back to Releases</Link>
      </p>
    </>
  );
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/change-password" element={<ChangePasswordPage />} />
      <Route
        element={
          <RequireAuth>
            <Layout />
          </RequireAuth>
        }
      >
        <Route index element={<HomePage />} />
        <Route path="*" element={<NotFoundPage />} />
        <Route
          path="releases"
          element={
            <Suspense fallback={pageLoading}>
              <ReleasesPage />
            </Suspense>
          }
        />
        {/* Task 6 replaces this placeholder with the release detail page. */}
        <Route path="releases/:version" element={<ReleasePlaceholder />} />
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
      </Route>
    </Routes>
  );
}
