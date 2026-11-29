import pytest
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from release_manager.domain.roles import Permission, Role, has_permission
from release_manager.domain.runbook_template import (
    DESTINATION_PLACEHOLDER_MESSAGE,
    MARKDOWN_MAX,
    MARKDOWN_MESSAGE,
    TITLE_MAX,
    TITLE_MESSAGE,
    InvalidTemplateText,
    TemplatePhase,
    check_markdown,
    check_placeholders,
    normalize_title,
)
from release_manager.models import TemplateStep


def test_placeholder_rules() -> None:
    check_placeholders("Deploy {{release.version}} now", field="title")
    check_placeholders("no braces at all", field="title")

    with pytest.raises(InvalidTemplateText) as dest:
        check_placeholders("db_deploy-LIVE_{{destination.code}}", field="title")
    assert str(dest.value) == DESTINATION_PLACEHOLDER_MESSAGE
    assert dest.value.field == "title"

    for typed in ("release.versoin", " release.version "):
        with pytest.raises(InvalidTemplateText) as unknown:
            check_placeholders(f"x {{{{{typed}}}}} y", field="notes_md")
        assert (
            str(unknown.value)
            == f"Unknown placeholder {{{{{typed}}}}}. Use {{{{release.version}}}}."
        )
        assert unknown.value.field == "notes_md"


def test_title_and_markdown_limits() -> None:
    assert TITLE_MAX == 200 and MARKDOWN_MAX == 20_000
    assert normalize_title("  Freeze  ") == "Freeze"
    assert normalize_title("x" * 200) == "x" * 200
    for bad in ("", "   ", "x" * 201):
        with pytest.raises(InvalidTemplateText) as exc:
            normalize_title(bad)
        assert str(exc.value) == TITLE_MESSAGE == "Use 1–200 characters."
        assert exc.value.field == "title"

    assert check_markdown("  keep spaces \n", field="instructions_md") == "  keep spaces \n"
    assert check_markdown("", field="notes_md") == ""
    assert len(check_markdown("x" * 20_000, field="notes_md")) == 20_000
    with pytest.raises(InvalidTemplateText) as exc:
        check_markdown("x" * 20_001, field="instructions_md")
    assert str(exc.value) == MARKDOWN_MESSAGE == "Use at most 20,000 characters."
    assert exc.value.field == "instructions_md"


def test_phase_values() -> None:
    assert [p.value for p in TemplatePhase] == ["pre_deployment", "post_deployment"]


def test_phase_check_constraint(db_session: Session) -> None:
    for phase in TemplatePhase:
        db_session.add(TemplateStep(phase=phase.value, position=1, title="ok"))
    db_session.flush()
    step = db_session.query(TemplateStep).first()
    assert step is not None
    db_session.refresh(step)
    assert (step.instructions_md, step.notes_md, step.row_version) == ("", "", 1)
    with pytest.raises(IntegrityError, match="ck_template_step_phase"):
        with db_session.begin_nested():
            db_session.add(TemplateStep(phase="deployment", position=1, title="bad"))
            db_session.flush()


def test_manage_template_roles() -> None:
    granted = {r for r in Role if has_permission(r, Permission.MANAGE_TEMPLATE)}
    assert granted == {Role.ADMIN, Role.RELEASE_ADMIN}
