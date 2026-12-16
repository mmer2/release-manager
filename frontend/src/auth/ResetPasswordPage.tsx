import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ApiError } from "../api/client";
import { AuthShell } from "../app/AuthShell";
import { Field } from "../app/Field";
import {
  readResetToken,
  useCheckResetToken,
  useConfirmPasswordReset,
} from "./passwordReset";

const MISMATCH = "The passwords don't match.";
const INVALID_CODE = "reset_link_invalid";
const INVALID_MESSAGE = "This reset link has expired or already been used.";
export const RESET_DONE_NOTICE = "Password changed. Sign in with your new password.";

function ExpiredLink() {
  return (
    <AuthShell title="Link expired" lede={INVALID_MESSAGE}>
      <Link to="/forgot-password" className="auth-link">
        Send a new link
      </Link>
    </AuthShell>
  );
}

export function ResetPasswordPage() {
  const { hash } = useLocation();
  // Read once: the token arrives in the fragment so it never reaches server logs.
  const [token] = useState(() => readResetToken(hash));
  const check = useCheckResetToken(token);
  const confirm = useConfirmPasswordReset();
  const navigate = useNavigate();
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [mismatchShown, setMismatchShown] = useState(false);
  const nextRef = useRef<HTMLInputElement>(null);
  const againRef = useRef<HTMLInputElement>(null);
  const alertRef = useRef<HTMLParagraphElement>(null);
  const mismatch = mismatchShown && next !== again;

  const error = confirm.error instanceof ApiError ? confirm.error : null;
  const newPasswordError = error?.fields?.find(
    (f) => f.field === "new_password",
  )?.message;

  useEffect(() => {
    if (!confirm.error) return;
    (newPasswordError ? nextRef.current : alertRef.current)?.focus();
  }, [confirm.error, newPasswordError]);

  if (token === null || check.isError || error?.code === INVALID_CODE)
    return <ExpiredLink />;
  if (check.isPending) {
    return (
      <AuthShell title="Set a new password" lede="Checking your link.">
        <p className="status-note" role="status">
          Loading
        </p>
      </AuthShell>
    );
  }

  const formMessage =
    error && !newPasswordError
      ? error.message
      : confirm.error && !error
        ? "Could not reach the server. Try again."
        : null;

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (confirm.isPending || token === null) return;
    if (next !== again) {
      setMismatchShown(true);
      againRef.current?.focus();
      return;
    }
    confirm.mutate(
      { token, new_password: next },
      {
        onSuccess: () =>
          navigate("/login", { replace: true, state: { notice: RESET_DONE_NOTICE } }),
        // Do not leave typed secrets in the DOM after a rejection.
        onError: () => {
          setNext("");
          setAgain("");
          setMismatchShown(false);
        },
      },
    );
  }

  return (
    <AuthShell title="Set a new password" lede="Choose a new password for your account.">
      <form onSubmit={onSubmit} noValidate className="form">
        {formMessage && (
          <p role="alert" tabIndex={-1} ref={alertRef} className="form-alert">
            {formMessage}
          </p>
        )}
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
        <Field
          label="Confirm new password"
          name="confirm_password"
          type="password"
          autoComplete="new-password"
          required
          ref={againRef}
          value={again}
          onChange={(e) => setAgain(e.target.value)}
          error={mismatch ? MISMATCH : undefined}
        />
        <button
          type="submit"
          className="btn btn-primary"
          aria-disabled={confirm.isPending}
        >
          {confirm.isPending ? "Setting password" : "Set password"}
        </button>
      </form>
    </AuthShell>
  );
}
