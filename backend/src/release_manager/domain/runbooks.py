"""Rules for per-destination runbook steps (API and services share them)."""

from enum import StrEnum

from release_manager.domain.releases import normalize_link_url
from release_manager.domain.runbook_template import (
    InvalidTemplateText,
    check_markdown,
    normalize_title,
)

__all__ = [
    "NO_DESTINATIONS_MESSAGE",
    "VERSION_PLACEHOLDER",
    "InvalidTemplateText",
    "RunbookPhase",
    "StepSource",
    "check_markdown",
    "deploy_step_title",
    "normalize_title",
    "substitute_version",
]

VERSION_PLACEHOLDER = "{{release.version}}"

CHOOSE_ACTIVE_DESTINATION_MESSAGE = "Choose an active destination."
CHOOSE_RELEASE_DESTINATIONS_MESSAGE = "Choose destinations in this release."
NO_DESTINATIONS_MESSAGE = "Add a destination first."
STALE_STEP_MESSAGE = "This step was changed by someone else. Reload and try again."
INVALID_ORDER_MESSAGE = "The order must list every step exactly once."
ONLY_OWN_STEPS_MESSAGE = "You can only change steps you added."


def destination_already_added_message(name: str) -> str:
    return f"{name} is already in this release."


class StepSource(StrEnum):
    TEMPLATE = "template"
    COMPONENT = "component"
    AD_HOC = "ad_hoc"


class RunbookPhase(StrEnum):
    PRE_DEPLOYMENT = "pre_deployment"
    DEPLOYMENT = "deployment"
    POST_DEPLOYMENT = "post_deployment"


def substitute_version(text: str, version: str) -> str:
    # Exact token only: loosely spaced or unknown placeholders stay as ordinary text.
    return text.replace(VERSION_PLACEHOLDER, version)


def deploy_step_title(component_name: str) -> str:
    return f"Deploy {component_name}"


PIPELINE_URL_NOT_ALLOWED_MESSAGE = (
    "Only Deploy steps for Azure DevOps components take a pipeline URL."
)


def normalize_pipeline_url(raw: str) -> str:
    """A Deploy step's Azure DevOps pipeline URL: blank clears it, anything else is a link.

    Same rules as release links, so a self-hosted server on plain http is accepted.
    """
    url = raw.strip()
    return normalize_link_url(url) if url else ""
