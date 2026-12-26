import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { TextAreaField } from "../../app/Field";
import { errorMessage } from "../../app/format";
import { useUpdateReleaseEmails, type SystemSettings } from "./api";
import { fieldError } from "./fieldError";

const HINT =
  "One address per line. Everyone here is emailed when a release is created, ready, back in planning or cancelled. Leave it empty to send none.";

/** Lists pasted from a mail client or a worksheet come with commas, semicolons or tabs. */
function addressesIn(text: string): string[] {
  return text
    .split(/[\n\t,;]/)
    .map((address) => address.trim())
    .filter(Boolean);
}

export function ReleaseEmailsSection({
  settings,
  onNotice,
}: {
  settings: SystemSettings;
  onNotice: (message: string) => void;
}) {
  const headingId = useId();
  const update = useUpdateReleaseEmails();
  const saved = settings.release_emails;
  // The box remembers the list and version it was opened on. The page re-reads the settings
  // after a refusal, and saving on the newer version would overwrite someone else's list.
  const [draft, setDraft] = useState<{
    text: string;
    list: string;
    rowVersion: number;
  } | null>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const changeRef = useRef<HTMLButtonElement>(null);
  // Applied after React commits: the control to focus only exists once the change renders.
  const pendingFocus = useRef<"box" | "change" | null>(null);
  useEffect(() => {
    const target = pendingFocus.current;
    pendingFocus.current = null;
    if (target === "box") boxRef.current?.focus();
    if (target === "change") changeRef.current?.focus();
  });

  const error =
    fieldError(update.error, "emails") ??
    (update.error ? errorMessage(update.error) : undefined);
  useEffect(() => {
    if (update.error) boxRef.current?.focus();
  }, [update.error]);

  function open() {
    update.reset();
    const list = saved.join("\n");
    setDraft({ text: list, list, rowVersion: settings.row_version });
    pendingFocus.current = "box";
  }

  function close() {
    update.reset();
    setDraft(null);
    pendingFocus.current = "change";
  }

  function save(event: FormEvent) {
    event.preventDefault();
    if (!draft || update.isPending) return;
    // The app URL and email share the version. Saving those leaves this list as it was, so it
    // mustn't make the box stale.
    const untouched = saved.join("\n") === draft.list;
    update.mutate(
      {
        emails: addressesIn(draft.text),
        row_version: untouched ? settings.row_version : draft.rowVersion,
      },
      {
        onSuccess: (next) => {
          close();
          onNotice(
            next.release_emails.length
              ? "Release emails saved."
              : "Release emails turned off.",
          );
        },
      },
    );
  }

  return (
    <section className="settings-section" aria-labelledby={headingId}>
      <h2 id={headingId} className="section-title">
        Release emails
      </h2>
      <div className="panel settings-list">
        <div className="settings-row settings-row-form">
          <span className="settings-label">Send to</span>
          <div className="settings-value">
            {saved.length ? (
              <ul className="settings-line settings-addresses">
                {saved.map((address) => (
                  <li key={address}>{address}</li>
                ))}
              </ul>
            ) : (
              <p className="settings-line settings-unset">
                None. No release emails are sent.
              </p>
            )}
            {!settings.email.configured && (
              <p className="settings-line settings-unset">
                Nothing is sent until email is set up.
              </p>
            )}
            {draft ? (
              <form className="settings-form" onSubmit={save} noValidate>
                <TextAreaField
                  ref={boxRef}
                  label="Addresses"
                  rows={6}
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  hint={HINT}
                  value={draft.text}
                  onChange={(e) => setDraft({ ...draft, text: e.target.value })}
                  error={error}
                />
                <div className="settings-buttons">
                  <button
                    type="submit"
                    className="btn btn-primary btn-small"
                    aria-disabled={update.isPending}
                  >
                    {update.isPending ? "Saving" : "Save"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-quiet btn-small"
                    onClick={close}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            ) : (
              <div className="settings-buttons">
                <button
                  type="button"
                  ref={changeRef}
                  className="btn btn-quiet btn-small"
                  onClick={open}
                >
                  {saved.length ? "Change" : "Add addresses"}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
