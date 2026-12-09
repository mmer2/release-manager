import { useState } from "react";
import { ChangePasswordForm } from "./ChangePasswordForm";

const CHANGED = "Password changed. You've been signed out everywhere else.";

/** A signed-in user changing their own password, from the menu under their name. */
export function AccountPasswordPage() {
  const [notice, setNotice] = useState("");
  return (
    <>
      <h1 className="page-title">Change password</h1>
      <p className="page-lede">
        Choosing a new password signs you out on every other device.
      </p>
      {/* Always present, so the live region is registered before the first message. */}
      <p role="status" className="notice">
        {notice}
      </p>
      <div className="panel account-panel">
        <ChangePasswordForm
          // Cleared first, so a second change in a row is announced again.
          onChanged={() => {
            setNotice("");
            queueMicrotask(() => setNotice(CHANGED));
          }}
        />
      </div>
    </>
  );
}
