"""Merge status for a release's PRs, read from GitHub when the release is viewed.

The page is answered from what is stored; due PRs are checked afterwards in a background task.
Each PR is claimed with a conditional update of status_checked_at first, so two views of the same
release never both ask GitHub about one PR. Checks never touch the release's row_version or
updated_at: a PR merging must not make someone's open Edit release form stale.
"""

import logging
import uuid
from datetime import datetime, timedelta
from typing import Literal

from sqlalchemy import ColumnElement, Select, or_, select, update
from sqlalchemy.orm import Session

from release_manager.clock import utcnow
from release_manager.db import SessionFactory
from release_manager.domain import audit_actions
from release_manager.domain.releases import READ_ONLY
from release_manager.models.github_settings import GitHubSettings
from release_manager.models.release import Release, ReleasePullRequest
from release_manager.services import audit, github, github_settings

logger = logging.getLogger(__name__)

MergeCheck = Literal["off", "on", "stalled"]


def merge_check_state(row: GitHubSettings, secret_key: str) -> MergeCheck:
    """off: no token, so no statuses are shown. stalled: the token stopped working or can't be
    read, so the last-known statuses stay and nothing is checked."""
    if row.token_ciphertext is None:
        return "off"
    if row.token_failed_at is not None or github_settings.token_of(row, secret_key) is None:
        return "stalled"
    return "on"


def _due(due_before: datetime) -> tuple[ColumnElement[bool], ColumnElement[bool]]:
    """Not merged (merged is final), and never checked or last checked before due_before."""
    return (
        ReleasePullRequest.status.is_distinct_from("merged"),
        or_(
            ReleasePullRequest.status_checked_at.is_(None),
            ReleasePullRequest.status_checked_at < due_before,
        ),
    )


def due_pull_request_ids(
    db: Session, release: Release, row: GitHubSettings, state: MergeCheck, now: datetime
) -> list[uuid.UUID]:
    if state != "on" or release.status in READ_ONLY:
        return []
    due_before = now - timedelta(minutes=row.recheck_minutes)
    return list(
        db.scalars(
            select(ReleasePullRequest.id).where(
                ReleasePullRequest.release_id == release.id, *_due(due_before)
            )
        )
    )


def check_pull_requests(
    sessions_for: SessionFactory, ids: list[uuid.UUID], secret_key: str
) -> None:
    """The background task. It has no caller to report to: failures are logged, never raised."""
    try:
        with sessions_for() as db:
            _check(db, ids, secret_key)
    except Exception:
        logger.exception("pull request checks failed")


def _check(db: Session, ids: list[uuid.UUID], secret_key: str) -> None:
    row = github_settings.load(db)
    ciphertext, recheck_minutes = row.token_ciphertext, row.recheck_minutes
    token = github_settings.token_of(row, secret_key)
    stalled = row.token_failed_at is not None
    # No transaction may stay open across a GitHub call: a slow GitHub would pin pooled
    # connections that every other request needs.
    db.commit()
    if stalled or token is None or ciphertext is None:
        return
    client = github.client_for(token)
    for pr_id in ids:
        now = utcnow()
        due_before = now - timedelta(minutes=recheck_minutes)
        claimed = db.execute(
            update(ReleasePullRequest)
            .where(
                ReleasePullRequest.id == pr_id,
                ReleasePullRequest.release_id.in_(_writable_releases()),
                *_due(due_before),
            )
            .values(status_checked_at=now)
            .returning(
                ReleasePullRequest.release_id,
                ReleasePullRequest.owner,
                ReleasePullRequest.repo,
                ReleasePullRequest.number,
            )
            .execution_options(synchronize_session=False)
        ).one_or_none()
        db.commit()
        if claimed is None:
            continue
        release_id, owner, repo, number = claimed
        ref = f"{owner}/{repo}#{number}"
        try:
            result = client.pull_request(owner, repo, number)
        except github.GitHubUnauthorized:
            record_token_failed(db, now, ciphertext)
            return
        except github.GitHubUnavailable as exc:
            # An outage or rate limit hits every PR alike; the rest stay due for the next view.
            logger.warning("pull request check skipped pr=%s: %s", ref, exc)
            return
        pr = _still_asked_about(db, release_id, pr_id, (owner, repo, number))
        if pr is not None:
            _record(db, pr, ref, result)
        db.commit()


def _writable_releases() -> Select[uuid.UUID]:
    return select(Release.id).where(Release.status.not_in([s.value for s in READ_ONLY]))


def _still_asked_about(
    db: Session, release_id: uuid.UUID, pr_id: uuid.UUID, ref: tuple[str, str, int]
) -> ReleasePullRequest | None:
    """The PR as it is now, if GitHub's answer may still be written to it.

    The release is locked first, as every release write does, so a complete or cancel that
    landed during the call is seen; the PR may have been removed or pointed at another PR.
    """
    release = db.scalars(
        select(Release)
        .where(Release.id == release_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).one_or_none()
    if release is None or release.status in READ_ONLY:
        return None
    pr = db.get(ReleasePullRequest, pr_id, populate_existing=True)
    if pr is None or (pr.owner, pr.repo, pr.number) != ref:
        return None
    return pr


def record_token_failed(db: Session, now: datetime, ciphertext: str) -> None:
    """GitHub refused the token held since ciphertext was read; commits."""
    row = github_settings.load(db, lock=True)
    if row.token_ciphertext != ciphertext:
        # Replaced while this check held the old token: the refusal says nothing about the new one.
        db.commit()
        logger.info("github token refused, but it was replaced meanwhile; nothing recorded")
        return
    if row.token_failed_at is None:
        row.token_failed_at = now
    db.commit()
    logger.warning(
        "github token stopped working; merge checks and PR detection paused until it is replaced"
    )


def _record(db: Session, pr: ReleasePullRequest, ref: str, result: github.PullResult) -> None:
    before = pr.status
    if before == result.status and pr.merged_at == result.merged_at:
        return
    pr.status = result.status
    pr.merged_at = result.merged_at
    if before != result.status:
        audit.record(
            db,
            actor_id=None,
            action=audit_actions.RELEASE_PULL_REQUEST_STATUS_CHANGED,
            entity_type="release_pull_request",
            entity_id=str(pr.id),
            release_id=pr.release_id,
            changes={"pull_request": ref, "from": before, "to": result.status},
        )
    db.commit()
    logger.info("pull request status pr=%s %s -> %s", ref, before, result.status)
