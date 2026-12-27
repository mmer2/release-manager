"""What each release email says, word for word."""

from dataclasses import replace
from datetime import date
from html.parser import HTMLParser

import pytest

from release_manager.services.release_email_content import (
    ComponentLine,
    DestinationLine,
    ReleaseEmail,
    ReleaseFacts,
    build,
)

LINK = "https://releases.example.com/releases/2931"
FACTS = ReleaseFacts(
    version="2931",
    owner="Sam Okafor",
    actor="Pat Lee",
    link=LINK,
    reason=None,
    destinations=(
        DestinationLine("Europe", "EU", date(2027, 1, 12)),
        DestinationLine("Asia Pacific", "APAC", None),
    ),
    components=(
        ComponentLine("Checkout", "", None),
        ComponentLine("Search", "Discovery", ("EU", "US")),
    ),
)
READY_BODY = f"""Release owner: Sam Okafor

Destinations
- Europe (EU): 12 Jan 2027
- Asia Pacific (APAC): No date yet

Components
- Checkout
- Search · Discovery · EU, US only

Open the release: {LINK}
"""


def test_created_email() -> None:
    content = build(ReleaseEmail.CREATED, FACTS)
    assert content.subject == "Release 2931 has been created"
    assert content.text == (
        "Release 2931 has been created.\n\n"
        "Release owner: Sam Okafor\n"
        "Created by: Pat Lee\n\n"
        f"Open the release: {LINK}\n"
    )


def test_ready_email() -> None:
    content = build(ReleaseEmail.READY, FACTS)
    assert content.subject == "Release 2931 is ready"
    assert content.text == "Release 2931 is ready.\n\n" + READY_BODY


def test_ready_again_email() -> None:
    content = build(ReleaseEmail.READY_AGAIN, FACTS)
    assert content.subject == "Release 2931 is ready again"
    assert content.text == "Release 2931 is ready again.\n\n" + READY_BODY


def test_ready_email_with_nothing_added() -> None:
    content = build(ReleaseEmail.READY, replace(FACTS, destinations=(), components=()))
    assert content.text == (
        "Release 2931 is ready.\n\n"
        "Release owner: Sam Okafor\n\n"
        "No destinations have been added.\n\n"
        "No components have been added.\n\n"
        f"Open the release: {LINK}\n"
    )


def test_planning_email() -> None:
    content = build(ReleaseEmail.PLANNING, FACTS)
    assert content.subject == "Release 2931 is back in planning"
    assert content.text == (
        "Pat Lee moved release 2931 back to planning.\n\n"
        "Don't rely on the earlier dates until you hear it's ready again.\n\n"
        "Questions? Ask the release owner, Sam Okafor.\n\n"
        f"Open the release: {LINK}\n"
    )


def test_cancelled_email() -> None:
    content = build(ReleaseEmail.CANCELLED, replace(FACTS, reason="No longer needed"))
    assert content.subject == "Release 2931 has been cancelled"
    assert content.text == (
        "Pat Lee cancelled release 2931.\n\n"
        "Reason: No longer needed\n"
        "Release owner: Sam Okafor\n\n"
        f"Open the release: {LINK}\n"
    )


def test_component_without_team_but_limited() -> None:
    facts = replace(FACTS, components=(ComponentLine("Search", "", ("EU",)),))
    assert "- Search · EU only\n" in build(ReleaseEmail.READY, facts).text


def test_component_going_nowhere_says_so() -> None:
    """Listed bare, it would read as going to every destination."""
    facts = replace(FACTS, components=(ComponentLine("Search", "Discovery", ()),))
    assert "- Search · Discovery · no destinations\n" in build(ReleaseEmail.READY, facts).text


@pytest.mark.parametrize("kind", list(ReleaseEmail))
def test_html_escapes_names_and_reason(kind: ReleaseEmail) -> None:
    raw = "<b>x</b> & co"
    facts = replace(
        FACTS,
        owner=raw,
        actor=raw,
        reason=raw,
        destinations=(DestinationLine(raw, raw, None),),
        components=(ComponentLine(raw, raw, (raw,)),),
    )
    content = build(kind, facts)
    assert "<b>" not in content.html
    assert "&lt;b&gt;x&lt;/b&gt; &amp; co" in content.html
    assert raw in content.text


