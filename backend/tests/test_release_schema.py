import pytest
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from factories import make_user
from release_manager.domain.releases import (
    BRANCH_MESSAGE,
    LINK_URL_MESSAGE,
    PULL_REQUEST_URL_MESSAGE,
    READ_ONLY,
    REASON_MESSAGE,
    SUMMARY_MESSAGE,
    VERSION_MESSAGE,
    InvalidReleaseText,
    ReleaseStatus,
    can_cancel,
    can_mark_ready,
    can_reopen,
    can_return_to_planning,
    check_summary,
    normalize_branch,
    normalize_link_url,
    normalize_reason,
    normalize_version,
    parse_pull_request_url,
)
from release_manager.models import (
    Component,
    Release,
    ReleaseComponent,
    ReleaseLink,
    ReleasePullRequest,
)
from release_manager.models.user import User


def _release(db: Session, user: User, version: str = "2523") -> Release:
    release = Release(
        version=version,
        branch=version,
        status=ReleaseStatus.PLANNING.value,
        created_by=user.id,
        owner_id=user.id,
    )
    db.add(release)
    db.flush()
    return release


def _component(db: Session, name: str = "api") -> Component:
    component = Component(name=name)
    db.add(component)
    db.flush()
    return component


def test_version_rules() -> None:
    assert VERSION_MESSAGE == "Use 1–32 letters, numbers, dots, dashes or underscores."
    for ok in ("2523", "v1.2", "v2.5.1-hotfix", "R_1", "x" * 32):
        assert normalize_version(ok) == ok
    assert normalize_version("  2523 ") == "2523"
    for bad in ("../x", "a b", "", "   ", "x" * 33, ".", "..", ".x", "-x", "_x"):
        with pytest.raises(InvalidReleaseText) as exc:
            normalize_version(bad)
        assert str(exc.value) == VERSION_MESSAGE
        assert exc.value.field == "version"


def test_link_url_rules() -> None:
    assert normalize_link_url("https://x.y/p") == "https://x.y/p"
    assert normalize_link_url(" http://x.y ") == "http://x.y"
    for bad in (
        "javascript:alert(1)",
        "data:text/html,x",
        "//evil.com",
        "ftp://x",
        "http://",
        "",
        "http://x.y/a b",
        "https://x.y/" + "a" * 2_000,
    ):
        with pytest.raises(InvalidReleaseText) as exc:
            normalize_link_url(bad)
        assert (
            str(exc.value) == LINK_URL_MESSAGE == "Enter a link starting with http:// or https://."
        )
        assert exc.value.field == "url"


@pytest.mark.parametrize(
    "raw",
    [
        "https://github.com/example-org/example.repo/pull/11057",
        " http://www.GitHub.com/example-org/example.repo/pull/11057/ ",
        "https://github.com/example-org/example.repo/pull/11057/files",
        "https://github.com/example-org/example.repo/pull/11057#issuecomment-9",
        "https://github.com/example-org/example.repo/pull/11057?w=1",
    ],
)
def test_pull_request_url_accepts_and_canonicalises(raw: str) -> None:
    pr = parse_pull_request_url(raw)
    assert (pr.owner, pr.repo, pr.number) == ("example-org", "example.repo", 11057)
    assert pr.url == "https://github.com/example-org/example.repo/pull/11057"
    assert pr.ref == "example-org/example.repo#11057"
    assert pr.key == "example-org/example.repo#11057"


def test_pull_request_key_ignores_case() -> None:
    pr = parse_pull_request_url("https://github.com/Example-Org/Core/pull/7")
    assert (pr.owner, pr.repo) == ("Example-Org", "Core")
    assert pr.url == "https://github.com/Example-Org/Core/pull/7"
    assert pr.key == "example-org/core#7"


@pytest.mark.parametrize(
    "raw",
    [
        "",
        "   ",
        "github.com/o/r/pull/1",
        "ftp://github.com/o/r/pull/1",
        "https://gitlab.com/o/r/pull/1",
        "https://github.com.evil.example/o/r/pull/1",
        "https://user@github.com/o/r/pull/1",
        "https://github.com/o/r/tree/2523",
        "https://github.com/o/r/pulls",
        "https://github.com/o/r/pull/0",
        "https://github.com/o/r/pull/01",
        "https://github.com/o/r/pull/2147483648",
        "https://github.com/o/r/pull/x",
        "https://github.com/o/../pull/1",
        "https://github.com/o/./pull/1",
        "https://github.com/o/r b/pull/1",
        "https://github.com/" + "o" * 101 + "/r/pull/1",
        "https://github.com/o/r/pull/1/" + "x" * 2_000,
    ],
)
def test_pull_request_url_rejects(raw: str) -> None:
    with pytest.raises(InvalidReleaseText) as exc:
        parse_pull_request_url(raw)
    assert str(exc.value) == PULL_REQUEST_URL_MESSAGE
    assert PULL_REQUEST_URL_MESSAGE == (
        "Enter a GitHub pull request link: github.com/<org>/<repo>/pull/<number>."
    )
    assert exc.value.field == "url"


