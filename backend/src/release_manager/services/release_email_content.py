"""What the release emails say. No database: the caller gathers the facts.

Most readers have no account and can't open the link, so each email makes sense without it.
"""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date
from enum import StrEnum

from release_manager.services.email_layout import Row, Section, page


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
    # A paused release goes back in progress, not to Ready, when it is marked ready again.
    started: bool = False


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


_STATUSES = {
    ReleaseEmail.CREATED: "Planning",
    ReleaseEmail.READY: "Ready",
    ReleaseEmail.READY_AGAIN: "Ready",
    ReleaseEmail.PLANNING: "Planning",
    ReleaseEmail.CANCELLED: "Cancelled",
}
_NO_DATES = "Don't rely on the earlier dates until you hear it's ready again."
_NO_DESTINATIONS = "No destinations have been added."
_NO_COMPONENTS = "No components have been added."
_NO_REASON = "None given"
_WHY_YOU = (
    "You get this because your address is on the release emails list, or you own this release."
)


def _when(line: DestinationLine) -> str:
    # A plain date: never through a timezone, and no leading zero on the day.
    day = line.planned_on
    return "No date yet" if day is None else f"{day.day} {day:%b %Y}"


def _destination(line: DestinationLine) -> str:
    return f"{line.name} ({line.code}): {_when(line)}"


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
            _Block((_NO_DATES,)),
            _Block((f"Questions? Ask the release owner, {facts.owner}.",)),
        ]
    if kind is ReleaseEmail.CANCELLED:
        return [
            _Block((f"{facts.actor} cancelled release {facts.version}.",)),
            _Block((f"Reason: {facts.reason or _NO_REASON}", owner)),
        ]
    return [
        _Block((f"{subject}.",)),
        _Block((owner,)),
        _list(
            "Destinations",
            [_destination(d) for d in facts.destinations],
            _NO_DESTINATIONS,
        ),
        _list(
            "Components",
            [_component(c) for c in facts.components],
            _NO_COMPONENTS,
        ),
    ]


def _as_text(block: _Block) -> str:
    if block.heading is None:
        return "\n".join(block.lines)
    return "\n".join([block.heading, *(f"- {line}" for line in block.lines)])


def _scope(line: ComponentLine) -> Row:
    if line.only is None:
        return Row(line.name, line.team, "All destinations", quiet=True)
    if not line.only:
        return Row(line.name, line.team, "No destinations", warning=True)
    return Row(line.name, line.team, f"{', '.join(line.only)} only")


def _as_html(kind: ReleaseEmail, facts: ReleaseFacts, subject: str) -> str:
    owner = ("Release owner", facts.owner)
    lead = None
    sections: tuple[Section, ...] = ()
    people: tuple[tuple[str, str], ...]
    if kind is ReleaseEmail.CREATED:
        people = (owner, ("Created by", facts.actor))
    elif kind is ReleaseEmail.PLANNING:
        lead = _NO_DATES
        people = (("Moved by", facts.actor), ("Questions to", f"{facts.owner}, release owner"))
    elif kind is ReleaseEmail.CANCELLED:
        reason = ("Reason", facts.reason or _NO_REASON)
        people = (reason, ("Cancelled by", facts.actor), owner)
    else:
        people = (owner,)
        destinations = tuple(
            Row(d.name, d.code, _when(d), quiet=d.planned_on is None) for d in facts.destinations
        )
        sections = (
            Section("Destinations", destinations, _NO_DESTINATIONS),
            Section("Components", tuple(_scope(c) for c in facts.components), _NO_COMPONENTS),
        )
    resumed = facts.started and kind in (ReleaseEmail.READY, ReleaseEmail.READY_AGAIN)
    return page(
        status="In progress" if resumed else _STATUSES[kind],
        title=subject,
        lead=lead,
        facts=people,
        sections=sections,
        link=facts.link,
        footer=_WHY_YOU,
    )


def build(kind: ReleaseEmail, facts: ReleaseFacts) -> Content:
    subject = _SUBJECTS[kind].format(facts.version)
    blocks = _blocks(kind, facts, subject)
    text = "\n\n".join([*(_as_text(b) for b in blocks), f"Open the release: {facts.link}"]) + "\n"
    return Content(subject=subject, text=text, html=_as_html(kind, facts, subject))
