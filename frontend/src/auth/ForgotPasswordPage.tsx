import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { ApiError } from "../api/client";
import { AuthShell } from "../app/AuthShell";
import { Field } from "../app/Field";
import { useRequestPasswordReset } from "./passwordReset";

export function ForgotPasswordPage() {
  const request = useRequestPasswordReset();
  const [email, setEmail] = useState("");
  const emailRef = useRef<HTMLInputElement>(null);
  const alertRef = useRef<HTMLParagraphElement>(null);
  const sentRef = useRef<HTMLParagraphElement>(null);

  const error = request.error instanceof ApiError ? request.error : null;
  const emailError = error?.fields?.find((f) => f.field === "email")?.message;
  const formMessage =
    error && !emailError
      ? error.message
      : request.error && !error
        ? "Could not reach the server. Try again."
        : null;

  useEffect(() => {
    if (!request.error) return;
    (emailError ? emailRef.current : alertRef.current)?.focus();
  }, [request.error, emailError]);

  // The form is replaced, so move focus to what replaced it.
  useEffect(() => {
    if (request.isSuccess) sentRef.current?.focus();
  }, [request.isSuccess]);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (request.isPending) return;
    request.mutate({ email: email.trim() });
  }

  return (
    <AuthShell
      title="Reset your password"
      lede="Enter the email on your account and we'll send you a link."
    >
      {request.isSuccess ? (
        <div className="auth-sent">
          {/* The same words whether or not an account matched: the page must not tell. */}
          <p tabIndex={-1} ref={sentRef} className="auth-sent-lead" role="status">
            If an account uses that email, we've sent a link. It expires in 30 minutes.
          </p>
          <p className="auth-sent-hint">
            No email on your account? Ask an Administrator to reset your password.
          </p>
          <Link to="/login" className="auth-link">
            Back to sign in
          </Link>
        </div>
      ) : (
        <form onSubmit={onSubmit} noValidate className="form">
          {formMessage && (
            <p role="alert" tabIndex={-1} ref={alertRef} className="form-alert">
              {formMessage}
            </p>
          )}
          <Field
            label="Email"
            name="email"
            type="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            required
            ref={emailRef}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            error={emailError}
          />
          <button
            type="submit"
            className="btn btn-primary"
            aria-disabled={request.isPending}
          >
            {request.isPending ? "Sending" : "Send reset link"}
          </button>
          <Link to="/login" className="auth-link">
            Back to sign in
          </Link>
        </form>
      )}
    </AuthShell>
  );
}
