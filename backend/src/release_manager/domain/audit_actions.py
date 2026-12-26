from typing import Final

AUTH_LOGIN_SUCCEEDED: Final[str] = "auth.login_succeeded"
AUTH_LOGIN_FAILED: Final[str] = "auth.login_failed"
AUTH_LOCKED_OUT: Final[str] = "auth.locked_out"
AUTH_LOGOUT: Final[str] = "auth.logout"
AUTH_PASSWORD_CHANGE_FAILED: Final[str] = "auth.password_change_failed"  # noqa: S105 (action name, not a secret)
AUTH_PASSWORD_CHANGED: Final[str] = "auth.password_changed"  # noqa: S105 (action name, not a secret)
AUTH_PASSWORD_RESET_REQUESTED: Final[str] = "auth.password_reset_requested"  # noqa: S105 (action name)
AUTH_PASSWORD_RESET_COMPLETED: Final[str] = "auth.password_reset_completed"  # noqa: S105 (action name)
EMAIL_TEST_SENT: Final[str] = "email.test_sent"

USER_CREATED: Final[str] = "user.created"
USER_UPDATED: Final[str] = "user.updated"
USER_PASSWORD_RESET: Final[str] = "user.password_reset"  # noqa: S105 (action name, not a secret)

COMPONENT_CREATED: Final[str] = "component.created"
COMPONENT_UPDATED: Final[str] = "component.updated"
DESTINATION_CREATED: Final[str] = "destination.created"
DESTINATION_UPDATED: Final[str] = "destination.updated"
# No longer written (destination ordering was removed); kept so older events still read.
DESTINATION_REORDERED: Final[str] = "destination.reordered"

TEMPLATE_STEP_CREATED: Final[str] = "template_step.created"
TEMPLATE_STEP_UPDATED: Final[str] = "template_step.updated"
TEMPLATE_STEP_REMOVED: Final[str] = "template_step.removed"
TEMPLATE_REORDERED: Final[str] = "template.reordered"

RELEASE_CREATED: Final[str] = "release.created"
RELEASE_UPDATED: Final[str] = "release.updated"
RELEASE_CANCELLED: Final[str] = "release.cancelled"
RELEASE_REOPENED: Final[str] = "release.reopened"
RELEASE_LINK_ADDED: Final[str] = "release.link_added"
RELEASE_LINK_UPDATED: Final[str] = "release.link_updated"
# Links gave way to PRs; their events stay so older history still reads.
RELEASE_LINK_REMOVED: Final[str] = "release.link_removed"
RELEASE_PULL_REQUEST_ADDED: Final[str] = "release.pull_request_added"
RELEASE_PULL_REQUEST_UPDATED: Final[str] = "release.pull_request_updated"
RELEASE_PULL_REQUEST_REMOVED: Final[str] = "release.pull_request_removed"
RELEASE_COMPONENT_ADDED: Final[str] = "release.component_added"
RELEASE_COMPONENT_REMOVED: Final[str] = "release.component_removed"
RELEASE_COMPONENT_DESTINATIONS_CHANGED: Final[str] = "release.component_destinations_changed"
RELEASE_DESTINATION_ADDED: Final[str] = "release.destination_added"
RELEASE_DESTINATION_REMOVED: Final[str] = "release.destination_removed"
RELEASE_DESTINATION_PLANNED: Final[str] = "release.destination_planned"
RELEASE_STEP_ADDED: Final[str] = "release.step_added"
RELEASE_STEP_UPDATED: Final[str] = "release.step_updated"
RELEASE_STEP_REMOVED: Final[str] = "release.step_removed"
RELEASE_STEPS_REORDERED: Final[str] = "release.steps_reordered"
RELEASE_STEP_STATUS_CHANGED: Final[str] = "release.step_status_changed"
RELEASE_MARKED_READY: Final[str] = "release.marked_ready"
RELEASE_RETURNED_TO_PLANNING: Final[str] = "release.returned_to_planning"
RELEASE_STARTED: Final[str] = "release.started"
RELEASE_COMPLETED: Final[str] = "release.completed"
GITHUB_TOKEN_SET: Final[str] = "github.token_set"  # noqa: S105 (an action name)
GITHUB_TOKEN_REMOVED: Final[str] = "github.token_removed"  # noqa: S105 (an action name)
GITHUB_SETTINGS_UPDATED: Final[str] = "github.settings_updated"
SYSTEM_APP_URL_UPDATED: Final[str] = "system.app_url_updated"
EMAIL_SETTINGS_UPDATED: Final[str] = "email.settings_updated"
RELEASE_EMAILS_UPDATED: Final[str] = "release_emails.updated"
# Written by the background merge check, with no actor.
RELEASE_PULL_REQUEST_STATUS_CHANGED: Final[str] = "release.pull_request_status_changed"
# Written by background PR detection, with no actor.
RELEASE_PULL_REQUEST_DETECTED: Final[str] = "release.pull_request_detected"
RELEASE_PULL_REQUEST_DROPPED: Final[str] = "release.pull_request_dropped"
# Written once a release email has gone out (or failed to), with no actor.
RELEASE_EMAIL_SENT: Final[str] = "release.email_sent"
