import logging
from collections.abc import Callable, Iterator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from factories import login as do_login
from factories import make_user
from release_manager.config import Settings
from release_manager.domain import audit_actions
from release_manager.domain.roles import Role
from release_manager.models.audit import AuditEvent
from release_manager.models.github_settings import GitHubSettings
from release_manager.services import github
from release_manager.services.github import (
    GitHubUnauthorized,
    GitHubUnavailable,
    decrypt_token,
    encrypt_token,
)

SETTINGS = "/api/v1/system-settings"
TOKEN_URL = "/api/v1/system-settings/github/token"
TEST_URL = "/api/v1/system-settings/github/test"
GITHUB_URL = "/api/v1/system-settings/github"
TOKEN = "github_pat_example"  # noqa: S105 (placeholder)


class FakeGitHub:
    def __init__(self) -> None:
        self.login_as = "sam-okafor"
        self.error: Exception | None = None
        self.tokens: list[str] = []

    def client_for(self, token: str) -> "FakeGitHub":
        self.tokens.append(token)
        return self

    def login(self) -> str:
        if self.error is not None:
            raise self.error
        return self.login_as


@pytest.fixture
def fake_github(monkeypatch: pytest.MonkeyPatch) -> Iterator[FakeGitHub]:
    fake = FakeGitHub()
    monkeypatch.setattr(github, "client_for", fake.client_for)
    yield fake


def _version(db: Session) -> int:
    """The version the settings page last read: what a token change must name."""
    return _row(db).row_version


def _admin(client: TestClient, db: Session) -> dict[str, str]:
    make_user(db, username="sam.okafor", role=Role.ADMIN, display_name="Sam Okafor")
    return {"X-CSRF-Token": do_login(client, "sam.okafor")}


def _row(db: Session) -> GitHubSettings:
    db.expire_all()
    return db.scalars(select(GitHubSettings)).one()


def _events(db: Session, action: str) -> list[AuditEvent]:
    return list(db.scalars(select(AuditEvent).where(AuditEvent.action == action)))


def test_no_token_by_default(client: TestClient, db_session: Session) -> None:
    _admin(client, db_session)
    gh = client.get(SETTINGS).json()["github"]
    assert gh["token_set"] is False
    assert gh["token_unreadable"] is False
    assert gh["recheck_minutes"] == 2
    assert gh["token_set_by"] is None


