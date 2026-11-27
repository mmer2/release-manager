import { useState, type FormEvent } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { ApiError } from "../api/client";
import { AuthShell } from "../app/AuthShell";
import { Field } from "../app/Field";
import { useLogin, useSession } from "./useSession";

interface LocationState {
  from?: { pathname?: string; search?: string };
}

export function LoginPage() {
  const { me } = useSession();
  const login = useLogin();
  const navigate = useNavigate();
  const location = useLocation();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");

  const from = (location.state as LocationState | null)?.from;
  const destination = from?.pathname ? `${from.pathname}${from.search ?? ""}` : "/";

  // Already signed in (e.g. opened /login in a second tab).
  if (me && !login.isPending && !login.isSuccess) {
    return (
      <Navigate to={me.must_change_password ? "/change-password" : destination} replace />
    );
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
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
          <p role="alert" className="form-alert">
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
        <button type="submit" className="btn btn-primary" disabled={login.isPending}>
          {login.isPending ? "Signing in" : "Sign in"}
        </button>
      </form>
    </AuthShell>
  );
}
