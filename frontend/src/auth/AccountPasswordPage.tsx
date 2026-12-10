import { useState } from "react";
import { ChangePasswordForm } from "./ChangePasswordForm";

const CHANGED = "Password changed. You've been signed out everywhere else.";

/** A signed-in user changing their own password, from the menu under their name. */
export function AccountPasswordPage() {
  // Counts successful changes; keying the message on it replaces the node each time, so a
  // second identical notice is still announced.
  const [changes, setChanges] = useState(0);
  return (
    <>
      <h1 className="page-title">Change password</h1>
      <p className="page-lede">
        Choosing a new password signs you out on every other device.
      </p>
      {/* Always present, so the live region is registered before the first message. */}
      <p role="status" className="notice">
        {changes > 0 && <span key={changes}>{CHANGED}</span>}
      </p>
      <div className="panel account-panel">
        <ChangePasswordForm onChanged={() => setChanges((n) => n + 1)} />
      </div>
    </>
  );
}
