"""The GitHub token and re-check interval, edited by Administrators on System Settings.

The token is checked against GitHub before it is saved, stored only as ciphertext, and never
returned, logged or audited.
"""

import logging

from sqlalchemy import select
from sqlalchemy.orm import Session

from release_manager.clock import utcnow
from release_manager.domain import audit_actions
from release_manager.domain.catalogue import (
    GITHUB_REPO_MESSAGE,
    InvalidCatalogueText,
    normalize_github_repo,
    repo_key,
)
from release_manager.errors import Conflict, GitHubFailed, ValidationFailed
from release_manager.models.github_settings import GitHubSettings
from release_manager.models.user import User
from release_manager.services import audit, github

logger = logging.getLogger(__name__)

MAX_ALWAYS_CHECK_REPOS = 20

TOKEN_INVALID_MESSAGE = "GitHub didn't accept this token."  # noqa: S105 (a message)
TOKEN_UNREADABLE_MESSAGE = "The GitHub token can't be read. Enter it again."  # noqa: S105 (a message)


def load(db: Session, *, lock: bool = False) -> GitHubSettings:
    query = select(GitHubSettings).where(GitHubSettings.id == 1)
    if lock:
        # A locked read decides a write: it must see the row as it is now, not as first loaded.
        query = query.with_for_update().execution_options(populate_existing=True)
    row = db.scalars(query).one_or_none()
    if row is None:
        # Inserted by revision 0016; its absence means the database wasn't migrated.
        raise RuntimeError("github_settings row 1 is missing; run the migrations.")
    return row


def token_of(row: GitHubSettings, secret_key: str) -> str | None:
    """The plain token, or None when none is set or it can't be decrypted."""
    if row.token_ciphertext is None:
        return None
    return github.decrypt_token(row.token_ciphertext, secret_key)


def is_unreadable(row: GitHubSettings, secret_key: str) -> bool:
    return row.token_ciphertext is not None and token_of(row, secret_key) is None


def _token_invalid() -> ValidationFailed:
    return ValidationFailed(
        TOKEN_INVALID_MESSAGE,
        code="token_invalid",
        fields=[{"field": "token", "message": TOKEN_INVALID_MESSAGE}],
    )


def _login_for(token: str) -> str:
    try:
        return github.client_for(token).login()
    except github.GitHubUnauthorized:
        raise _token_invalid() from None
    except github.GitHubUnavailable as exc:
        logger.warning("github token check failed: %s", exc)
        raise GitHubFailed() from None


def _ensure_current(row: GitHubSettings, row_version: int) -> None:
    if row.row_version != row_version:
        raise Conflict(
            "The GitHub settings were changed by someone else. Reload and try again.",
            code="stale_row_version",
        )


def set_token(
    db: Session, actor: User, token: str, secret_key: str, *, row_version: int
) -> GitHubSettings:
    # A stale page is refused before GitHub is asked, and again under the lock.
    _ensure_current(load(db), row_version)
    # GitHub is asked before the row is locked: no lock is held across a network call.
    login = _login_for(token)
    row = load(db, lock=True)
    _ensure_current(row, row_version)
    row.token_ciphertext = github.encrypt_token(token, secret_key)
    row.token_login = login
    row.token_set_by = actor.id
    row.token_set_at = utcnow()
    row.token_failed_at = None
    row.row_version += 1
    audit.record(
        db,
        actor_id=actor.id,
        action=audit_actions.GITHUB_TOKEN_SET,
        entity_type="github_settings",
        entity_id="1",
        changes={"login": login},
    )
    logger.info("github token set login=%s", login)
    return row


def remove_token(db: Session, actor: User, *, row_version: int) -> None:
    row = load(db, lock=True)
    _ensure_current(row, row_version)
    if row.token_ciphertext is None:
        return
    row.token_ciphertext = None
    row.token_login = None
    row.token_set_by = None
    row.token_set_at = None
    row.token_failed_at = None
    row.row_version += 1
    audit.record(
        db,
        actor_id=actor.id,
        action=audit_actions.GITHUB_TOKEN_REMOVED,
        entity_type="github_settings",
        entity_id="1",
        changes={},
    )
    logger.info("github token removed")