def test_set_token_validates_saves_and_audits(
    client: TestClient, db_session: Session, settings: Settings, fake_github: FakeGitHub
) -> None:
    headers = _admin(client, db_session)
    response = client.put(
        TOKEN_URL,
        json={"token": f"  {TOKEN} ", "row_version": _version(db_session)},
        headers=headers,
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["token_set"] is True
    assert body["token_login"] == "sam-okafor"
    assert body["token_set_by"]["display_name"] == "Sam Okafor"
    assert body["token_set_at"] is not None
    assert fake_github.tokens == [TOKEN]
    row = _row(db_session)
    assert row.token_ciphertext is not None
    assert decrypt_token(row.token_ciphertext, settings.secret_key.get_secret_value()) == TOKEN
    (event,) = _events(db_session, audit_actions.GITHUB_TOKEN_SET)
    assert event.changes == {"login": "sam-okafor"}


@pytest.mark.parametrize(
    ("error", "status", "code"),
    [
        (GitHubUnauthorized("no"), 422, "token_invalid"),
        (GitHubUnavailable("down"), 502, "github_unavailable"),
    ],
)
def test_set_token_rejected(
    client: TestClient,
    db_session: Session,
    fake_github: FakeGitHub,
    error: Exception,
    status: int,
    code: str,
) -> None:
    headers = _admin(client, db_session)
    fake_github.error = error
    response = client.put(
        TOKEN_URL, json={"token": TOKEN, "row_version": _version(db_session)}, headers=headers
    )
    assert response.status_code == status
    assert response.json()["error"]["code"] == code
    if code == "token_invalid":
        assert response.json()["error"]["fields"] == [
            {"field": "token", "message": "GitHub didn't accept this token."}
        ]
    assert _row(db_session).token_ciphertext is None
    assert _events(db_session, audit_actions.GITHUB_TOKEN_SET) == []


def test_token_with_spaces_refused(
    client: TestClient, db_session: Session, fake_github: FakeGitHub
) -> None:
    headers = _admin(client, db_session)
    response = client.put(
        TOKEN_URL,
        json={"token": "github pat", "row_version": _version(db_session)},
        headers=headers,
    )
    assert response.status_code == 422
    assert response.json()["error"]["fields"] == [
        {"field": "token", "message": "Paste the token without spaces."}
    ]
    assert fake_github.tokens == []


def test_token_never_returned_or_logged(
    client: TestClient,
    db_session: Session,
    fake_github: FakeGitHub,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG)
    headers = _admin(client, db_session)
    bodies = [
        client.put(
            TOKEN_URL, json={"token": TOKEN, "row_version": _version(db_session)}, headers=headers
        ).text
    ]
    bodies.append(client.get(SETTINGS).text)
    bodies.append(client.post(TEST_URL, headers=headers).text)
    fake_github.error = GitHubUnauthorized("no")
    bodies.append(
        client.put(
            TOKEN_URL, json={"token": TOKEN, "row_version": _version(db_session)}, headers=headers
        ).text
    )
    fake_github.error = GitHubUnavailable("down")
    bodies.append(
        client.put(
            TOKEN_URL, json={"token": TOKEN, "row_version": _version(db_session)}, headers=headers
        ).text
    )
    ciphertext = _row(db_session).token_ciphertext
    assert ciphertext is not None
    for text in [*bodies, caplog.text]:
        assert TOKEN not in text
        assert ciphertext not in text
    for event in db_session.scalars(select(AuditEvent)):
        assert TOKEN not in str(event.changes)


def test_remove_token(client: TestClient, db_session: Session, fake_github: FakeGitHub) -> None:
    headers = _admin(client, db_session)
    client.put(
        TOKEN_URL, json={"token": TOKEN, "row_version": _version(db_session)}, headers=headers
    )
    version = _row(db_session).row_version
    assert (
        client.delete(
            TOKEN_URL, params={"row_version": _version(db_session)}, headers=headers
        ).status_code
        == 204
    )
    row = _row(db_session)
    assert row.token_ciphertext is None and row.token_login is None and row.token_set_by is None
    assert row.row_version == version + 1
    (event,) = _events(db_session, audit_actions.GITHUB_TOKEN_REMOVED)
    assert event.changes == {}


def test_remove_without_token_is_noop(client: TestClient, db_session: Session) -> None:
    headers = _admin(client, db_session)
    version = _row(db_session).row_version
    assert (
        client.delete(
            TOKEN_URL, params={"row_version": _version(db_session)}, headers=headers
        ).status_code
        == 204
    )
    assert _row(db_session).row_version == version
    assert _events(db_session, audit_actions.GITHUB_TOKEN_REMOVED) == []


def test_test_token(client: TestClient, db_session: Session, fake_github: FakeGitHub) -> None:
    headers = _admin(client, db_session)
    assert client.post(TEST_URL, headers=headers).json()["error"]["code"] == "no_token"
    client.put(
        TOKEN_URL, json={"token": TOKEN, "row_version": _version(db_session)}, headers=headers
    )
    events_before = db_session.scalars(select(AuditEvent)).all()
    version = _row(db_session).row_version

    fake_github.error = GitHubUnauthorized("no")
    failed = client.post(TEST_URL, headers=headers)
    assert failed.status_code == 422
    assert failed.json()["error"]["code"] == "token_invalid"
    assert _row(db_session).token_failed_at is not None

    fake_github.error = GitHubUnavailable("down")
    down = client.post(TEST_URL, headers=headers)
    assert down.status_code == 502
    assert down.json()["error"]["code"] == "github_unavailable"
    assert _row(db_session).token_failed_at is not None

    fake_github.error = None
    fake_github.login_as = "sam-okafor-2"
    ok = client.post(TEST_URL, headers=headers)
    assert ok.status_code == 200
    assert ok.json()["token_login"] == "sam-okafor-2"
    assert ok.json()["token_failed_at"] is None
    assert _row(db_session).row_version == version
    assert len(db_session.scalars(select(AuditEvent)).all()) == len(events_before)


def test_unreadable_token(client: TestClient, db_session: Session) -> None:
    headers = _admin(client, db_session)
    # Saved under another SECRET_KEY, as when the key is rotated. (Rotating the app's own key
    # here would also end the test's session.)
    row = _row(db_session)
    row.token_ciphertext = encrypt_token(TOKEN, "another-secret-key-0123456789-abcdefgh")
    db_session.flush()
    gh = client.get(SETTINGS).json()["github"]
    assert gh["token_set"] is True
    assert gh["token_unreadable"] is True
    response = client.post(TEST_URL, headers=headers)
    assert response.status_code == 422
    assert response.json()["error"] == {
        "code": "token_unreadable",
        "message": "The GitHub token can't be read. Enter it again.",
    }


def test_recheck_minutes(client: TestClient, db_session: Session) -> None:
    headers = _admin(client, db_session)
    version = _row(db_session).row_version
    response = client.patch(
        GITHUB_URL, json={"recheck_minutes": 5, "row_version": version}, headers=headers
    )
    assert response.status_code == 200, response.text
    assert response.json()["recheck_minutes"] == 5
    assert response.json()["row_version"] == version + 1
    (event,) = _events(db_session, audit_actions.GITHUB_SETTINGS_UPDATED)
    assert event.changes == {"recheck_minutes": {"from": 2, "to": 5}}

    for bad in (0, 61):
        refused = client.patch(
            GITHUB_URL, json={"recheck_minutes": bad, "row_version": version + 1}, headers=headers
        )
        assert refused.status_code == 422
        assert [f["field"] for f in refused.json()["error"]["fields"]] == ["recheck_minutes"]

    stale = client.patch(
        GITHUB_URL, json={"recheck_minutes": 7, "row_version": version}, headers=headers
    )
    assert stale.status_code == 409
    assert stale.json()["error"]["code"] == "stale_row_version"

    same = client.patch(
        GITHUB_URL, json={"recheck_minutes": 5, "row_version": version + 1}, headers=headers
    )
    assert same.status_code == 200
    assert same.json()["row_version"] == version + 1
    assert len(_events(db_session, audit_actions.GITHUB_SETTINGS_UPDATED)) == 1


@pytest.mark.parametrize("role", [Role.READER, Role.CONTRIBUTOR, Role.RELEASE_ADMIN])
@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("PUT", TOKEN_URL, {"token": TOKEN, "row_version": 1}),
        ("DELETE", f"{TOKEN_URL}?row_version=1", None),
        ("POST", TEST_URL, None),
        ("PATCH", GITHUB_URL, {"recheck_minutes": 5, "row_version": 1}),
        ("PATCH", GITHUB_URL, {"pr_detection_enabled": True, "row_version": 1}),
    ],
)
def test_github_settings_admin_only(
    client: TestClient,
    db_session: Session,
    fake_github: FakeGitHub,
    role: Role,
    method: str,
    path: str,
    body: dict[str, object] | None,
) -> None:
    make_user(db_session, username="pat.lee", role=role)
    csrf = do_login(client, "pat.lee")
    response = client.request(method, path, json=body, headers={"X-CSRF-Token": csrf})
    assert response.status_code == 403
    assert fake_github.tokens == []


