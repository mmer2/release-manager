import { Route, Routes } from "react-router-dom";
import { AuditLogPage } from "../admin/audit/AuditLogPage";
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
