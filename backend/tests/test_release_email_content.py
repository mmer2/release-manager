"""What each release email says, word for word."""

from dataclasses import replace
from datetime import date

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


def test_ready_html_lists_dates_and_components() -> None:
    html = build(ReleaseEmail.READY, FACTS).html
    for words in (
        "Europe (EU): 12 Jan 2027",
        "Asia Pacific (APAC): No date yet",
        "Search · Discovery · EU, US only",
    ):
        assert f"<li>{words}</li>" in html
