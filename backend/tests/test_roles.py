import pytest

from release_manager.domain.roles import ROLE_PERMISSIONS, Permission, Role, has_permission

A, RA, C, R = Role.ADMIN, Role.RELEASE_ADMIN, Role.CONTRIBUTOR, Role.READER

# Spec §2 permission matrix: the set of roles granted each permission.
MATRIX: dict[Permission, frozenset[Role]] = {
    Permission.MANAGE_USERS: frozenset({A}),
    Permission.MANAGE_CATALOGUE: frozenset({A}),
    Permission.MANAGE_TEMPLATE: frozenset({A}),
    Permission.MANAGE_RELEASES: frozenset({A, RA}),
    Permission.REOPEN_RELEASES: frozenset({A}),
    Permission.ADD_RELEASE_COMPONENTS: frozenset({A, RA, C}),
    Permission.EDIT_ANY_RELEASE_COMPONENT: frozenset({A, RA}),
    Permission.UPDATE_STEPS: frozenset({A, RA, C}),
    Permission.VIEW: frozenset({A, RA, C, R}),
    Permission.VIEW_AUDIT: frozenset({A}),
    Permission.MANAGE_SYSTEM: frozenset({A}),
}


def test_permission_values_are_lower_snake_case() -> None:
    assert {p.value for p in Permission} == {p.name.lower() for p in Permission}


def test_role_values() -> None:
    assert [r.value for r in Role] == ["admin", "release_admin", "contributor", "reader"]


def test_role_permissions_is_immutable() -> None:
    assert isinstance(ROLE_PERMISSIONS[A], frozenset)
    with pytest.raises(TypeError):
        ROLE_PERMISSIONS[A] = frozenset()  # type: ignore[index]


@pytest.mark.parametrize(("role", "perm"), [(r, p) for r in Role for p in Permission])
def test_permission_matrix(role: Role, perm: Permission) -> None:
    assert has_permission(role, perm) is (role in MATRIX[perm])
