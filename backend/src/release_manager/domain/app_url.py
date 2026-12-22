"""The app's public address: the base of every link in an email. Never taken from a request."""

from urllib.parse import urlsplit


def normalise_app_url(value: str, *, require_https: bool) -> str:
    """The address without a trailing slash, or ValueError with the words to show.

    Reset links carry a secret, so behind HTTPS (SECURE_COOKIES) they must use https.
    """
    scheme_message = (
        "Enter an address starting with https://."
        if require_https
        else "Enter an address starting with http:// or https://."
    )
    text = value.strip()
    parts = urlsplit(text)
    allowed = ("https",) if require_https else ("http", "https")
    if parts.scheme not in allowed or not parts.hostname or "@" in parts.netloc:
        raise ValueError(scheme_message)
    if parts.query or parts.fragment or "?" in text or "#" in text:
        raise ValueError("Leave out the ? and # parts.")
    return text.rstrip("/")
