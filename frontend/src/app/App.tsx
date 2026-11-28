import { Route, Routes } from "react-router-dom";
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
