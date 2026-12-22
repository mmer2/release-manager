import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { Field, SelectField } from "../../app/Field";
import { errorMessage } from "../../app/format";
import {
  useSendTestEmail,
  useUpdateEmailSettings,
  type EmailSettingsRequest,
  type SystemSettings,
} from "./api";
import { fieldError } from "./fieldError";

type Provider = EmailSettingsRequest["provider"];
type Email = SystemSettings["email"];
type Secret = "resend" | "keyId" | "secret";

const PROVIDERS: { value: Provider; label: string; hint: string }[] = [
  { value: "off", label: "Off", hint: "No emails are sent." },
  { value: "resend", label: "Resend", hint: "Sends through Resend with an API key." },
  {
    value: "ses",
    label: "AWS SES",
    hint: "Sends through Amazon SES with an access key.",
  },
];

// The request field each input answers to, in the order errors take focus.
const FIELDS = {
  from: "email_from",
  resend: "resend_api_key",
  keyId: "ses_access_key_id",
  secret: "ses_secret_access_key",
  region: "ses_region",
} as const;
type Input = keyof typeof FIELDS;

interface Draft {
  provider: Provider;
  from: string;
  resend: string;
  keyId: string;
  secret: string;
  region: string;
}

function draftOf(email: Email): Draft {
  return {
    provider: email.provider,
    from: email.email_from ?? "",
    resend: "",
    keyId: "",
    secret: "",
    region: email.ses_region ?? "",
  };
}

const NOT_REPLACING: Record<Secret, boolean> = {
  resend: false,
  keyId: false,
  secret: false,
};

