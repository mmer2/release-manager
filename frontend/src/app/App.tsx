import { Route, Routes } from "react-router-dom";
import { ChangePasswordPage } from "../auth/ChangePasswordPage";
import { LoginPage } from "../auth/LoginPage";
import { RequireAuth } from "../auth/RequireAuth";
import { HomePage } from "./HomePage";
import { NotFoundPage } from "./NotFoundPage";
import { Layout } from "./Layout";

// Placeholder until the admin screens land; the routes and permissions are final.
function Pending({ title }: { title: string }) {
  return (
    <>
      <h1 className="page-title">{title}</h1>
      <p className="page-lede">This page is not built yet.</p>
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
          path="admin/users"
          element={
            <RequireAuth permission="manage_users">
              <Pending title="Users" />
            </RequireAuth>
          }
        />
        <Route
          path="admin/audit"
          element={
            <RequireAuth permission="view">
              <Pending title="Audit log" />
            </RequireAuth>
          }
        />
      </Route>
    </Routes>
  );
}
