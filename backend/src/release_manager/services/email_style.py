"""Inline styles for emails: mail clients drop <style> blocks. Palette from DESIGN.md."""

from typing import Final

BODY: Final = (
    "font-family: Poppins, Arial, sans-serif; color: #291e51; font-size: 14px; line-height: 1.5;"
)
BUTTON: Final = (
    "display: inline-block; padding: 10px 16px; background: #8233ff; color: #ffffff; "
    "border-radius: 6px; text-decoration: none; font-weight: 500;"
)
QUIET: Final = "color: #4b4173;"