@pytest.mark.parametrize("kind", list(ReleaseEmail))
def test_html_links_to_the_release_and_names_the_owner(kind: ReleaseEmail) -> None:
    html = build(kind, FACTS).html
    assert f'href="{LINK}"' in html
    assert "Sam Okafor" in html


class _Page(HTMLParser):
    """The words in each table cell, heading, paragraph and pill, in reading order."""

    def __init__(self, html: str) -> None:
        super().__init__()
        self.words: list[str] = []
        self.open: list[str] = []
        self.feed(html)
        self.close()

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag not in ("meta", "br"):
            self.open.append(tag)

    def handle_endtag(self, tag: str) -> None:
        assert self.open.pop() == tag  # mail clients don't repair a broken table

    def handle_data(self, data: str) -> None:
        if data.strip() and "head" not in self.open:
            self.words.append(data.strip())


FOOTER = "You get this because your address is on the release emails list, or you own this release."


@pytest.mark.parametrize("kind", [ReleaseEmail.READY, ReleaseEmail.READY_AGAIN])
def test_resumed_release_email_says_in_progress(kind: ReleaseEmail) -> None:
    """Marking a paused release ready puts it straight back in progress."""
    assert _Page(build(kind, replace(FACTS, started=True)).html).words[1] == "In progress"
    assert _Page(build(kind, FACTS).html).words[1] == "Ready"


def test_ready_html_reads_in_order() -> None:
    facts = replace(FACTS, components=(*FACTS.components, ComponentLine("Reports", "Insights", ())))
    page = _Page(build(ReleaseEmail.READY, facts).html)
    assert page.open == []
    assert page.words == [
        *("Release Manager", "Ready", "Release 2931 is ready"),
        *("Release owner", "Sam Okafor"),
        "Destinations",
        *("Europe", "· EU", "12 Jan 2027"),
        *("Asia Pacific", "· APAC", "No date yet"),
        "Components",
        *("Checkout", "All destinations"),
        *("Search", "· Discovery", "EU, US only"),
        *("Reports", "· Insights", "No destinations"),
        *("Open the release", FOOTER),
    ]


def test_ready_html_with_nothing_added() -> None:
    html = build(ReleaseEmail.READY, replace(FACTS, destinations=(), components=())).html
    words = _Page(html).words
    assert "No destinations have been added." in words
    assert "No components have been added." in words


@pytest.mark.parametrize(
    ("kind", "expected"),
    [
        (
            ReleaseEmail.CREATED,
            [
                *("Planning", "Release 2931 has been created"),
                *("Release owner", "Sam Okafor", "Created by", "Pat Lee"),
            ],
        ),
        (
            ReleaseEmail.PLANNING,
            [
                *("Planning", "Release 2931 is back in planning"),
                "Don't rely on the earlier dates until you hear it's ready again.",
                *("Moved by", "Pat Lee", "Questions to", "Sam Okafor, release owner"),
            ],
        ),
        (
            ReleaseEmail.CANCELLED,
            [
                *("Cancelled", "Release 2931 has been cancelled"),
                *("Reason", "None given"),
                *("Cancelled by", "Pat Lee", "Release owner", "Sam Okafor"),
            ],
        ),
    ],
)
def test_short_html_reads_in_order(kind: ReleaseEmail, expected: list[str]) -> None:
    page = _Page(build(kind, FACTS).html)
    assert page.open == []
    assert page.words == ["Release Manager", *expected, "Open the release", FOOTER]


def test_html_keeps_the_line_breaks_in_a_reason() -> None:
    html = build(ReleaseEmail.CANCELLED, replace(FACTS, reason="Too risky.\nTry <May>.")).html
    assert "Too risky.<br>Try &lt;May&gt;." in html


def test_html_never_splits_a_date_but_lets_a_long_scope_wrap() -> None:
    html = build(ReleaseEmail.READY, FACTS).html

    def cell(words: str) -> str:
        return html[: html.index(words)].rpartition("<td")[2]

    assert "white-space: nowrap;" in cell("12 Jan 2027")
    assert "white-space: nowrap;" not in cell("EU, US only")