def test_reason_and_summary_rules() -> None:
    assert normalize_reason("  Wrong cut ") == "Wrong cut"
    assert normalize_reason("x" * 500) == "x" * 500
    for bad in ("", "   ", "x" * 501):
        with pytest.raises(InvalidReleaseText) as exc:
            normalize_reason(bad)
        assert str(exc.value) == REASON_MESSAGE == "Give a reason (up to 500 characters)."
        assert exc.value.field == "reason"

    assert check_summary("  keep \n") == "  keep \n"
    assert len(check_summary("x" * 20_000)) == 20_000
    with pytest.raises(InvalidReleaseText) as exc:
        check_summary("x" * 20_001)
    assert str(exc.value) == SUMMARY_MESSAGE == "Use at most 20,000 characters."
    assert exc.value.field == "summary_md"


def test_transitions() -> None:
    assert [s.value for s in ReleaseStatus] == [
        "planning",
        "ready",
        "in_progress",
        "completed",
        "cancelled",
    ]
    assert READ_ONLY == {ReleaseStatus.COMPLETED, ReleaseStatus.CANCELLED}
    expected = {
        ReleaseStatus.PLANNING: (True, False),
        ReleaseStatus.READY: (True, False),
        ReleaseStatus.IN_PROGRESS: (True, False),
        ReleaseStatus.COMPLETED: (False, True),
        ReleaseStatus.CANCELLED: (False, True),
    }
    for status, (cancel, reopen) in expected.items():
        assert can_cancel(status) is cancel
        assert can_reopen(status) is reopen
    assert [s for s in ReleaseStatus if can_mark_ready(s)] == [ReleaseStatus.PLANNING]
    assert [s for s in ReleaseStatus if can_return_to_planning(s)] == [
        ReleaseStatus.READY,
        ReleaseStatus.IN_PROGRESS,
    ]


def test_status_check_constraint(db_session: Session) -> None:
    user = make_user(db_session)
    release = _release(db_session, user)
    db_session.refresh(release)
    assert (release.summary_md, release.row_version) == ("", 1)
    assert release.status_reason is None
    with pytest.raises(IntegrityError, match="ck_release_status"):
        with db_session.begin_nested():
            db_session.add(
                Release(
                    version="bad", branch="bad", status="done", created_by=user.id, owner_id=user.id
                )
            )
            db_session.flush()


def test_unique_version(db_session: Session) -> None:
    user = make_user(db_session)
    _release(db_session, user)
    with pytest.raises(IntegrityError, match="uq_release_version"):
        with db_session.begin_nested():
            _release(db_session, user)


def test_unique_component_per_release(db_session: Session) -> None:
    user = make_user(db_session)
    release = _release(db_session, user)
    component = _component(db_session)
    db_session.add(
        ReleaseComponent(release_id=release.id, component_id=component.id, added_by=user.id)
    )
    db_session.flush()
    with pytest.raises(IntegrityError, match="uq_release_component_release_component"):
        with db_session.begin_nested():
            db_session.add(
                ReleaseComponent(release_id=release.id, component_id=component.id, added_by=user.id)
            )
            db_session.flush()


def test_cascade_deletes_links_and_entries(db_session: Session) -> None:
    user = make_user(db_session)
    release = _release(db_session, user)
    component = _component(db_session)
    db_session.add_all(
        [
            ReleaseLink(release_id=release.id, label="Jira", url="https://x.y"),
            ReleasePullRequest(
                release_id=release.id,
                owner="example-org",
                repo="core",
                number=1,
                ref_key="example-org/core#1",
                url="https://github.com/example-org/core/pull/1",
                added_by=user.id,
            ),
            ReleaseComponent(release_id=release.id, component_id=component.id, added_by=user.id),
        ]
    )
    db_session.flush()
    db_session.query(Release).filter_by(id=release.id).delete()
    assert db_session.query(ReleaseLink).count() == 0
    assert db_session.query(ReleasePullRequest).count() == 0
    assert db_session.query(ReleaseComponent).count() == 0
    # The component itself survives: entries reference it, not the other way round.
    assert db_session.query(Component).filter_by(id=component.id).count() == 1


def test_component_in_a_release_cannot_be_deleted(db_session: Session) -> None:
    user = make_user(db_session)
    release = _release(db_session, user)
    component = _component(db_session)
    db_session.add(
        ReleaseComponent(release_id=release.id, component_id=component.id, added_by=user.id)
    )
    db_session.flush()
    with pytest.raises(IntegrityError):
        with db_session.begin_nested():
            db_session.query(Component).filter_by(id=component.id).delete()


@pytest.mark.parametrize("raw", ["2701", "release/2701", "hotfix-2701.1"])
def test_branch_accepts(raw: str) -> None:
    assert normalize_branch(raw) == raw
    assert normalize_branch(f" {raw} ") == raw


@pytest.mark.parametrize(
    "raw",
    [
        "",
        "a b",
        "a..b",
        "-x",
        "/x",
        "x/",
        "x.lock",
        "a~b",
        "a:b",
        "a*b",
        "a[b",
        "a\\b",
        "a^b",
        "a?b",
        "x" * 256,
    ],
)
def test_branch_rejects(raw: str) -> None:
    with pytest.raises(InvalidReleaseText) as excinfo:
        normalize_branch(raw)
    assert str(excinfo.value) == BRANCH_MESSAGE
    assert excinfo.value.field == "branch"
    assert BRANCH_MESSAGE == "Enter a Git branch name, like 2701."
