import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ApiError } from "../api/client";
import { Field } from "../app/Field";
import { useChangePassword } from "./useSession";

const MISMATCH = "The passwords don't match.";

interface Props {
  /** Called once the password has changed; the fields are already cleared. */
  onChanged: () => void;
  /** Further controls after the submit button, such as the forced page's Sign out. */
  actions?: ReactNode;
}

/**
 * Current password, then the new one twice. Used by the forced first-sign-in change and by a
 * user changing their own password from the name menu.
 */
export function ChangePasswordForm({ onChanged, actions }: Props) {
  const change = useChangePassword();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  // Set on submit, so the message waits until they have tried; gone as soon as the two match.
  const [mismatchShown, setMismatchShown] = useState(false);
  const currentRef = useRef<HTMLInputElement>(null);
  const nextRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);
  const alertRef = useRef<HTMLParagraphElement>(null);
  const failure = change.error;
  const mismatch = mismatchShown && next !== confirm;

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

  function clear() {
    setCurrent("");
    setNext("");
    setConfirm("");
    setMismatchShown(false);
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (change.isPending) return;
    if (next !== confirm) {
      // Caught here: a typo in the new password would otherwise lock them out of the account.
      setMismatchShown(true);
      confirmRef.current?.focus();
      return;
    }
    change.mutate(
      { current_password: current, new_password: next },
      {
        onSuccess: () => {
          clear();
          onChanged();
        },
        // Do not leave typed secrets in the DOM after a rejection.
        onError: clear,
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
      <Field
        label="Confirm new password"
        name="confirm_password"
        type="password"
        autoComplete="new-password"
        required
        ref={confirmRef}
        value={confirm}
        onChange={(e) => setConfirm(e.target.value)}
        error={mismatch ? MISMATCH : undefined}
      />
      <div className="form-actions">
        <button
          type="submit"
          className="btn btn-primary"
          aria-disabled={change.isPending}
        >
          {change.isPending ? "Changing password" : "Change password"}
        </button>
        {actions}
      </div>
    </form>
  );
}