export function EmailSettingsSection({
  settings,
  onNotice,
}: {
  settings: SystemSettings;
  onNotice: (message: string) => void;
}) {
  const headingId = useId();
  const email = settings.email;
  const save = useUpdateEmailSettings();
  const testEmail = useSendTestEmail();
  const [draft, setDraft] = useState<Draft>(() => draftOf(email));
  const [replacing, setReplacing] = useState(NOT_REPLACING);
  // The saved settings the draft started from. Saving the App URL bumps the shared
  // row_version without touching email, so only a change to email itself makes the draft stale.
  const [base, setBase] = useState({ email, rowVersion: settings.row_version });
  const baseIsCurrent = sameEmail(base.email, email);

  const offRef = useRef<HTMLInputElement>(null);
  const fromRef = useRef<HTMLInputElement>(null);
  const resendRef = useRef<HTMLInputElement>(null);
  const keyIdRef = useRef<HTMLInputElement>(null);
  const secretRef = useRef<HTMLInputElement>(null);
  const regionRef = useRef<HTMLSelectElement>(null);
  const saveRef = useRef<HTMLButtonElement>(null);
  const replaceResendRef = useRef<HTMLButtonElement>(null);
  const replaceKeyIdRef = useRef<HTMLButtonElement>(null);
  const replaceSecretRef = useRef<HTMLButtonElement>(null);
  // Read only from effects: the control to focus may only exist once a change renders.
  const focusTargets = {
    off: offRef,
    from: fromRef,
    resend: resendRef,
    keyId: keyIdRef,
    secret: secretRef,
    region: regionRef,
    save: saveRef,
    replaceResend: replaceResendRef,
    replaceKeyId: replaceKeyIdRef,
    replaceSecret: replaceSecretRef,
  };
  type FocusTarget = keyof typeof focusTargets;
  const pendingFocus = useRef<FocusTarget | null>(null);
  useEffect(() => {
    const target = pendingFocus.current;
    pendingFocus.current = null;
    if (target) focusTargets[target].current?.focus();
  });

  const errorFor = (input: Input) => fieldError(save.error, FIELDS[input]);
  const errorInputs = (Object.keys(FIELDS) as Input[]).filter((input) => errorFor(input));
  const formAlert =
    save.error && errorInputs.length === 0 ? errorMessage(save.error) : null;
  useEffect(() => {
    if (!save.error) return;
    const first = (Object.keys(FIELDS) as Input[]).find((input) =>
      fieldError(save.error, FIELDS[input]),
    );
    if (first) focusTargets[first].current?.focus();
    // The refs are stable; only a new error moves focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [save.error]);

  const sameProvider = draft.provider === email.provider;
  const saved = {
    resend: sameProvider && email.resend_api_key.set && email.resend_api_key.readable,
    keyId: sameProvider && email.ses_access_key_id !== null,
    secret:
      sameProvider &&
      email.ses_secret_access_key.set &&
      email.ses_secret_access_key.readable,
  };
  const unreadable = {
    resend: sameProvider && email.resend_api_key.set && !email.resend_api_key.readable,
    secret:
      sameProvider &&
      email.ses_secret_access_key.set &&
      !email.ses_secret_access_key.readable,
  };
  const showField = (secret: Secret) =>
    !saved[secret] || replacing[secret] || Boolean(errorFor(secret));

  const dirty =
    draft.provider !== email.provider ||
    (draft.provider !== "off" && draft.from.trim() !== (email.email_from ?? "")) ||
    draft.resend.trim() !== "" ||
    draft.keyId.trim() !== "" ||
    draft.secret.trim() !== "" ||
    (draft.provider === "ses" && draft.region !== (email.ses_region ?? ""));
  // With Off saved and chosen there is nothing to save.
  const idle = draft.provider === "off" && email.provider === "off";

  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));

  function reset(next: Email, rowVersion: number) {
    setDraft(draftOf(next));
    setReplacing(NOT_REPLACING);
    setBase({ email: next, rowVersion });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (save.isPending) return;
    const { provider } = draft;
    const typed = (value: string) => value.trim() || null;
    const body: EmailSettingsRequest = {
      provider,
      email_from: provider === "off" ? null : draft.from,
      resend_api_key: provider === "resend" ? typed(draft.resend) : null,
      ses_access_key_id: provider === "ses" ? typed(draft.keyId) : null,
      ses_secret_access_key: provider === "ses" ? typed(draft.secret) : null,
      ses_region: provider === "ses" ? typed(draft.region) : null,
      // A draft built on email settings that have since changed sends its own version,
      // so the server refuses it instead of the last writer silently winning.
      row_version: baseIsCurrent ? settings.row_version : base.rowVersion,
    };
    save.mutate(body, {
      onSuccess: (next) => {
        reset(next.email, next.row_version);
        // Saving Off removes Save, so focus goes to the choice that is now checked.
        pendingFocus.current = next.email.provider === "off" ? "off" : "save";
        onNotice(
          provider === "off"
            ? "Email turned off."
            : "Email settings saved. Send a test email to check them.",
        );
      },
    });
  }

  function replace(secret: Secret) {
    setReplacing((r) => ({ ...r, [secret]: true }));
    pendingFocus.current = secret;
  }

  function keepSaved(
    secret: Secret,
    button: "replaceResend" | "replaceKeyId" | "replaceSecret",
  ) {
    setReplacing((r) => ({ ...r, [secret]: false }));
    set({ [secret]: "" } as Partial<Draft>);
    pendingFocus.current = button;
  }

  const recipient = settings.test_recipient;
  const testHeld = !recipient
    ? "Add an email to your account to send a test."
    : dirty
      ? "Save your changes first."
      : !settings.app_url
        ? "Set the app URL first."
        : !email.configured
          ? "Choose a provider and save its settings first."
          : null;

  function sendTest() {
    if (testEmail.isPending || testHeld) return;
    testEmail.mutate(undefined, {
      onSuccess: () => onNotice(`Test email sent to ${recipient}.`),
    });
  }

  const providerHint = PROVIDERS.find((p) => p.value === draft.provider)?.hint;

  return (
    <section className="settings-section" aria-labelledby={headingId}>
      <h2 id={headingId} className="section-title">
        Email
      </h2>
      <div className="panel settings-list">
        <form onSubmit={submit} noValidate>
          <div className="settings-row settings-row-form">
            <span className="settings-label" id={`${headingId}-provider`}>
              Send with
            </span>
            <div className="settings-value">
              <div
                className="provider-choice"
                role="radiogroup"
                aria-labelledby={`${headingId}-provider`}
                aria-describedby={`${headingId}-provider-hint`}
              >
                {PROVIDERS.map((p) => (
                  <label key={p.value}>
                    <input
                      ref={p.value === "off" ? offRef : undefined}
                      type="radio"
                      name={`${headingId}-provider`}
                      value={p.value}
                      checked={draft.provider === p.value}
                      onChange={() => {
                        set({ provider: p.value });
                        save.reset();
                      }}
                    />
                    {p.label}
                  </label>
                ))}
              </div>
              <p id={`${headingId}-provider-hint`} className="field-hint">
                {providerHint}
              </p>
            </div>
          </div>

          {draft.provider !== "off" && (
            <div className="settings-row settings-row-form">
              <span className="settings-label">From</span>
              <div className="settings-value">
                <div className="settings-form">
                  <Field
                    ref={fromRef}
                    label="From"
                    autoComplete="off"
                    spellCheck={false}
                    maxLength={320}
                    hint="The sender people see, like Release Manager <releases@example.com>."
                    value={draft.from}
                    onChange={(e) => set({ from: e.target.value })}
                    error={errorFor("from")}
                  />
                </div>
              </div>
            </div>
          )}

          {draft.provider === "resend" && (
            <SecretRow
              label="API key"
              replaceName="Replace API key"
              savedLine="Set"
              unreadableLine={
                unreadable.resend ? "The API key can't be read. Enter it again." : null
              }
              showField={showField("resend")}
              canKeep={saved.resend}
              replaceRef={replaceResendRef}
              onReplace={() => replace("resend")}
              onKeep={() => keepSaved("resend", "replaceResend")}
            >
              <Field
                ref={resendRef}
                label="API key"
                type="password"
                autoComplete="off"
                spellCheck={false}
                maxLength={512}
                hint="A Resend API key with sending access."
                value={draft.resend}
                onChange={(e) => set({ resend: e.target.value })}
                error={errorFor("resend")}
              />
            </SecretRow>
          )}

          {draft.provider === "ses" && (
            <>
              <SecretRow
                label="Access key ID"
                replaceName="Replace access key ID"
                savedLine={email.ses_access_key_id ?? ""}
                unreadableLine={null}
                showField={showField("keyId")}
                canKeep={saved.keyId}
                replaceRef={replaceKeyIdRef}
                onReplace={() => replace("keyId")}
                onKeep={() => keepSaved("keyId", "replaceKeyId")}
              >
                <Field
                  ref={keyIdRef}
                  label="Access key ID"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={128}
                  hint="From an IAM user allowed ses:SendEmail."
                  value={draft.keyId}
                  onChange={(e) => set({ keyId: e.target.value })}
                  error={errorFor("keyId")}
                />
              </SecretRow>
              <SecretRow
                label="Secret access key"
                replaceName="Replace secret access key"
                savedLine="Set"
                unreadableLine={
                  unreadable.secret
                    ? "The secret access key can't be read. Enter it again."
                    : null
                }
                showField={showField("secret")}
                canKeep={saved.secret}
                replaceRef={replaceSecretRef}
                onReplace={() => replace("secret")}
                onKeep={() => keepSaved("secret", "replaceSecret")}
              >
                <Field
                  ref={secretRef}
                  label="Secret access key"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={512}
                  value={draft.secret}
                  onChange={(e) => set({ secret: e.target.value })}
                  error={errorFor("secret")}
                />
              </SecretRow>
              <div className="settings-row settings-row-form">
                <span className="settings-label">Region</span>
                <div className="settings-value">
                  <div className="settings-form">
                    <SelectField
                      ref={regionRef}
                      label="Region"
                      value={draft.region}
                      onChange={(e) => set({ region: e.target.value })}
                      error={errorFor("region")}
                    >
                      <option value="">Choose a region</option>
                      {email.regions.map((region) => (
                        <option key={region} value={region}>
                          {region}
                        </option>
                      ))}
                    </SelectField>
                  </div>
                </div>
              </div>
            </>
          )}

          {!idle && (
            <div className="settings-foot">
              {formAlert && (
                <p role="alert" className="form-alert settings-alert">
                  {formAlert}
                </p>
              )}
              <div className="settings-buttons">
                <button
                  type="submit"
                  ref={saveRef}
                  className="btn btn-primary btn-small"
                  aria-label="Save email settings"
                  aria-disabled={save.isPending}
                >
                  {save.isPending ? "Saving" : "Save"}
                </button>
                <button
                  type="button"
                  className="btn btn-quiet btn-small"
                  onClick={() => {
                    reset(email, settings.row_version);
                    save.reset();
                    // Cancelling back to a saved Off removes this button.
                    if (email.provider === "off") pendingFocus.current = "off";
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </form>

        <div className="settings-row settings-row-form settings-test">
          <span className="settings-label">Test</span>
          <div className="settings-value">
            <p className={recipient ? "settings-line" : "settings-line settings-unset"}>
              {recipient
                ? `Sends a test email to ${recipient}.`
                : "Your account has no email address."}
            </p>
            <div className="settings-buttons">
              <button
                type="button"
                className="btn btn-quiet btn-small"
                disabled={Boolean(testHeld)}
                aria-disabled={testEmail.isPending}
                aria-describedby={testHeld ? `${headingId}-test-held` : undefined}
                onClick={sendTest}
              >
                {testEmail.isPending ? "Sending" : "Send test email"}
              </button>
            </div>
            {testHeld && (
              <p id={`${headingId}-test-held`} className="field-hint">
                {testHeld}
              </p>
            )}
            {testEmail.isError && (
              <p role="alert" className="form-alert settings-alert">
                {errorMessage(testEmail.error)}
              </p>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

/** A credential: once saved, "Set" (or the masked ID) with Replace; otherwise its field. */
function SecretRow({
  label,
  replaceName,
  savedLine,
  unreadableLine,
  showField,
  canKeep,
  replaceRef,
  onReplace,
  onKeep,
  children,
}: {
  label: string;
  replaceName: string;
  savedLine: string;
  unreadableLine: string | null;
  showField: boolean;
  canKeep: boolean;
  replaceRef: RefObject<HTMLButtonElement | null>;
  onReplace: () => void;
  onKeep: () => void;
  children: ReactNode;
}) {
  return (
    <div className="settings-row settings-row-form">
      <span className="settings-label">{label}</span>
      <div className="settings-value">
        {!showField ? (
          <>
            <p className="settings-line">{savedLine}</p>
            <div className="settings-buttons">
              <button
                type="button"
                ref={replaceRef}
                className="btn btn-quiet btn-small"
                aria-label={replaceName}
                onClick={onReplace}
              >
                Replace
              </button>
            </div>
          </>
        ) : (
          <>
            {unreadableLine && <p className="settings-line">{unreadableLine}</p>}
            <div className="settings-form">{children}</div>
            {canKeep && (
              <div className="settings-buttons">
                <button
                  type="button"
                  className="btn btn-quiet btn-small"
                  onClick={onKeep}
                >
                  Keep the saved one
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function sameEmail(a: Email, b: Email): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
