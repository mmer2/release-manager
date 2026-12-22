from datetime import UTC, datetime

import pytest
import sqlalchemy as sa
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from factories import make_user
from release_manager.domain.releases import InvalidReleaseText, ReleaseStatus
from release_manager.domain.runbooks import (
    RunbookPhase,
    StepSource,
    deploy_step_title,
    normalize_pipeline_url,
    substitute_version,
)
from release_manager.models import (
    Component,
    Destination,
    Release,
    ReleaseComponent,
    ReleaseComponentDestination,
    ReleaseDestination,
    RunbookStep,
)
from release_manager.models.user import User


def _setup(db: Session) -> tuple[User, Release, Destination, ReleaseDestination]:
    user = make_user(db)
    release = Release(
        version="2523",
        branch="2523",
        status=ReleaseStatus.PLANNING.value,
        created_by=user.id,
        owner_id=user.id,
    )
    destination = Destination(name="Prod", code="PRD", sort_order=1)
    db.add_all([release, destination])
    db.flush()
    rd = ReleaseDestination(release_id=release.id, destination_id=destination.id, added_by=user.id)
    db.add(rd)
    db.flush()
    return user, release, destination, rd


def _step(rd: ReleaseDestination, user: User, **kw: object) -> RunbookStep:
    values: dict[str, object] = {
        "release_destination_id": rd.id,
        "phase": "deployment",
        "position": 1,
        "title": "Step",
        "source": "ad_hoc",
        "added_by": user.id,
    }
    values.update(kw)
    return RunbookStep(**values)


def test_substitute_version() -> None:
    text = (
        "v{{release.version}} and {{release.version}}; {{ release.version }} {{destination.code}}"
    )
    assert substitute_version(text, "2523") == (
        "v2523 and 2523; {{ release.version }} {{destination.code}}"
    )


def test_deploy_step_title() -> None:
    assert deploy_step_title("api") == "Deploy api"


def test_enums() -> None:
    assert [p.value for p in RunbookPhase] == ["pre_deployment", "deployment", "post_deployment"]
    assert [s.value for s in StepSource] == ["template", "component", "ad_hoc"]


def test_normalize_pipeline_url_trims_and_clears() -> None:
    run = "https://dev.azure.com/org/p/_build/results?buildId=7"
    assert normalize_pipeline_url(f"  {run}  ") == run
    assert normalize_pipeline_url("   ") == ""
    assert normalize_pipeline_url("") == ""
    # Self-hosted Azure DevOps Server may not be on https.
    assert normalize_pipeline_url("http://ado.internal/run/1") == "http://ado.internal/run/1"


@pytest.mark.parametrize("raw", ["ftp://x/y", "dev.azure.com/run", "https://", "https://a b"])
def test_normalize_pipeline_url_rejects(raw: str) -> None:
    with pytest.raises(
        InvalidReleaseText, match=r"Enter a link starting with http:// or https://\."
    ):
        normalize_pipeline_url(raw)


def test_pipeline_url_defaults_to_empty_in_the_database(db_session: Session) -> None:
    user, _, _, rd = _setup(db_session)
    # Raw SQL, so the column's server default is what fills it, as for rows that predate it.
    step_id = db_session.scalar(
        sa.text(
            "INSERT INTO runbook_step (id, release_destination_id, phase, position, title,"
            " source, added_by) VALUES (gen_random_uuid(), :rd, 'deployment', 1, 'Step',"
            " 'ad_hoc', :user) RETURNING id"
        ),
        {"rd": rd.id, "user": user.id},
    )
    assert db_session.get(RunbookStep, step_id).pipeline_url == ""


def test_phase_and_source_check_constraints(db_session: Session) -> None:
    user, _, _, rd = _setup(db_session)
    db_session.add(_step(rd, user))
    db_session.flush()
    with pytest.raises(IntegrityError, match="ck_runbook_step_phase"):
        with db_session.begin_nested():
            db_session.add(_step(rd, user, phase="bogus"))
            db_session.flush()
    with pytest.raises(IntegrityError, match="ck_runbook_step_source"):
        with db_session.begin_nested():
            db_session.add(_step(rd, user, source="bogus"))
            db_session.flush()


