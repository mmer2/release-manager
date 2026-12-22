import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Field } from "../../app/Field";
import { errorMessage } from "../../app/format";
import { useUpdateAppUrl, type SystemSettings } from "./api";
import { fieldError } from "./fieldError";

const HINT =
  "Links in emails start with this address, like https://releases.example.com.";

export function AppUrlSection({
  settings,
  onNotice,
}: {
  settings: SystemSettings;
  onNotice: (message: string) => void;
}) {
  const headingId = useId();
  const update = useUpdateAppUrl();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const fieldRef = useRef<HTMLInputElement>(null);
  const changeRef = useRef<HTMLButtonElement>(null);
  // Applied after React commits: the control to focus only exists once the change renders.
  const pendingFocus = useRef<"field" | "change" | null>(null);
  useEffect(() => {
    const target = pendingFocus.current;
    pendingFocus.current = null;
    if (target === "field") fieldRef.current?.focus();
    if (target === "change") changeRef.current?.focus();
  });

  const error =
    fieldError(update.error, "app_url") ??
    (update.error ? errorMessage(update.error) : undefined);
  useEffect(() => {
    if (update.error) fieldRef.current?.focus();
  }, [update.error]);

  function open() {
    setValue(settings.app_url ?? "");
    update.reset();
    setEditing(true);
    pendingFocus.current = "field";
  }

  function close() {
    setEditing(false);
    update.reset();
    pendingFocus.current = "change";
  }

  function save(event: FormEvent) {
    event.preventDefault();
    if (update.isPending) return;
    update.mutate(
      { app_url: value, row_version: settings.row_version },
      {
        onSuccess: () => {
          close();
          onNotice("App URL saved.");
        },
      },
    );
  }

  return (
    <section className="settings-section" aria-labelledby={headingId}>
      <h2 id={headingId} className="section-title">
        App URL
      </h2>
      <div className="panel settings-list">
        <div className="settings-row settings-row-form">
          <span className="settings-label">Address</span>
          <div className="settings-value">
            <p
              className={
                settings.app_url ? "settings-line" : "settings-line settings-unset"
              }
            >
              {settings.app_url ?? "Not set. No emails are sent until it is."}
            </p>
            {editing ? (
              <form className="settings-form" onSubmit={save} noValidate>
                <Field
                  ref={fieldRef}
                  label="App URL"
                  type="url"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={500}
                  hint={HINT}
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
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
                  {settings.app_url ? "Change" : "Set address"}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
