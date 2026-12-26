"""The password reset email. The link carries the token in the fragment, which browsers never
send to servers, so it stays out of access logs and Referer headers."""

from html import escape

from release_manager.models.user import User
from release_manager.services.email import EmailMessage
from release_manager.services.email_style import BODY, BUTTON, QUIET

SUBJECT = "Reset your Release Manager password"


def build(user: User, raw_token: str, link_base: str) -> EmailMessage:
    if user.email is None:
        raise ValueError("A reset email needs an address.")
    link = f"{link_base}/reset-password#token={raw_token}"
    text = (
        "Someone asked to reset the password for your Release Manager account.\n\n"
        f"Your username is {user.username}.\n\n"
        f"Set a new password: {link}\n"
        "This link works once and expires in 30 minutes.\n\n"
        "If you didn't ask, you can ignore this email; your password hasn't changed.\n"
    )
    html = (
        f'<div style="{BODY}">'
        "<p>Someone asked to reset the password for your Release Manager account.</p>"
        f"<p>Your username is <strong>{escape(user.username)}</strong>.</p>"
        f'<p><a href="{escape(link)}" style="{BUTTON}">Set a new password</a></p>'
        f'<p style="{QUIET}">This link works once and expires in 30 minutes.</p>'
        f'<p style="{QUIET}">If you didn&#x27;t ask, you can ignore this email; '
        "your password hasn&#x27;t changed.</p>"
        "</div>"
    )
    return EmailMessage(to=user.email, subject=SUBJECT, text=text, html=html)
