"""The page a release email is laid out on.

Tables and inline styles throughout: Outlook ignores most other layout, and mail clients drop
<style> blocks. No images, which many clients block until asked. Palette from DESIGN.md. Every
value is escaped here.
"""

from dataclasses import dataclass
from html import escape
from typing import Final

_FONT = "font-family: Poppins, 'Segoe UI', Arial, sans-serif;"
_INK = "color: #291e51;"
_MUTED = "color: #4b4173;"
_WARNING = "color: #7a4f00; font-weight: 500;"
_LINE = "1px solid #e2dcd6"
_TABLE = '<table role="presentation" cellpadding="0" cellspacing="0" border="0"'

# The app's Status Pills.
_PILLS: Final = {
    "Planning": f"{_MUTED} background: #ffffff; border: {_LINE};",
    "Ready": f"{_INK} background: #ffffff; border: 1px solid #291e51;",
    "In progress": f"{_INK} background: #ffc300; border: 1px solid #ffc300;",
    "Cancelled": f"{_MUTED} background: #e9e2dd; border: 1px solid #e9e2dd;",
}


@dataclass(frozen=True)
class Row:
    name: str
    detail: str
    value: str
    quiet: bool = False
    warning: bool = False


@dataclass(frozen=True)
class Section:
    heading: str
    rows: tuple[Row, ...]
    when_empty: str


def _lines(value: str) -> str:
    return "<br>".join(escape(line) for line in value.splitlines())


def _fact(label: str, value: str) -> str:
    return (
        f'<tr><td valign="top" style="{_FONT} {_MUTED} padding: 3px 20px 3px 0; font-size: 14px; '
        f'line-height: 22px; white-space: nowrap;">{escape(label)}</td>'
        f'<td valign="top" style="{_FONT} {_INK} padding: 3px 0; font-size: 14px; '
        f'line-height: 22px; font-weight: 600; word-break: break-word;">{_lines(value)}</td></tr>'
    )


def _row(row: Row) -> str:
    cell = f"{_FONT} border-top: {_LINE}; font-size: 15px; line-height: 22px;"
    detail = f'<span style="{_MUTED}"> · {escape(row.detail)}</span>' if row.detail else ""
    tone = _WARNING if row.warning else _MUTED if row.quiet else _INK
    # A list of destinations may need the width; a date reads badly in two halves.
    wrap = "" if "," in row.value else " white-space: nowrap;"
    return (
        f'<tr><td valign="top" style="{cell} {_INK} padding: 11px 0; word-break: break-word;">'
        f'<span style="font-weight: 600;">{escape(row.name)}</span>{detail}</td>'
        f'<td valign="top" align="right" style="{cell} {tone} padding: 11px 0 11px 16px;{wrap}">'
        f"{escape(row.value)}</td></tr>"
    )


def _section(section: Section) -> str:
    if section.rows:
        body = (
            f'{_TABLE} width="100%" style="border-bottom: {_LINE};">'
            f"{''.join(_row(row) for row in section.rows)}</table>"
        )
    else:
        body = (
            f'<p style="{_FONT} {_MUTED} margin: 0; font-size: 15px; line-height: 22px;">'
            f"{escape(section.when_empty)}</p>"
        )
    return (
        f'<tr><td style="padding: 28px 32px 0;"><h2 style="{_FONT} {_INK} margin: 0 0 8px; '
        f'font-size: 16px; line-height: 24px; font-weight: 600;">{escape(section.heading)}</h2>'
        f"{body}</td></tr>"
    )


def page(
    *,
    status: str,
    title: str,
    lead: str | None,
    facts: tuple[tuple[str, str], ...],
    sections: tuple[Section, ...],
    link: str,
    footer: str,
) -> str:
    lead_html = (
        f'<p style="{_FONT} {_INK} margin: 12px 0 0; font-size: 15px; line-height: 23px;">'
        f"{escape(lead)}</p>"
        if lead
        else ""
    )
    return (
        '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width">'
        f"<title>{escape(title)}</title></head>"
        '<body style="margin: 0; background: #f3f1ef;">'
        f'{_TABLE} width="100%" bgcolor="#f3f1ef"><tr>'
        '<td align="center" style="padding: 24px 12px;">'
        f'{_TABLE} width="100%" bgcolor="#ffffff" style="max-width: 600px; text-align: left; '
        f"background: #ffffff; border: {_LINE}; border-radius: 10px; "
        'border-collapse: separate; overflow: hidden;">'
        f'<tr><td bgcolor="#291e51" style="{_FONT} color: #ffffff; padding: 16px 32px; '
        'font-size: 15px; line-height: 22px; font-weight: 600;">Release Manager</td></tr>'
        '<tr><td style="padding: 32px 32px 0;">'
        f'<span style="{_FONT} {_PILLS[status]} display: inline-block; padding: 3px 14px; '
        "border-radius: 999px; font-size: 13px; line-height: 18px; "
        f'font-weight: 500;">{status}</span>'
        f'<h1 style="{_FONT} {_INK} margin: 14px 0 0; font-size: 26px; line-height: 34px; '
        f'font-weight: 600; word-break: break-word;">{escape(title)}</h1>{lead_html}'
        f'{_TABLE} style="margin-top: 16px;">'
        f"{''.join(_fact(label, value) for label, value in facts)}</table></td></tr>"
        f"{''.join(_section(section) for section in sections)}"
        f'<tr><td style="padding: 28px 32px 32px;">{_TABLE}><tr>'
        '<td bgcolor="#8233ff" style="border-radius: 6px;">'
        f'<a href="{escape(link)}" style="{_FONT} color: #ffffff; display: inline-block; '
        "padding: 11px 20px; font-size: 15px; line-height: 20px; font-weight: 600; "
        'text-decoration: none;">Open the release</a></td></tr></table></td></tr></table>'
        f'<p style="{_FONT} {_MUTED} max-width: 600px; margin: 16px 0 0; font-size: 12px; '
        f'line-height: 18px;">{escape(footer)}</p></td></tr></table></body></html>'
    )
