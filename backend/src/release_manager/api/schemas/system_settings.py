from pydantic import BaseModel


class SystemSettingsOut(BaseModel):
    """How the app is configured, read-only. The Resend API key is never included."""

    app_url: str | None
    email_configured: bool
    email_from: str | None
    # Where the test email goes: the signed-in Administrator's own address, if they have one.
    test_recipient: str | None
