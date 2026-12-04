from datetime import UTC, datetime, timedelta

import pytest

from release_manager.domain import releases
from release_manager.domain.step_status import (
    ALLOWED,
    REASON_MESSAGE,
    DestinationStatus,
    Stamp,
    StepStatus,
    can_move,
    deploy_step_started_message,
    destination_status,
    has_started,
    needs_reason,
    stamping,
    status_words,
    transition_message,
    undo_target,
)

S = StepStatus

EXPECTED = {
    S.NOT_STARTED: {S.IN_PROGRESS, S.DONE, S.SKIPPED, S.FAILED},
    S.IN_PROGRESS: {S.DONE, S.SKIPPED, S.FAILED, S.NOT_STARTED},
    S.FAILED: {S.IN_PROGRESS, S.DONE, S.SKIPPED},
    S.DONE: {S.FAILED, S.IN_PROGRESS, S.NOT_STARTED},
    S.SKIPPED: {S.FAILED, S.IN_PROGRESS, S.NOT_STARTED},
}


@pytest.mark.parametrize("frm", list(S))
@pytest.mark.parametrize("to", list(S))
def test_allowed_transitions_table(frm: S, to: S) -> None:
    assert can_move(frm, to) is (to in EXPECTED[frm])
    assert set(ALLOWED[frm]) == EXPECTED[frm]


def test_transition_message_words() -> None:
    assert not can_move(S.DONE, S.DONE)
    assert transition_message(S.DONE, S.DONE) == "This step can't go from done to done."
    assert transition_message(S.NOT_STARTED, S.IN_PROGRESS) == (
        "This step can't go from not started to in progress."
    )
    assert status_words(S.IN_PROGRESS) == "in progress"


def test_messages() -> None:
    assert REASON_MESSAGE is releases.REASON_MESSAGE
    assert deploy_step_started_message("api", "Prod") == (
        "Deploy api has started in Prod, so it can't be removed."
    )


def test_needs_reason_only_skip_and_fail() -> None:
    assert {s for s in S if needs_reason(s)} == {S.SKIPPED, S.FAILED}


@pytest.mark.parametrize("has_start", [False, True])
def test_stamping_rules(has_start: bool) -> None:
    first = not has_start
    assert stamping(S.IN_PROGRESS, has_started_at=has_start) == Stamp(
        first, False, False, True, False
    )
    for to in (S.DONE, S.SKIPPED):
        assert stamping(to, has_started_at=has_start) == Stamp(first, False, True, False, False)
    assert stamping(S.FAILED, has_started_at=has_start) == Stamp(first, False, False, True, True)
    assert stamping(S.NOT_STARTED, has_started_at=has_start) == Stamp(
        False, True, False, True, False
    )


def test_has_started() -> None:
    failed_at = datetime(2026, 12, 5, tzinfo=UTC)
    assert not has_started(S.NOT_STARTED, None)
    assert has_started(S.NOT_STARTED, failed_at)
    for s in (S.IN_PROGRESS, S.DONE, S.SKIPPED, S.FAILED):
        assert has_started(s, None)


def test_destination_status_priority() -> None:
    assert destination_status({S.FAILED: 1, S.DONE: 2}, 3, True) == (
        DestinationStatus.FAILED_ATTENTION
    )
    assert destination_status({}, 0, False) == DestinationStatus.NOT_STARTED
    assert destination_status({S.DONE: 2, S.SKIPPED: 1}, 3, True) == DestinationStatus.COMPLETED
    assert destination_status({S.DONE: 1, S.NOT_STARTED: 1}, 2, True) == (
        DestinationStatus.IN_PROGRESS
    )
    assert destination_status({S.NOT_STARTED: 2}, 2, True) == DestinationStatus.IN_PROGRESS
    assert destination_status({S.NOT_STARTED: 2}, 2, False) == DestinationStatus.NOT_STARTED


def test_undo_target() -> None:
    t0 = datetime(2026, 12, 5, 10, tzinfo=UTC)
    t1 = t0 + timedelta(minutes=5)
    assert undo_target(S.DONE, t0, t1) == S.IN_PROGRESS
    assert undo_target(S.SKIPPED, t0, t1) == S.IN_PROGRESS
    assert undo_target(S.DONE, t0, t0) == S.NOT_STARTED
    assert undo_target(S.DONE, None, t1) == S.NOT_STARTED
    assert undo_target(S.IN_PROGRESS, t0, None) == S.NOT_STARTED
    assert undo_target(S.FAILED, t0, None) == S.NOT_STARTED
    with pytest.raises(ValueError):
        undo_target(S.NOT_STARTED, None, None)
