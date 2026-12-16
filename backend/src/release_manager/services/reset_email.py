"""The password reset email. The link carries the token in the fragment, which browsers never
send to servers, so it stays out of access logs and Referer headers."""

from html import escape

from release_manager.config import Settings
from release_manager.models.user import User
from release_manager.services.email import EmailMessage

SUBJECT = "Reset your Release Manager password"

# Inline styles only: mail clients drop <style> blocks. Palette from DESIGN.md.
_BODY = (
    "font-family: Poppins, Arial, sans-serif; color: #291e51; font-size: 14px; line-height: 1.5;"
)
_BUTTON = (
    "display: inline-block; padding: 10px 16px; background: #8233ff; color: #ffffff; "
    "border-radius: 6px; text-decoration: none; font-weight: 500;"
)
_QUIET = "color: #4b4173;"


def build(user: User, raw_token: str, settings: Settings) -> EmailMessage:
    if user.email is None:
        raise ValueError("A reset email needs an address.")
    link = f"{settings.link_base}/reset-password#token={raw_token}"
    text = (
        "Someone asked to reset the password for your Release Manager account.\n\n"
        f"Your username is {user.username}.\n\n"
        f"Set a new password: {link}\n"
        "This link works once and expires in 30 minutes.\n\n"
        "If you didn't ask, you can ignore this email; your password hasn't changed.\n"
    )
    html = (
        f'<div style="{_BODY}">'
        "<p>Someone asked to reset the password for your Release Manager account.</p>"
        f"<p>Your username is <strong>{escape(user.username)}</strong>.</p>"
        f'<p><a href="{escape(link)}" style="{_BUTTON}">Set a new password</a></p>'
        f'<p style="{_QUIET}">This link works once and expires in 30 minutes.</p>'
        f'<p style="{_QUIET}">If you didn&#x27;t ask, you can ignore this email; '
        "your password hasn&#x27;t changed.</p>"
        "</div>"
    )
    return EmailMessage(to=user.email, subject=SUBJECT, text=text, html=html)
