from collections.abc import Mapping
from enum import StrEnum
from types import MappingProxyType


class Role(StrEnum):
    ADMIN = "admin"
    RELEASE_ADMIN = "release_admin"
    CONTRIBUTOR = "contributor"
    READER = "reader"


class Permission(StrEnum):
    MANAGE_USERS = "manage_users"
    MANAGE_CATALOGUE = "manage_catalogue"
    MANAGE_TEMPLATE = "manage_template"
    MANAGE_RELEASES = "manage_releases"
    REOPEN_RELEASES = "reopen_releases"
    ADD_RELEASE_COMPONENTS = "add_release_components"
    EDIT_ANY_RELEASE_COMPONENT = "edit_any_release_component"
    UPDATE_STEPS = "update_steps"
    VIEW = "view"
    # The audit trail is Administrator-only: it shows every sign-in and account change.
    VIEW_AUDIT = "view_audit"
    # System settings show how the app is configured and can send email: Administrator-only.
    MANAGE_SYSTEM = "manage_system"


# Roles are fixed in code (no runtime editing), so the matrix is read-only to prevent
# accidental mutation from elsewhere in the process.
ROLE_PERMISSIONS: Mapping[Role, frozenset[Permission]] = MappingProxyType(
    {
        Role.ADMIN: frozenset(Permission),
        Role.RELEASE_ADMIN: frozenset(
            {
                # The runbook template is Administrator-only (user decision, 2026-12-03).
                Permission.MANAGE_RELEASES,
                Permission.ADD_RELEASE_COMPONENTS,
                Permission.EDIT_ANY_RELEASE_COMPONENT,
                Permission.UPDATE_STEPS,
                Permission.VIEW,
            }
        ),
        Role.CONTRIBUTOR: frozenset(
            {
                Permission.ADD_RELEASE_COMPONENTS,
                Permission.UPDATE_STEPS,
                Permission.VIEW,
            }
        ),
        Role.READER: frozenset({Permission.VIEW}),
    }
)


def has_permission(role: Role, perm: Permission) -> bool:
    return perm in ROLE_PERMISSIONS[role]
