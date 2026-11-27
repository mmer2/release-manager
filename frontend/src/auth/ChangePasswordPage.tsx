import { useState, type FormEvent } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { ApiError } from "../api/client";
import { AuthShell } from "../app/AuthShell";
import { Field } from "../app/Field";
import { useChangePassword, useLogout, useSession } from "./useSession";

export function ChangePasswordPage() {
  const { me, isLoading } = useSession();
  const change = useChangePassword();
  const logout = useLogout();
  const navigate = useNavigate();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");

  if (isLoading)
    return (
      <p className="status-note" role="status">
        Loading
      </p>
    );
  if (!me) return <Navigate to="/login" replace />;

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    change.mutate(
      { current_password: current, new_password: next },
      { onSuccess: () => navigate("/", { replace: true }) },
    );
  }

  const error = change.error instanceof ApiError ? change.error : null;
  const fieldMessage = (name: string) =>
    error?.fields?.find((f) => f.field === name)?.message;
  const newPasswordError = fieldMessage("new_password");
  const currentError = fieldMessage("current_password");
  // Anything not tied to an input is shown once, above the form.
  const formMessage =
    error && !newPasswordError && !currentError
      ? error.message
      : change.error && !error
        ? "Could not reach the server. Try again."
        : null;

  return (
    <AuthShell
      title="Change password"
      lede={
        me.must_change_password
          ? "Choose a new password before you continue. The temporary one no longer works after this."
          : "Choose a new password for your account."
      }
    >
      <form onSubmit={onSubmit} noValidate className="form">
        {formMessage && (
          <p role="alert" className="form-alert">
            {formMessage}
          </p>
        )}
        <Field
          label="Current password"
          name="current_password"
          type="password"
          autoComplete="current-password"
          required
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
          error={currentError}
        />
        <Field
          label="New password"
          name="new_password"
          type="password"
          autoComplete="new-password"
          required
          hint="12 to 128 characters. A phrase is easier to remember than a jumble."
          value={next}
          onChange={(e) => setNext(e.target.value)}
          error={newPasswordError}
        />
        <div className="form-actions">
          <button type="submit" className="btn btn-primary" disabled={change.isPending}>
            {change.isPending ? "Changing password" : "Change password"}
          </button>
          <button
            type="button"
            className="btn btn-quiet"
            onClick={() =>
              logout.mutate(undefined, { onSuccess: () => navigate("/login") })
            }
          >
            Sign out
          </button>
        </div>
      </form>
    </AuthShell>
  );
}
