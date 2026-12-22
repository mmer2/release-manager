import pytest
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from release_manager.domain.catalogue import (
    CODE_MESSAGE,
    DESCRIPTION_MESSAGE,
    GITHUB_REPO_MESSAGE,
    NAME_MESSAGE,
    TEAM_MESSAGE,
    DeploymentMethod,
    InvalidCatalogueText,
    normalize_code,
    normalize_description,
    normalize_github_repo,
    normalize_name,
    normalize_team,
    repo_key,
)
from release_manager.models import Component


def test_normalizers() -> None:
    assert normalize_name("  API V1 ") == "API V1"
    for bad in ("", "   ", "x" * 101):
        with pytest.raises(InvalidCatalogueText, match=NAME_MESSAGE):
            normalize_name(bad)

    assert normalize_code(" eu ") == "EU"
    for bad in ("E U", "é", "ß", "ı", "A" * 17, ""):
        with pytest.raises(InvalidCatalogueText, match=CODE_MESSAGE):
            normalize_code(bad)

    assert normalize_description("  hi ") == "hi"
    assert normalize_description("") == ""
    with pytest.raises(InvalidCatalogueText, match=DESCRIPTION_MESSAGE):
        normalize_description("x" * 501)


def test_normalize_team() -> None:
    assert normalize_team("  Payments   Core ") == "Payments Core"
    assert normalize_team("   ") == ""
    assert normalize_team("x" * 60) == "x" * 60
    assert TEAM_MESSAGE == "Use at most 60 characters."
    with pytest.raises(InvalidCatalogueText, match=TEAM_MESSAGE):
        normalize_team("x" * 61)


def test_component_team_defaults_to_empty(db_session: Session) -> None:
    component = Component(name="Web")
    db_session.add(component)
    db_session.flush()
    db_session.refresh(component)
    assert component.team == ""


def test_component_name_unique_case_insensitive(db_session: Session) -> None:
    db_session.add(Component(name="API V1"))
    db_session.flush()
    with pytest.raises(IntegrityError):
        with db_session.begin_nested():
            db_session.add(Component(name="api v1"))
            db_session.flush()


def test_component_defaults(db_session: Session) -> None:
    component = Component(name="Web")
    db_session.add(component)
    db_session.flush()
    db_session.refresh(component)
    assert component.description == ""
    assert component.is_active is True
    assert component.row_version == 1


def test_destination_code_must_be_upper(db_session: Session) -> None:
    with pytest.raises(IntegrityError):
        with db_session.begin_nested():
            db_session.execute(
                text(
                    "INSERT INTO destination (id, name, code, sort_order) "
                    "VALUES (gen_random_uuid(), 'Europe', 'eu', 1)"
                )
            )


def test_component_deployment_method_check(db_session: Session) -> None:
    db_session.add(Component(name="Ok", deployment_method="bamboo"))
    db_session.add(Component(name="Unset"))
    db_session.flush()
    with pytest.raises(IntegrityError, match="ck_component_deployment_method"):
        with db_session.begin_nested():
            db_session.add(Component(name="Bad", deployment_method="jenkins"))
            db_session.flush()


def test_deployment_method_check_covers_every_enum_value(db_session: Session) -> None:
    # A new DeploymentMethod without a migration must fail here, not at the first insert.
    definition = db_session.scalar(
        text(
            "SELECT pg_get_constraintdef(oid) FROM pg_constraint "
            "WHERE conname = 'ck_component_deployment_method'"
        )
    )
    assert definition is not None
    for method in DeploymentMethod:
        assert f"'{method.value}'" in definition


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("example-org/example-repo", "example-org/example-repo"),
        (" example-org/example-repo ", "example-org/example-repo"),
        ("https://github.com/example-org/example-repo", "example-org/example-repo"),
        ("http://www.github.com/example-org/example-repo.git", "example-org/example-repo"),
        ("https://github.com/example-org/example-repo/", "example-org/example-repo"),
        ("", ""),
    ],
)
def test_github_repo_accepts(raw: str, expected: str) -> None:
    assert normalize_github_repo(raw) == expected


@pytest.mark.parametrize(
    "raw",
    ["example-repo", "a/b/c", "example org/repo", "https://gitlab.com/a/b", "a/b?x"],
)
def test_github_repo_rejects(raw: str) -> None:
    with pytest.raises(InvalidCatalogueText) as excinfo:
        normalize_github_repo(raw)
    assert str(excinfo.value) == GITHUB_REPO_MESSAGE
    assert GITHUB_REPO_MESSAGE == "Enter a GitHub repository, like example-org/example-repo."


def test_repo_key_lowercases() -> None:
    assert repo_key("Example-Org/Example-Repo") == "example-org/example-repo"
