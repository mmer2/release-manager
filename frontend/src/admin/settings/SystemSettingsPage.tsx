import { errorMessage } from "../../app/format";
import { useSendTestEmail, useSystemSettings, type SystemSettings } from "./api";

const NOT_SET = "Not set";

function SettingsList({ settings }: { settings: SystemSettings }) {
  return (
    <dl className="panel settings-list">
      <div className="settings-row">
        <dt>App URL</dt>
        <dd className={settings.app_url ? undefined : "settings-unset"}>
          {settings.app_url ?? NOT_SET}
        </dd>
      </div>
      <div className="settings-row">
        <dt>Email</dt>
        <dd className={settings.email_configured ? undefined : "settings-unset"}>
          {settings.email_configured
            ? "Set up"
            : "Not set up: emails are written to the app log"}
        </dd>
      </div>
      <div className="settings-row">
        <dt>Sender address</dt>
        <dd className={settings.email_from ? undefined : "settings-unset"}>
          {settings.email_from ?? NOT_SET}
        </dd>
      </div>
    </dl>
  );
}

export function SystemSettingsPage() {
  const settings = useSystemSettings();
  const testEmail = useSendTestEmail();
  const recipient = settings.data?.test_recipient ?? null;
  const noRecipient = settings.data !== undefined && recipient === null;

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">System settings</h1>
          <p className="page-lede">
            How this app is configured. The values come from the server&apos;s
            environment, so they are changed there, not here.
          </p>
        </div>
        {settings.data && (
          <div className="settings-action">
            <button
              type="button"
              className="btn btn-primary"
              disabled={noRecipient}
              aria-describedby={noRecipient ? "test-email-hint" : undefined}
              aria-disabled={testEmail.isPending}
              onClick={() => {
                if (!testEmail.isPending) testEmail.mutate();
              }}
            >
              {testEmail.isPending ? "Sending" : "Send test email"}
            </button>
            {noRecipient && (
              <p id="test-email-hint" className="field-hint">
                Add an email to your account to send a test.
              </p>
            )}
          </div>
        )}
      </div>
      <p role="status" className="notice">
        {testEmail.isSuccess && recipient ? `Test email sent to ${recipient}.` : ""}
      </p>
      {testEmail.isError && (
        <p role="alert" className="form-alert settings-alert">
          {errorMessage(testEmail.error)}
        </p>
      )}
      {settings.isPending && (
        <p className="status-note" role="status">
          Loading
        </p>
      )}
      {settings.isError && (
        <p role="alert" className="form-alert">
          {errorMessage(settings.error)}
        </p>
      )}
      {settings.data && <SettingsList settings={settings.data} />}
    </>
  );
}
