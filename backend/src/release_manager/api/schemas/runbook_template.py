import uuid
from collections.abc import Callable
from typing import Annotated, Any

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, field_validator
from pydantic_core import PydanticCustomError

from release_manager.domain.runbook_template import (
    MARKDOWN_MAX,
    TITLE_MAX,
    TITLE_MIN,
    InvalidTemplateText,
    TemplatePhase,
    check_markdown,
    check_placeholders,
    normalize_title,
)
from release_manager.models.template_step import TemplateStep


def _friendly(check: Callable[[str], str], error_type: str) -> BeforeValidator:
    """Run the shared rules and surface their message verbatim (no 'Value error, ' prefix)."""

    def run(value: Any) -> Any:
        if not isinstance(value, str):
            return value  # the str type check reports it
        try:
            return check(value)
        except InvalidTemplateText as exc:
            raise PydanticCustomError(error_type, str(exc)) from None

    return BeforeValidator(run)


def _title(raw: str) -> str:
    title = normalize_title(raw)
    check_placeholders(title, field="title")
    return title


def _markdown(field: str) -> Callable[[str], str]:
    def check(raw: str) -> str:
        check_markdown(raw, field=field)
        check_placeholders(raw, field=field)
        return raw

    return check


# The Field constraints are redundant with the validators but keep the OpenAPI schema precise.
StepTitle = Annotated[
    str,
    _friendly(_title, "title_invalid"),
    Field(min_length=TITLE_MIN, max_length=TITLE_MAX),
]
Instructions = Annotated[
    str,
    _friendly(_markdown("instructions_md"), "instructions_invalid"),
    Field(max_length=MARKDOWN_MAX),
]
Notes = Annotated[
    str,
    _friendly(_markdown("notes_md"), "notes_invalid"),
    Field(max_length=MARKDOWN_MAX),
]


class CreateTemplateStepRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    phase: TemplatePhase
    title: StepTitle
    instructions_md: Instructions = ""
    notes_md: Notes = ""
    after_step_id: uuid.UUID | None = None


class UpdateTemplateStepRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    row_version: int
    phase: TemplatePhase | None = None
    title: StepTitle | None = None
    instructions_md: Instructions | None = None
    notes_md: Notes | None = None

    @field_validator("phase", "title", "instructions_md", "notes_md")
    @classmethod
    def _not_null(cls, value: Any) -> Any:
        # Omit a field to leave it unchanged; an explicit null is a client error.
        if value is None:
            raise ValueError("This field cannot be null.")
        return value


class ReorderTemplateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    phase: TemplatePhase
    ids: list[uuid.UUID] = Field(max_length=500)
    # The order the client rendered; a mismatch means someone else changed the phase since.
    expected_ids: list[uuid.UUID] = Field(max_length=500)


class TemplateStepOut(BaseModel):
    id: uuid.UUID
    phase: TemplatePhase
    title: str
    instructions_md: str
    notes_md: str
    row_version: int

    @classmethod
    def from_step(cls, step: TemplateStep) -> "TemplateStepOut":
        return cls(
            id=step.id,
            phase=TemplatePhase(step.phase),
            title=step.title,
            instructions_md=step.instructions_md,
            notes_md=step.notes_md,
            row_version=step.row_version,
        )
