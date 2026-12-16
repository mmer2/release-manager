import { Navigate, useNavigate } from "react-router-dom";
import { AuthShell } from "../app/AuthShell";
import { ChangePasswordForm } from "./ChangePasswordForm";
import { SessionError } from "./SessionError";
import { useLogout, useSession } from "./useSession";

/** The change forced after an admin sets a temporary password, outside the app's shell. */
export function ChangePasswordPage() {
  const { me, isLoading, error: sessionError, retry } = useSession();
  const logout = useLogout();
  const navigate = useNavigate();

  if (isLoading)
    return (
      <p className="status-note" role="status">
        Loading
      </p>
    );
  if (sessionError) return <SessionError onRetry={retry} />;
  if (!me) return <Navigate to="/login" replace />;

  return (
    <AuthShell
      title="Change password"
      lede={
        me.must_change_password
          ? "Choose a new password before you continue. The temporary one no longer works after this."
          : "Choose a new password for your account."
      }
    >
      <ChangePasswordForm
        onChanged={() => navigate("/", { replace: true })}
        actions={
          <button type="button" className="btn btn-quiet" onClick={() => logout.mutate()}>
            Sign out
          </button>
        }
      />
    </AuthShell>
  );
}
