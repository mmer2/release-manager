import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApiError } from "../../api/client";
import { Field, SelectField } from "../../app/Field";
import { errorMessage } from "../../app/format";
import { ROLE_LABELS, type Role } from "../../auth/useSession";
import { ROLES, useCreateUser, type User } from "./api";

interface Props {
  onCreated: (user: User) => void;
  onCancel: () => void;
}

export function CreateUserForm({ onCreated, onCancel }: Props) {
  const create = useCreateUser();
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("reader");
  const [password, setPassword] = useState("");
  const alertRef = useRef<HTMLParagraphElement>(null);
  const usernameRef = useRef<HTMLInputElement>(null);
  useEffect(() => usernameRef.current?.focus(), []);

  const failure = create.error instanceof ApiError ? create.error : null;
  const fieldMessage = (name: string) =>
    failure?.fields?.find((f) => f.field === name)?.message;
  const usernameError =
    failure?.code === "username_taken" ? failure.message : fieldMessage("username");
  const displayNameError = fieldMessage("display_name");
  const emailError =
    failure?.code === "email_taken" ? failure.message : fieldMessage("email");
  const passwordError = fieldMessage("temporary_password");
  const formMessage =
    create.error && !usernameError && !displayNameError && !emailError && !passwordError
      ? errorMessage(create.error)
      : null;

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (create.isPending) return;
    create.mutate(
      {
        username: username.trim().toLowerCase(),
        display_name: displayName.trim(),
        email: email.trim(),
        role,
        temporary_password: password,
      },
      {
        onSuccess: onCreated,
        // Do not leave a typed secret in the DOM after a rejection.
        onError: () => {
          setPassword("");
          queueMicrotask(() => alertRef.current?.focus());
        },
      },
    );
  }

  return (
    <form
      aria-label="Create user"
      onSubmit={onSubmit}
      noValidate
      className="form inline-form"
    >
      {formMessage && (
        <p role="alert" tabIndex={-1} ref={alertRef} className="form-alert">
          {formMessage}
        </p>
      )}
      {/* Row one is who they are; row two is what they can do and how they sign in. */}
      <div className="form-grid form-grid-3">
        <Field
          label="Username"
          name="username"
          ref={usernameRef}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          required
          hint="3 to 64 characters: letters, digits, dot, dash or underscore."
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          error={usernameError}
        />
        <Field
          label="Display name"
          name="display_name"
          autoComplete="off"
          required
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          error={displayNameError}
        />
        <Field
          label="Email"
          name="email"
          type="email"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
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
        <Field
          label="Temporary password"
          name="temporary_password"
          type="password"
          autoComplete="new-password"
          required
          hint="12 to 128 characters. They must change it when they first sign in."
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={passwordError}
        />
      </div>
      <div className="form-actions">
        <button
          type="submit"
          className="btn btn-primary"
          aria-disabled={create.isPending}
        >
          {create.isPending ? "Creating user" : "Create user"}
        </button>
        <button type="button" className="btn btn-quiet" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