def test_test_result_for_a_replaced_token_is_dropped(
    client: TestClient, db_session: Session, fake_github: FakeGitHub
) -> None:
    """A Test that started before a Replace says nothing about the token saved since."""
    headers = _admin(client, db_session)
    client.put(
        TOKEN_URL, json={"token": TOKEN, "row_version": _version(db_session)}, headers=headers
    )
    new_ciphertext = encrypt_token(
        "github_pat_new_example", "another-secret-key-0123456789-abcdefgh"
    )

    def replaced_then(result: Exception | str) -> Callable[[], str]:
        def login() -> str:
            row = _row(db_session)
            row.token_ciphertext = new_ciphertext
            row.token_login = "new-login"
            db_session.flush()
            if isinstance(result, Exception):
                raise result
            return result

        return login

    fake_github.login = replaced_then(GitHubUnauthorized("no"))  # type: ignore[method-assign]
    client.post(TEST_URL, headers=headers)
    assert _row(db_session).token_failed_at is None

    fake_github.login = replaced_then("old-login")  # type: ignore[method-assign]
    client.post(TEST_URL, headers=headers)
    assert _row(db_session).token_login == "new-login"


def test_stale_token_changes_refused(
    client: TestClient, db_session: Session, fake_github: FakeGitHub
) -> None:
    """Two admins with the page open: the second can't overwrite or remove the first's token."""
    headers = _admin(client, db_session)
    seen = _version(db_session)
    assert (
        client.put(
            TOKEN_URL, json={"token": TOKEN, "row_version": seen}, headers=headers
        ).status_code
        == 200
    )
    saved = _row(db_session).token_ciphertext
    events = len(db_session.scalars(select(AuditEvent)).all())

    stale_put = client.put(
        TOKEN_URL, json={"token": "github_pat_other", "row_version": seen}, headers=headers
    )
    assert stale_put.status_code == 409
    assert stale_put.json()["error"]["code"] == "stale_row_version"
    stale_delete = client.delete(TOKEN_URL, params={"row_version": seen}, headers=headers)
    assert stale_delete.status_code == 409
    assert stale_delete.json()["error"]["code"] == "stale_row_version"

    assert _row(db_session).token_ciphertext == saved
    assert len(db_session.scalars(select(AuditEvent)).all()) == events


def test_defaults_for_pr_detection(client: TestClient, db_session: Session) -> None:
    _admin(client, db_session)
    gh = client.get(SETTINGS).json()["github"]
    assert gh["pr_detection_enabled"] is False
    assert gh["always_check_repos"] == []


