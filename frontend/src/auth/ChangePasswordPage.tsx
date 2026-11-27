import { useEffect, useRef, useState, type FormEvent } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { ApiError } from "../api/client";
import { AuthShell } from "../app/AuthShell";
import { Field } from "../app/Field";
import { SessionError } from "./SessionError";
import { useChangePassword, useLogout, useSession } from "./useSession";

export function ChangePasswordPage() {
  const { me, isLoading, error: sessionError, retry } = useSession();
  const change = useChangePassword();
  const logout = useLogout();
  const navigate = useNavigate();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const currentRef = useRef<HTMLInputElement>(null);
  const nextRef = useRef<HTMLInputElement>(null);
  const alertRef = useRef<HTMLParagraphElement>(null);
  const failure = change.error;

  // After a failed submit, put focus on the first invalid input (or the alert), so the
  // aria-describedby message is read out.
  useEffect(() => {
    if (!failure) return;
    const fields = failure instanceof ApiError ? (failure.fields ?? []) : [];
    const has = (name: string) => fields.some((f) => f.field === name);
    const target = has("current_password")
      ? currentRef.current
      : has("new_password")
        ? nextRef.current
        : alertRef.current;
    target?.focus();
  }, [failure]);

  if (isLoading)
    return (
      <p className="status-note" role="status">
        Loading
      </p>
    );
  if (sessionError) return <SessionError onRetry={retry} />;
  if (!me) return <Navigate to="/login" replace />;

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (change.isPending) return;
    change.mutate(
      { current_password: current, new_password: next },
      {
        onSuccess: () => navigate("/", { replace: true }),
        // Do not leave typed secrets in the DOM after a rejection.
        onError: () => {
          setCurrent("");
          setNext("");
        },
      },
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
          <p role="alert" tabIndex={-1} ref={alertRef} className="form-alert">
            {formMessage}
          </p>
        )}
        <Field
          label="Current password"
          name="current_password"
          type="password"
          autoComplete="current-password"
          required
          ref={currentRef}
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
          ref={nextRef}
          value={next}
          onChange={(e) => setNext(e.target.value)}
          error={newPasswordError}
        />
        <div className="form-actions">
          <button
            type="submit"
            className="btn btn-primary"
            aria-disabled={change.isPending}
          >
            {change.isPending ? "Changing password" : "Change password"}
          </button>
          <button type="button" className="btn btn-quiet" onClick={() => logout.mutate()}>
            Sign out
          </button>
        </div>
      </form>
    </AuthShell>
  );
}
