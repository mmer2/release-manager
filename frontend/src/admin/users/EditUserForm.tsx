import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApiError } from "../../api/client";
import { Field, SelectField } from "../../app/Field";
import { errorMessage } from "../../app/format";
import { ROLE_LABELS, type Role } from "../../auth/useSession";
import { ROLES, useResetPassword, useUpdateUser, type User } from "./api";

interface EditProps {
  user: User;
  onDone: () => void;
  /** Close the form and refetch, for when the row changed underneath the editor. */
  onReload: () => void;
}

// Same wording as the server so a blank and a malformed address read alike.
const EMAIL_REQUIRED = "Enter an email address like name@example.com.";

export function EditUserForm({ user, onDone, onReload }: EditProps) {
  const update = useUpdateUser();
  const [displayName, setDisplayName] = useState(user.display_name);
  const [role, setRole] = useState<Role>(user.role);
  const [email, setEmail] = useState(user.email ?? "");
  // Users created before emails existed have none; saving the form is when one gets added.
  const [emailMissing, setEmailMissing] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const alertRef = useRef<HTMLParagraphElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  // The panel opens on demand, so the first field is where the user's attention should land.
  useEffect(() => nameRef.current?.focus(), []);

  const failure = update.error instanceof ApiError ? update.error : null;
  const nameError = failure?.fields?.find((f) => f.field === "display_name")?.message;
  const emailError = emailMissing
    ? EMAIL_REQUIRED
    : failure?.code === "email_taken"
      ? failure.message
      : failure?.fields?.find((f) => f.field === "email")?.message;

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (update.isPending) return;
    const name = displayName.trim();
    const address = email.trim().toLowerCase();
    if (!address) {
      setEmailMissing(true);
      emailRef.current?.focus();
      return;
    }
    const changed = {
      display_name: name !== user.display_name ? name : undefined,
      email: address !== user.email ? address : undefined,
      role: role !== user.role ? role : undefined,
    };
    if (Object.values(changed).every((v) => v === undefined)) {
      onDone();
      return;
    }
    update.mutate(
      { id: user.id, row_version: user.row_version, ...changed },
      {
        onSuccess: onDone,
        onError: () => queueMicrotask(() => alertRef.current?.focus()),
      },
    );
  }

  return (
    <form
      aria-label={`Edit ${user.display_name}`}
      onSubmit={onSubmit}
      noValidate
      className="form inline-form"
    >
      {update.error && !nameError && !emailError && (
        <div role="alert" className="form-alert session-error">
          <p tabIndex={-1} ref={alertRef}>
            {errorMessage(update.error)}
          </p>
          {failure?.code === "stale_row_version" && (
            <button type="button" className="btn btn-quiet" onClick={onReload}>
              Reload users
            </button>
          )}
        </div>
      )}
      <div className="form-grid">
        <Field
          label="Display name"
          name="display_name"
          required
          ref={nameRef}
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          error={nameError}
        />
        <Field
          label="Email"
          name="email"
          type="email"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          required
          ref={emailRef}
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            setEmailMissing(false);
          }}
          error={emailError}
        />
        <SelectField
          label="Role"
          name="role"
          value={role}
          onChange={(e) => setRole(e.target.value as Role)}
        >
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABELS[r]}
            </option>
          ))}
        </SelectField>
      </div>
      <div className="form-actions">
        <button
          type="submit"
          className="btn btn-primary"
          aria-disabled={update.isPending}
        >
          {update.isPending ? "Saving" : "Save changes"}
        </button>
        <button type="button" className="btn btn-quiet" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}

interface ResetProps {
  user: User;
  onDone: (user: User) => void;
  onCancel: () => void;
}

export function ResetPasswordForm({ user, onDone, onCancel }: ResetProps) {
  const reset = useResetPassword();
  const [password, setPassword] = useState("");
  const passwordRef = useRef<HTMLInputElement>(null);
  useEffect(() => passwordRef.current?.focus(), []);
  const failure = reset.error instanceof ApiError ? reset.error : null;
  const fieldError = failure?.fields?.find(
    (f) => f.field === "temporary_password",
  )?.message;

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (reset.isPending) return;
    reset.mutate(
      { id: user.id, temporary_password: password },
      { onSuccess: onDone, onError: () => setPassword("") },
    );
  }

  return (
    <form
      aria-label={`Reset password for ${user.display_name}`}
      onSubmit={onSubmit}
      noValidate
      className="form inline-form"
    >
      {reset.error && !fieldError && (
        <p role="alert" className="form-alert">
          {errorMessage(reset.error)}
        </p>
      )}
      <div className="form-grid">
        <Field
          label="Temporary password"
          name="temporary_password"
          type="password"
          autoComplete="new-password"
          required
          ref={passwordRef}
          hint={`12 to 128 characters. ${user.display_name} is signed out everywhere and must change it at next sign-in.`}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={fieldError}
        />
      </div>
      <div className="form-actions">
        <button type="submit" className="btn btn-danger" aria-disabled={reset.isPending}>
          {reset.isPending ? "Resetting" : "Reset password"}
        </button>
        <button type="button" className="btn btn-quiet" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

interface DangerProps {
  user: User;
  isSelf: boolean;
  busy: boolean;
  onReset: () => void;
  onToggleActive: () => void;
}

/**
 * Account-level actions that act at once, kept apart from Save/Cancel so a slip of the mouse
 * cannot reach them. Reactivate undoes a deactivation, so it is an ordinary secondary control.
 */
export function AccountActions({
  user,
  isSelf,
  busy,
  onReset,
  onToggleActive,
}: DangerProps) {
  // You cannot deactivate yourself or reset your own password here: Change password covers the latter.
  if (isSelf) return null;
  return (
    <div
      className="danger-group"
      role="group"
      aria-label={`Account actions for ${user.display_name}`}
    >
      {!user.is_active ? (
        <button
          type="button"
          className="btn btn-quiet btn-small"
          aria-disabled={busy}
          onClick={onToggleActive}
        >
          Reactivate
        </button>
      ) : (
        <button
          type="button"
          className="btn btn-danger-quiet btn-small"
          aria-disabled={busy}
          onClick={onToggleActive}
        >
          Deactivate
        </button>
      )}
      <button
        type="button"
        className="btn btn-danger-quiet btn-small"
        // Opening it swaps this group for the reset form, so while visible it is always closed.
        aria-expanded={false}
        onClick={onReset}
      >
        Reset password
      </button>
    </div>
  );
}
