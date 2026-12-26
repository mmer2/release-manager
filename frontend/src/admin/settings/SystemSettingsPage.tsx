import { useState } from "react";
import { errorMessage } from "../../app/format";
import { AppUrlSection } from "./AppUrlSection";
import { EmailSettingsSection } from "./EmailSettingsSection";
import { GitHubSettingsSection } from "./GitHubSettingsSection";
import { ReleaseEmailsSection } from "./ReleaseEmailsSection";
import { useSystemSettings } from "./api";

export function SystemSettingsPage() {
  const settings = useSystemSettings();
  // One notice line for the page: the latest thing that succeeded.
  const [notice, setNotice] = useState("");

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">System settings</h1>
          <p className="page-lede">How this app is configured.</p>
        </div>
      </div>
      <p role="status" className="notice">
        {notice}
      </p>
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
      {settings.data && (
        <>
          <AppUrlSection settings={settings.data} onNotice={setNotice} />
          <EmailSettingsSection settings={settings.data} onNotice={setNotice} />
          <ReleaseEmailsSection settings={settings.data} onNotice={setNotice} />
          <GitHubSettingsSection github={settings.data.github} onNotice={setNotice} />
        </>
      )}
    </>
  );
}
