"""Who a release email goes to, what is prepared, and what sending records."""

import logging
import threading
from collections.abc import Iterator
from contextlib import contextmanager, nullcontext
from datetime import date

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from catalogue_helpers import make_component, make_destination
from factories import make_user
from release_manager.config import Settings
from release_manager.domain import audit_actions
from release_manager.models.audit import AuditEvent
from release_manager.models.release import Release, ReleaseComponent
from release_manager.models.runbook import ReleaseComponentDestination, ReleaseDestination
from release_manager.models.user import User
from release_manager.services import audit, release_email_content, release_emails, system_settings
from release_manager.services import email as email_service
from release_manager.services.email import EmailMessage, EmailSendError
from release_manager.services.release_email_content import ReleaseEmail
from release_manager.services.release_emails import Outgoing
from release_manager.services.secret_box import seal

FIVE = tuple(f"{name}@example.com" for name in ("ann", "bea", "cat", "dan", "eve"))


class FakeSender:
    """Raises each address's errors in turn, then accepts it."""

    def __init__(self) -> None:
        self.attempts: list[str] = []
        self.sent: list[EmailMessage] = []
        self.errors: dict[str, list[Exception]] = {}

    def send(self, message: EmailMessage) -> None:
        self.attempts.append(message.to)
        if self.errors.get(message.to):
            raise self.errors[message.to].pop(0)
        self.sent.append(message)


@pytest.fixture
def outbox(monkeypatch: pytest.MonkeyPatch) -> FakeSender:
    fake = FakeSender()
    monkeypatch.setattr(email_service, "sender_for", lambda eff, **_: fake)
    return fake


@pytest.fixture(autouse=True)
def pauses(monkeypatch: pytest.MonkeyPatch) -> list[float]:
    slept: list[float] = []
    monkeypatch.setattr(release_emails.time, "sleep", slept.append)
    return slept


def _configure(db: Session, settings: Settings, *emails: str) -> None:
    row = system_settings.load(db)
    row.app_url = "https://releases.example.com"
    row.email_provider = "resend"
    row.email_from = "Releases <releases@example.com>"
    row.resend_api_key_ciphertext = seal(
        "re_example", settings.secret_key.get_secret_value(), purpose="resend-api-key"
    )
    row.release_emails = list(emails)
    db.flush()


@pytest.fixture
def owner(db_session: Session) -> User:
    user = make_user(db_session, username="sam.okafor", display_name="Sam Okafor")
    user.email = "sam@example.com"
    db_session.flush()
    return user


@pytest.fixture
def release(db_session: Session, owner: User) -> Release:
    row = Release(
        version="2931", branch="2931", status="ready", created_by=owner.id, owner_id=owner.id
    )
    db_session.add(row)
    db_session.flush()
    return row


def _outgoing(release: Release, recipients: tuple[str, ...]) -> Outgoing:
    content = release_email_content.Content("Release 2931 is ready", "text", "<p>html</p>")
    return Outgoing(release.id, ReleaseEmail.READY, content, recipients)


def _deliver(db: Session, settings: Settings, outgoing: Outgoing) -> None:
    release_emails.deliver(lambda: nullcontext(db), settings, outgoing)


def _event(db: Session) -> AuditEvent:
    action = audit_actions.RELEASE_EMAIL_SENT
    return db.scalars(select(AuditEvent).where(AuditEvent.action == action)).one()


# --- Preparing ---


def _prepare(
    db: Session, settings: Settings, release: Release, owner: User, kind: ReleaseEmail
) -> Outgoing | None:
    return release_emails.prepare(db, settings, release, owner, kind)


def test_empty_list_prepares_nothing(
    db_session: Session, settings: Settings, release: Release, owner: User
) -> None:
    _configure(db_session, settings)
    assert _prepare(db_session, settings, release, owner, ReleaseEmail.READY) is None


def test_list_and_owner_each_once(
    db_session: Session, settings: Settings, release: Release, owner: User
) -> None:
    _configure(db_session, settings, "sam@example.com", "support@example.com")
    both = _prepare(db_session, settings, release, owner, ReleaseEmail.READY)
    assert both is not None
    assert both.recipients == ("sam@example.com", "support@example.com")

    _configure(db_session, settings, "support@example.com")
    added = _prepare(db_session, settings, release, owner, ReleaseEmail.READY)
    assert added is not None
    assert sorted(added.recipients) == ["sam@example.com", "support@example.com"]


@pytest.mark.parametrize(("active", "email"), [(False, "sam@example.com"), (True, None)])
def test_inactive_owner_or_one_without_email_is_left_out(
    db_session: Session,
    settings: Settings,
    release: Release,
    owner: User,
    active: bool,
    email: str | None,
) -> None:
    owner.is_active, owner.email = active, email
    _configure(db_session, settings, "support@example.com")
    outgoing = _prepare(db_session, settings, release, owner, ReleaseEmail.READY)
    assert outgoing is not None
    assert outgoing.recipients == ("support@example.com",)


