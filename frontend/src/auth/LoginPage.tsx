import { useEffect, useRef, useState, type FormEvent } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { ApiError } from "../api/client";
import { AuthShell } from "../app/AuthShell";
import { Field } from "../app/Field";
import { SessionError } from "./SessionError";
import { useLogin, useSession } from "./useSession";

interface LocationState {
  from?: { pathname?: string; search?: string };
}

export function LoginPage() {
  const { me, error: sessionError, retry } = useSession();
  const login = useLogin();
  const navigate = useNavigate();
  const location = useLocation();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const alertRef = useRef<HTMLParagraphElement>(null);
  const failed = login.isError;

  // Move focus to the error so screen-reader users hear it and keyboard users are not left on a stale button.
  useEffect(() => {
    if (failed) alertRef.current?.focus();
  }, [failed]);

  const from = (location.state as LocationState | null)?.from;
  const destination = from?.pathname ? `${from.pathname}${from.search ?? ""}` : "/";

  if (sessionError) return <SessionError onRetry={retry} />;

  // Already signed in (e.g. opened /login in a second tab).
  if (me && !login.isPending && !login.isSuccess) {
    return (
      <Navigate to={me.must_change_password ? "/change-password" : destination} replace />
    );
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (login.isPending) return;
    login.mutate(
      { username: username.trim(), password },
      {
        onSuccess: (session) =>
          navigate(session.must_change_password ? "/change-password" : destination, {
            replace: true,
          }),
      },
    );
  }

  const error = login.error;
  const message =
    error instanceof ApiError
      ? error.message
      : error
        ? "Could not reach the server. Try again."
        : null;

  return (
    <AuthShell title="Sign in" lede="Use the account an administrator created for you.">
      <form onSubmit={onSubmit} noValidate className="form">
        {message && (
          <p role="alert" tabIndex={-1} ref={alertRef} className="form-alert">
            {message}
          </p>
        )}
        <Field
          label="Username"
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          required
          value={username}
          onChange={(e) => setUsername(e.target.value)}
        />
        <Field
          label="Password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <button type="submit" className="btn btn-primary" aria-disabled={login.isPending}>
          {login.isPending ? "Signing in" : "Sign in"}
        </button>
      </form>
    </AuthShell>
  );
}
