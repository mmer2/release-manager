"""Telling people where a release stands: who is emailed, sending, and recording the outcome.

A release route calls prepare() inside its transaction, so the email says what was true at that
moment, and hands the result to deliver() once the change is committed. Neither ever raises: an
email problem must not stop or undo a change to a release.
"""

import logging
import threading
import time
import uuid
from collections import deque
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from urllib.parse import quote

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from release_manager.config import Settings
from release_manager.db import SessionFactory
from release_manager.domain import audit_actions
from release_manager.domain.releases import ReleaseStatus
from release_manager.models.audit import AuditEvent
from release_manager.models.release import Release
from release_manager.models.user import User
from release_manager.services import audit, release_email_content, releases, runbooks
from release_manager.services import email as email_service
from release_manager.services import system_settings as settings_service
from release_manager.services.email import EmailMessage, EmailSender, EmailSendError
from release_manager.services.release_email_content import (
    ComponentLine,
    Content,
    DestinationLine,
    ReleaseEmail,
    ReleaseFacts,
)

logger = logging.getLogger(__name__)

# Keeps under two requests a second, a limit Resend has applied by default.
PAUSE_SECONDS = 0.6
RETRY_SECONDS = 2.0
# Each unanswered request can take the sender's whole timeout, so a provider that is down is
# given up on. Refused addresses answer at once and don't count.
GIVE_UP_AFTER = 3


@dataclass(frozen=True)
class Outgoing:
    release_id: uuid.UUID
    kind: ReleaseEmail
    content: Content
    recipients: tuple[str, ...]


_queue: deque[object] = deque()
_queue_moved = threading.Condition()


@contextmanager
def _turn() -> Iterator[None]:
    """Waits for the emails that came before. One at a time, first come first served.

    Otherwise a release marked ready and moved straight back could tell some people "ready" last,
    and two emails at once would go out at twice the pace. The app runs as one process.
    """
    ticket = object()
    with _queue_moved:
        _queue.append(ticket)
        _queue_moved.wait_for(lambda: _queue[0] is ticket)
    try:
        yield
    finally:
        with _queue_moved:
            _queue.popleft()
            _queue_moved.notify_all()


def _marked_ready_before(db: Session, release: Release) -> bool:
    """Whether an earlier Mark ready is in the history, besides the one just recorded."""
    times = db.scalar(
        select(func.count(AuditEvent.id)).where(
            AuditEvent.release_id == release.id,
            AuditEvent.action == audit_actions.RELEASE_MARKED_READY,
        )
    )
    return (times or 0) > 1


def _facts(db: Session, release: Release, owner: User, actor: User, link: str) -> ReleaseFacts:
    entries = releases.detail(db, release).entries
    scopes = runbooks.entry_destinations(db, [entry.id for entry, _, _ in entries])
    return ReleaseFacts(
        version=release.version,
        owner=owner.display_name,
        actor=actor.display_name,
        link=link,
        reason=release.status_reason,
        started=release.status == ReleaseStatus.IN_PROGRESS.value,
        destinations=tuple(
            DestinationLine(destination.name, destination.code, rd.planned_on)
            for rd, destination in runbooks.release_destinations(db, release.id)
        ),
        components=tuple(
            ComponentLine(
                component.name,
                component.team,
                None if entry.all_destinations else tuple(d.code for _, d in scopes[entry.id]),
            )
            for entry, component, _ in entries
        ),
    )


def prepare(
    db: Session, settings: Settings, release: Release, actor: User, kind: ReleaseEmail
) -> Outgoing | None:
    """The email to send once the caller commits; None when the list is empty."""
    try:
        # A savepoint, so a failed read here can't poison the caller's transaction.
        with db.begin_nested():
            listed = settings_service.load(db).release_emails
            if not listed:
                return None
            if kind is ReleaseEmail.READY and _marked_ready_before(db, release):
                kind = ReleaseEmail.READY_AGAIN
            owner = db.get_one(User, release.owner_id)
            owner_email = [owner.email] if owner.is_active and owner.email else []
            base = settings_service.effective(db, settings).link_base
            link = f"{base}/releases/{quote(release.version, safe='')}"
            return Outgoing(
                release_id=release.id,
                kind=kind,
                content=release_email_content.build(kind, _facts(db, release, owner, actor, link)),
                # A dict keeps the order and drops an owner who is also on the list.
                recipients=tuple(dict.fromkeys([*listed, *owner_email])),
            )
    except Exception:
        logger.exception("release email not prepared kind=%s", kind)
        return None


def _send(sender: EmailSender, message: EmailMessage) -> EmailSendError | None:
    """Sends one message, trying once more when the provider says to slow down."""
    try:
        try:
            sender.send(message)
        except EmailSendError as exc:
            if not exc.rate_limited:
                raise
            time.sleep(RETRY_SECONDS)
            sender.send(message)
    except EmailSendError as exc:
        return exc
    except Exception as exc:
        # Only the type: an unexpected error's text could quote the address or the key.
        return EmailSendError(f"unexpected {type(exc).__name__}")
    return None


def _send_all(sender: EmailSender, outgoing: Outgoing) -> list[str]:
    """Sends one message to each address; returns those not sent, masked."""
    failed: list[str] = []
    unanswered = 0
    for index, address in enumerate(outgoing.recipients):
        if unanswered == GIVE_UP_AFTER:
            rest = outgoing.recipients[index:]
            logger.error("release email given up not_tried=%s", len(rest))
            return failed + [email_service.mask_email(a) for a in rest]
        if index:
            time.sleep(PAUSE_SECONDS)
        error = _send(sender, _message(outgoing, address))
        unanswered = unanswered + 1 if error is not None and error.unanswered else 0
        if error is not None:
            masked = email_service.mask_email(address)
            failed.append(masked)
            logger.error("release email failed kind=%s to=%s: %s", outgoing.kind, masked, error)
    return failed


def _message(outgoing: Outgoing, address: str) -> EmailMessage:
    content = outgoing.content
    return EmailMessage(address, content.subject, content.text, content.html)


def deliver(sessions_for: SessionFactory, settings: Settings, outgoing: Outgoing) -> None:
    """Sends the email and writes one history event. Runs after the response has gone.

    Sending can take a while, so no database session is held open during it, or while waiting for
    an earlier email to finish.
    """
    with _turn():
        _deliver(sessions_for, settings, outgoing)


def _deliver(sessions_for: SessionFactory, settings: Settings, outgoing: Outgoing) -> None:
    try:
        with sessions_for() as db:
            eff = settings_service.effective(db, settings)
        sender = email_service.sender_for(eff, secure_cookies=settings.secure_cookies)
        total = len(outgoing.recipients)
        if eff.configured:
            failed = _send_all(sender, outgoing)
            sent = total - len(failed)
        else:
            # The log sender. Once is enough: every address would get the same text.
            _send(sender, _message(outgoing, outgoing.recipients[0]))
            failed, sent = [], 0
        with sessions_for() as db:
            audit.record(
                db,
                actor_id=None,
                action=audit_actions.RELEASE_EMAIL_SENT,
                entity_type="release",
                entity_id=str(outgoing.release_id),
                release_id=outgoing.release_id,
                changes={
                    "email": outgoing.kind,
                    "sent": sent,
                    "total": total,
                    "failed": failed,
                    "configured": eff.configured,
                },
            )
            db.commit()
    except Exception:
        # A background task has no caller to report to; the log is the only trace.
        logger.exception("release email failed kind=%s", outgoing.kind)