@pytest.mark.parametrize(
    ("times", "kind"), [(1, ReleaseEmail.READY), (2, ReleaseEmail.READY_AGAIN)]
)
def test_ready_a_second_time_is_ready_again(
    db_session: Session,
    settings: Settings,
    release: Release,
    owner: User,
    times: int,
    kind: ReleaseEmail,
) -> None:
    _configure(db_session, settings, "support@example.com")
    for _ in range(times):
        audit.record(
            db_session,
            actor_id=owner.id,
            action=audit_actions.RELEASE_MARKED_READY,
            entity_type="release",
            release_id=release.id,
        )
    outgoing = _prepare(db_session, settings, release, owner, ReleaseEmail.READY)
    assert outgoing is not None
    assert outgoing.kind is kind


def test_facts_come_from_the_release(
    db_session: Session, settings: Settings, release: Release, owner: User
) -> None:
    _configure(db_session, settings, "support@example.com")
    planned = {"EU": date(2027, 1, 12), "APAC": None}
    rows = {}
    for name, code in (("Europe", "EU"), ("Asia Pacific", "APAC")):
        rows[code] = ReleaseDestination(
            release_id=release.id,
            destination_id=make_destination(db_session, name, code).id,
            planned_on=planned[code],
            added_by=owner.id,
        )
        db_session.add(rows[code])
    entries = [
        ReleaseComponent(
            release_id=release.id,
            component_id=make_component(db_session, name, team=team).id,
            added_by=owner.id,
            all_destinations=everywhere,
        )
        for name, team, everywhere in (
            ("Search", "Discovery", False),
            ("Checkout", "", True),
            ("Reports", "", False),
        )
    ]
    db_session.add_all(entries)
    db_session.flush()
    db_session.add(
        ReleaseComponentDestination(
            release_component_id=entries[0].id, release_destination_id=rows["EU"].id
        )
    )
    db_session.flush()

    outgoing = _prepare(db_session, settings, release, owner, ReleaseEmail.READY)

    assert outgoing is not None
    assert outgoing.content.text == (
        "Release 2931 is ready.\n\nRelease owner: Sam Okafor\n\n"
        "Destinations\n- Asia Pacific (APAC): No date yet\n- Europe (EU): 12 Jan 2027\n\n"
        "Components\n- Checkout\n- Reports · no destinations\n- Search · Discovery · EU only\n\n"
        "Open the release: https://releases.example.com/releases/2931\n"
    )