def check_token(db: Session, secret_key: str) -> GitHubSettings:
    """Asks GitHub who the saved token reads as. A refusal is recorded, then reported."""
    row = load(db)
    if row.token_ciphertext is None:
        raise ValidationFailed("No GitHub token is set.", code="no_token")
    token = token_of(row, secret_key)
    if token is None:
        raise ValidationFailed(TOKEN_UNREADABLE_MESSAGE, code="token_unreadable")
    tested = row.token_ciphertext
    try:
        login = github.client_for(token).login()
    except github.GitHubUnauthorized:
        row = load(db, lock=True)
        if row.token_ciphertext != tested:
            # Replaced during the Test: the answer was about a token no longer saved.
            return row
        row.token_failed_at = row.token_failed_at or utcnow()
        db.commit()
        logger.info("github token test failed: not accepted")
        raise _token_invalid() from None
    except github.GitHubUnavailable as exc:
        logger.warning("github token test failed: %s", exc)
        raise GitHubFailed() from None
    row = load(db, lock=True)
    if row.token_ciphertext != tested:
        return row
    row.token_login = login
    row.token_failed_at = None
    return row


def _clean_repos(raw: list[str]) -> list[str]:
    """Normalised and de-duplicated (case-insensitively, first spelling wins); refuses bad input."""
    seen: dict[str, str] = {}
    for entry in raw:
        try:
            repo = normalize_github_repo(entry)
        except InvalidCatalogueText:
            repo = ""
        if not repo:
            # A blank entry is a mistake to show, not something to drop quietly.
            raise ValidationFailed(
                GITHUB_REPO_MESSAGE,
                code="github_repo_invalid",
                fields=[{"field": "always_check_repos", "message": GITHUB_REPO_MESSAGE}],
            ) from None
        seen.setdefault(repo_key(repo), repo)
    if len(seen) > MAX_ALWAYS_CHECK_REPOS:
        message = f"At most {MAX_ALWAYS_CHECK_REPOS} repositories."
        raise ValidationFailed(
            message,
            code="too_many_repos",
            fields=[{"field": "always_check_repos", "message": message}],
        )
    return list(seen.values())


def update_settings(
    db: Session,
    actor: User,
    *,
    row_version: int,
    recheck_minutes: int | None = None,
    pr_detection_enabled: bool | None = None,
    always_check_repos: list[str] | None = None,
) -> GitHubSettings:
    """Changes only the settings given; a request that changes nothing writes nothing."""
    row = load(db, lock=True)
    _ensure_current(row, row_version)
    repos = _clean_repos(always_check_repos) if always_check_repos is not None else None
    changes: dict[str, object] = {}
    if recheck_minutes is not None and recheck_minutes != row.recheck_minutes:
        changes["recheck_minutes"] = {"from": row.recheck_minutes, "to": recheck_minutes}
        row.recheck_minutes = recheck_minutes
    if pr_detection_enabled is not None and pr_detection_enabled != row.pr_detection_enabled:
        changes["pr_detection_enabled"] = {
            "from": row.pr_detection_enabled,
            "to": pr_detection_enabled,
        }
        row.pr_detection_enabled = pr_detection_enabled
    if repos is not None and repos != list(row.always_check_repos):
        changes["always_check_repos"] = {"from": list(row.always_check_repos), "to": repos}
        row.always_check_repos = repos
    if not changes:
        return row
    row.row_version += 1
    audit.record(
        db,
        actor_id=actor.id,
        action=audit_actions.GITHUB_SETTINGS_UPDATED,
        entity_type="github_settings",
        entity_id="1",
        changes=changes,
    )
    return row