def test_unique_destination_per_release(db_session: Session) -> None:
    user, release, destination, _ = _setup(db_session)
    with pytest.raises(IntegrityError, match="uq_release_destination_release_destination"):
        with db_session.begin_nested():
            db_session.add(
                ReleaseDestination(
                    release_id=release.id, destination_id=destination.id, added_by=user.id
                )
            )
            db_session.flush()


def test_cascades(db_session: Session) -> None:
    user, release, _, rd = _setup(db_session)
    component = Component(name="api")
    db_session.add(component)
    db_session.flush()
    entry = ReleaseComponent(release_id=release.id, component_id=component.id, added_by=user.id)
    db_session.add(entry)
    db_session.flush()
    db_session.add_all(
        [
            _step(rd, user, source="component", release_component_id=entry.id, title="Deploy api"),
            _step(rd, user, position=2),
            ReleaseComponentDestination(
                release_component_id=entry.id, release_destination_id=rd.id
            ),
        ]
    )
    db_session.flush()

    db_session.query(ReleaseComponent).filter_by(id=entry.id).delete()
    assert db_session.query(RunbookStep).count() == 1
    assert db_session.query(ReleaseComponentDestination).count() == 0

    db_session.query(ReleaseDestination).filter_by(id=rd.id).delete()
    assert db_session.query(RunbookStep).count() == 0
    # The destination itself survives.
    assert db_session.query(Destination).count() == 1


def test_all_destinations_defaults_true(db_session: Session) -> None:
    user, release, _, _ = _setup(db_session)
    component = Component(name="api")
    db_session.add(component)
    db_session.flush()
    entry = ReleaseComponent(release_id=release.id, component_id=component.id, added_by=user.id)
    db_session.add(entry)
    db_session.flush()
    db_session.refresh(entry)
    assert entry.all_destinations is True


def test_destination_in_a_release_cannot_be_deleted(db_session: Session) -> None:
    _, _, destination, _ = _setup(db_session)
    with pytest.raises(IntegrityError):
        with db_session.begin_nested():
            db_session.query(Destination).filter_by(id=destination.id).delete()


def test_step_status_defaults_not_started(db_session: Session) -> None:
    user, _, _, rd = _setup(db_session)
    step = _step(rd, user)
    db_session.add(step)
    db_session.flush()
    db_session.refresh(step)
    assert step.status == "not_started"
    assert step.status_reason is None
    assert step.started_at is None
    assert step.completed_at is None
    assert step.last_failed_at is None
    assert step.last_failure_reason is None


def test_step_status_check_constraints(db_session: Session) -> None:
    user, _, _, rd = _setup(db_session)
    now = datetime.now(UTC)
    with pytest.raises(IntegrityError, match="ck_runbook_step_status"):
        with db_session.begin_nested():
            db_session.add(_step(rd, user, status="bogus"))
            db_session.flush()
    with pytest.raises(IntegrityError, match="ck_runbook_step_reason"):
        with db_session.begin_nested():
            db_session.add(_step(rd, user, status="skipped", completed_at=now))
            db_session.flush()
    with pytest.raises(IntegrityError, match="ck_runbook_step_reason"):
        with db_session.begin_nested():
            db_session.add(_step(rd, user, status="done", completed_at=now, status_reason="x"))
            db_session.flush()
    with pytest.raises(IntegrityError, match="ck_runbook_step_completed"):
        with db_session.begin_nested():
            db_session.add(_step(rd, user, status="done"))
            db_session.flush()
    with pytest.raises(IntegrityError, match="ck_runbook_step_completed"):
        with db_session.begin_nested():
            db_session.add(_step(rd, user, status="in_progress", completed_at=now))
            db_session.flush()
    # Valid combinations pass.
    db_session.add_all(
        [
            _step(rd, user, status="done", completed_at=now, completed_by=user.id),
            _step(rd, user, status="skipped", completed_at=now, status_reason="n/a", position=2),
            _step(rd, user, status="failed", status_reason="boom", position=3),
        ]
    )
    db_session.flush()


def test_release_completed_columns_nullable(db_session: Session) -> None:
    _, release, _, _ = _setup(db_session)
    db_session.refresh(release)
    assert release.completed_at is None
    assert release.completed_by is None