def test_a_failure_to_prepare_is_logged_and_none(
    db_session: Session,
    settings: Settings,
    release: Release,
    owner: User,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    _configure(db_session, settings, "support@example.com")

    def broken(*_: object) -> None:
        raise RuntimeError("broken")

    monkeypatch.setattr(release_email_content, "build", broken)

    assert _prepare(db_session, settings, release, owner, ReleaseEmail.READY) is None
    assert "release email not prepared" in caplog.text
    # The caller's transaction still works, so the change to the release goes ahead.
    assert db_session.get(Release, release.id) is not None


# --- Sending ---


def test_one_message_per_address_and_one_event(
    db_session: Session, settings: Settings, release: Release, outbox: FakeSender
) -> None:
    _configure(db_session, settings)
    _deliver(db_session, settings, _outgoing(release, FIVE[:2]))

    assert outbox.sent == [
        EmailMessage(to, "Release 2931 is ready", "text", "<p>html</p>") for to in FIVE[:2]
    ]
    event = _event(db_session)
    assert event.actor_user_id is None
    assert event.release_id == release.id
    assert event.changes == {
        "email": "ready",
        "sent": 2,
        "total": 2,
        "failed": [],
        "configured": True,
    }


def test_refused_address_is_masked_and_the_rest_go(
    db_session: Session,
    settings: Settings,
    release: Release,
    outbox: FakeSender,
    caplog: pytest.LogCaptureFixture,
) -> None:
    _configure(db_session, settings)
    outbox.errors[FIVE[0]] = [EmailSendError("Resend 422: Invalid to")]
    caplog.set_level(logging.INFO)

    _deliver(db_session, settings, _outgoing(release, FIVE[:3]))

    changes = _event(db_session).changes
    assert changes is not None
    assert (changes["sent"], changes["total"]) == (2, 3)
    assert changes["failed"] == ["a***@example.com"]
    assert FIVE[0] not in caplog.text


def test_three_refusals_then_good_addresses_still_go(
    db_session: Session, settings: Settings, release: Release, outbox: FakeSender
) -> None:
    _configure(db_session, settings)
    for address in FIVE[:3]:
        outbox.errors[address] = [EmailSendError("Resend 422: Invalid to")]

    _deliver(db_session, settings, _outgoing(release, FIVE))

    assert [m.to for m in outbox.sent] == list(FIVE[3:])


def _unanswered() -> EmailSendError:
    return EmailSendError("Resend unreachable: TimeoutError", unanswered=True)


def test_three_unanswered_in_a_row_gives_up(
    db_session: Session, settings: Settings, release: Release, outbox: FakeSender
) -> None:
    _configure(db_session, settings)
    outbox.errors = {address: [_unanswered()] for address in FIVE}

    _deliver(db_session, settings, _outgoing(release, FIVE))

    assert outbox.attempts == list(FIVE[:3])
    changes = _event(db_session).changes
    assert changes is not None
    assert changes["sent"] == 0
    assert len(changes["failed"]) == 5


def test_an_answer_resets_the_unanswered_count(
    db_session: Session, settings: Settings, release: Release, outbox: FakeSender
) -> None:
    _configure(db_session, settings)
    outbox.errors = {FIVE[i]: [_unanswered()] for i in (0, 1, 3, 4)}

    _deliver(db_session, settings, _outgoing(release, FIVE))

    assert outbox.attempts == list(FIVE)


@pytest.mark.parametrize(("refusals", "sent"), [(1, 1), (2, 0)])
def test_rate_limited_is_retried_once(
    db_session: Session,
    settings: Settings,
    release: Release,
    outbox: FakeSender,
    pauses: list[float],
    refusals: int,
    sent: int,
) -> None:
    _configure(db_session, settings)
    outbox.errors[FIVE[0]] = [
        EmailSendError("Resend 429: Too many requests", rate_limited=True) for _ in range(refusals)
    ]

    _deliver(db_session, settings, _outgoing(release, FIVE[:1]))

    assert outbox.attempts == [FIVE[0]] * 2
    assert pauses == [2.0]
    changes = _event(db_session).changes
    assert changes is not None
    assert changes["sent"] == sent


def test_pauses_between_messages(
    db_session: Session,
    settings: Settings,
    release: Release,
    outbox: FakeSender,
    pauses: list[float],
) -> None:
    _configure(db_session, settings)
    _deliver(db_session, settings, _outgoing(release, FIVE[:3]))
    assert pauses == [0.6, 0.6]


def test_not_configured_is_recorded(
    db_session: Session, settings: Settings, release: Release, outbox: FakeSender
) -> None:
    _deliver(db_session, settings, _outgoing(release, FIVE))

    assert len(outbox.sent) == 1  # to the log sender, so a developer can read it
    assert _event(db_session).changes == {
        "email": "ready",
        "sent": 0,
        "total": 5,
        "failed": [],
        "configured": False,
    }


def test_no_session_is_open_while_sending(
    db_session: Session,
    settings: Settings,
    release: Release,
    outbox: FakeSender,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _configure(db_session, settings)
    open_now: list[int] = []
    seen: list[int] = []

    @contextmanager
    def session() -> Iterator[Session]:
        open_now.append(1)
        yield db_session
        open_now.pop()

    accept = outbox.send

    def send(message: EmailMessage) -> None:
        seen.append(len(open_now))
        accept(message)

    monkeypatch.setattr(outbox, "send", send)
    release_emails.deliver(session, settings, _outgoing(release, FIVE[:2]))
    assert seen == [0, 0]


def test_overlapping_emails_go_out_one_at_a_time_in_order(
    db_session: Session,
    settings: Settings,
    release: Release,
    outbox: FakeSender,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Ready, then straight back to planning: nobody may hear "ready" last."""
    _configure(db_session, settings)
    sending, carry_on = threading.Event(), threading.Event()
    accept = outbox.send

    def slow_first(message: EmailMessage) -> None:
        if not sending.is_set():
            sending.set()
            assert carry_on.wait(5)
        accept(message)

    monkeypatch.setattr(outbox, "send", slow_first)
    subjects = ["first", "second", "third"]
    threads = []
    for subject in subjects:
        content = release_email_content.Content(subject, "text", "<p>html</p>")
        outgoing = Outgoing(release.id, ReleaseEmail.READY, content, FIVE[:2])
        thread = threading.Thread(target=_deliver, args=(db_session, settings, outgoing))
        thread.start()
        threads.append(thread)
        assert sending.wait(5)
        thread.join(0.1)  # long enough to join the queue, or to overtake if there is none

    assert outbox.sent == []
    carry_on.set()
    for thread in threads:
        thread.join(5)

    assert [m.subject for m in outbox.sent] == [s for s in subjects for _ in range(2)]


def test_unexpected_error_is_logged_not_raised(
    db_session: Session,
    settings: Settings,
    release: Release,
    outbox: FakeSender,
    caplog: pytest.LogCaptureFixture,
) -> None:
    _configure(db_session, settings)
    outbox.errors[FIVE[0]] = [RuntimeError("broken")]

    _deliver(db_session, settings, _outgoing(release, FIVE[:2]))

    changes = _event(db_session).changes
    assert changes is not None
    assert (changes["sent"], changes["failed"]) == (1, ["a***@example.com"])
    assert "RuntimeError" in caplog.text


def test_a_failure_to_record_is_logged_not_raised(
    settings: Settings, release: Release, caplog: pytest.LogCaptureFixture
) -> None:
    def no_database() -> nullcontext[Session]:
        raise RuntimeError("no database")

    release_emails.deliver(no_database, settings, _outgoing(release, FIVE[:1]))
    assert "release email failed" in caplog.text
