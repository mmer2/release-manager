"""What the release emails say. No database: the caller gathers the facts.

Most readers have no account and can't open the link, so each email makes sense without it.
"""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date
from enum import StrEnum
from html import escape

from release_manager.services.email_style import BODY, BUTTON


class ReleaseEmail(StrEnum):
    CREATED = "created"
    READY = "ready"
    READY_AGAIN = "ready_again"
    PLANNING = "planning"
    CANCELLED = "cancelled"


@dataclass(frozen=True)
class DestinationLine:
    name: str
    code: str
    planned_on: date | None


@dataclass(frozen=True)
class ComponentLine:
    name: str
    team: str
    only: tuple[str, ...] | None
    """Codes of the destinations it goes to; None when it goes to all of them."""


@dataclass(frozen=True)
class ReleaseFacts:
    version: str
    owner: str
    actor: str
    link: str
    reason: str | None
    destinations: tuple[DestinationLine, ...]
    components: tuple[ComponentLine, ...]


@dataclass(frozen=True)
class Content:
    subject: str
    text: str
    html: str


@dataclass(frozen=True)
class _Block:
    """Lines of a paragraph or, with a heading, the items of a list."""

    lines: tuple[str, ...]
    heading: str | None = None


_SUBJECTS = {
    ReleaseEmail.CREATED: "Release {} has been created",
    ReleaseEmail.READY: "Release {} is ready",
    ReleaseEmail.READY_AGAIN: "Release {} is ready again",
    ReleaseEmail.PLANNING: "Release {} is back in planning",
    ReleaseEmail.CANCELLED: "Release {} has been cancelled",
}


def _destination(line: DestinationLine) -> str:
    # A plain date: never through a timezone, and no leading zero on the day.
    day = line.planned_on
    when = "No date yet" if day is None else f"{day.day} {day:%b %Y}"
    return f"{line.name} ({line.code}): {when}"


def _component(line: ComponentLine) -> str:
    parts = [line.name]
    if line.team:
        parts.append(line.team)
    if line.only is not None:
        parts.append(f"{', '.join(line.only)} only" if line.only else "no destinations")
    return " · ".join(parts)


def _list(heading: str, items: Sequence[str], when_empty: str) -> _Block:
    return _Block(tuple(items), heading) if items else _Block((when_empty,))


def _blocks(kind: ReleaseEmail, facts: ReleaseFacts, subject: str) -> list[_Block]:
    owner = f"Release owner: {facts.owner}"
    if kind is ReleaseEmail.CREATED:
        return [_Block((f"{subject}.",)), _Block((owner, f"Created by: {facts.actor}"))]
    if kind is ReleaseEmail.PLANNING:
        return [
            _Block((f"{facts.actor} moved release {facts.version} back to planning.",)),
            _Block(("Don't rely on the earlier dates until you hear it's ready again.",)),
            _Block((f"Questions? Ask the release owner, {facts.owner}.",)),
        ]
    if kind is ReleaseEmail.CANCELLED:
        return [
            _Block((f"{facts.actor} cancelled release {facts.version}.",)),
            _Block((f"Reason: {facts.reason or 'None given'}", owner)),
        ]
    return [
        _Block((f"{subject}.",)),
        _Block((owner,)),
        _list(
            "Destinations",
            [_destination(d) for d in facts.destinations],
            "No destinations have been added.",
        ),
        _list(
            "Components",
            [_component(c) for c in facts.components],
            "No components have been added.",
        ),
    ]


def _as_text(block: _Block) -> str:
    if block.heading is None:
        return "\n".join(block.lines)
    return "\n".join([block.heading, *(f"- {line}" for line in block.lines)])


def _as_html(block: _Block) -> str:
    lines = [escape(line) for line in block.lines]
    if block.heading is None:
        return f"<p>{'<br>'.join(lines)}</p>"
    items = "".join(f"<li>{line}</li>" for line in lines)
    return f"<p><strong>{escape(block.heading)}</strong></p><ul>{items}</ul>"


def build(kind: ReleaseEmail, facts: ReleaseFacts) -> Content:
    subject = _SUBJECTS[kind].format(facts.version)
    blocks = _blocks(kind, facts, subject)
    text = "\n\n".join([*(_as_text(b) for b in blocks), f"Open the release: {facts.link}"]) + "\n"
    html = (
        f'<div style="{BODY}">{"".join(_as_html(b) for b in blocks)}'
        f'<p><a href="{escape(facts.link)}" style="{BUTTON}">Open the release</a></p></div>'
    )
    return Content(subject=subject, text=text, html=html)