def test_enable_pr_detection_audits(client: TestClient, db_session: Session) -> None:
    headers = _admin(client, db_session)
    version = _version(db_session)
    response = client.patch(
        GITHUB_URL, json={"pr_detection_enabled": True, "row_version": version}, headers=headers
    )
    assert response.status_code == 200, response.text
    assert response.json()["pr_detection_enabled"] is True
    assert response.json()["recheck_minutes"] == 2
    assert response.json()["row_version"] == version + 1
    (event,) = _events(db_session, audit_actions.GITHUB_SETTINGS_UPDATED)
    assert event.changes == {"pr_detection_enabled": {"from": False, "to": True}}


def test_always_check_repos_normalised(client: TestClient, db_session: Session) -> None:
    headers = _admin(client, db_session)
    response = client.patch(
        GITHUB_URL,
        json={
            "always_check_repos": [
                "https://github.com/example-org/secrets",
                "Example-Org/Secrets",
                "example-org/other",
            ],
            "row_version": _version(db_session),
        },
        headers=headers,
    )
    assert response.status_code == 200, response.text
    expected = ["example-org/secrets", "example-org/other"]
    assert response.json()["always_check_repos"] == expected
    assert _row(db_session).always_check_repos == expected
    (event,) = _events(db_session, audit_actions.GITHUB_SETTINGS_UPDATED)
    assert event.changes == {"always_check_repos": {"from": [], "to": expected}}


@pytest.mark.parametrize("bad", ["not a repo", ""])
def test_always_check_repo_invalid(client: TestClient, db_session: Session, bad: str) -> None:
    headers = _admin(client, db_session)
    version = _version(db_session)
    response = client.patch(
        GITHUB_URL,
        json={"always_check_repos": ["example-org/ok", bad], "row_version": version},
        headers=headers,
    )
    message = "Enter a GitHub repository, like example-org/example-repo."
    assert response.status_code == 422
    error = response.json()["error"]
    assert error["code"] == "github_repo_invalid"
    assert error["fields"] == [{"field": "always_check_repos", "message": message}]
    assert _row(db_session).always_check_repos == []
    assert _row(db_session).row_version == version
    assert _events(db_session, audit_actions.GITHUB_SETTINGS_UPDATED) == []


def test_always_check_too_many(client: TestClient, db_session: Session) -> None:
    headers = _admin(client, db_session)
    repos = [f"example-org/repo-{n}" for n in range(21)]
    response = client.patch(
        GITHUB_URL,
        json={"always_check_repos": repos, "row_version": _version(db_session)},
        headers=headers,
    )
    assert response.status_code == 422
    error = response.json()["error"]
    assert error["code"] == "too_many_repos"
    assert error["fields"] == [
        {"field": "always_check_repos", "message": "At most 20 repositories."}
    ]

    # Duplicates collapse first, so 20 distinct entries listed twice are fine.
    ok = client.patch(
        GITHUB_URL,
        json={"always_check_repos": repos[:20] + repos[:5], "row_version": _version(db_session)},
        headers=headers,
    )
    assert ok.status_code == 200, ok.text
    assert len(ok.json()["always_check_repos"]) == 20


def test_github_settings_no_op_writes_no_event(client: TestClient, db_session: Session) -> None:
    headers = _admin(client, db_session)
    client.patch(
        GITHUB_URL,
        json={
            "pr_detection_enabled": True,
            "always_check_repos": ["example-org/other"],
            "row_version": _version(db_session),
        },
        headers=headers,
    )
    version = _version(db_session)
    same = client.patch(
        GITHUB_URL,
        json={
            "recheck_minutes": 2,
            "pr_detection_enabled": True,
            "always_check_repos": ["example-org/other"],
            "row_version": version,
        },
        headers=headers,
    )
    assert same.status_code == 200
    assert same.json()["row_version"] == version
    assert len(_events(db_session, audit_actions.GITHUB_SETTINGS_UPDATED)) == 1


def test_omitted_settings_are_left_alone(client: TestClient, db_session: Session) -> None:
    headers = _admin(client, db_session)
    client.patch(
        GITHUB_URL,
        json={
            "recheck_minutes": 5,
            "pr_detection_enabled": True,
            "always_check_repos": ["example-org/other"],
            "row_version": _version(db_session),
        },
        headers=headers,
    )
    client.patch(
        GITHUB_URL,
        json={"recheck_minutes": 9, "row_version": _version(db_session)},
        headers=headers,
    )
    row = _row(db_session)
    assert (row.recheck_minutes, row.pr_detection_enabled) == (9, True)
    assert row.always_check_repos == ["example-org/other"]


def test_github_settings_requires_admin(client: TestClient, db_session: Session) -> None:
    make_user(db_session, username="pat.lee", role=Role.RELEASE_ADMIN)
    csrf = do_login(client, "pat.lee")
    response = client.patch(
        GITHUB_URL,
        json={"pr_detection_enabled": True, "row_version": 1},
        headers={"X-CSRF-Token": csrf},
    )
    assert response.status_code == 403
