from release_manager.services import github
from release_manager.services.secret_box import open_sealed, seal

KEY = "secret-key-for-tests-0123456789-abcdefgh"
OTHER = "another-secret-key-0123456789-abcdefgh"


def test_seal_round_trips_per_purpose() -> None:
    sealed = seal("re_example", KEY, purpose="resend-api-key")
    assert "re_example" not in sealed
    assert open_sealed(sealed, KEY, purpose="resend-api-key") == "re_example"
    # Each purpose has its own key: a value sealed for one never opens as another.
    assert open_sealed(sealed, KEY, purpose="ses-secret-access-key") is None
    assert open_sealed(sealed, OTHER, purpose="resend-api-key") is None


def test_github_tokens_still_open() -> None:
    """Tokens saved before secret_box existed must keep opening."""
    ciphertext = github.encrypt_token("github_pat_example", KEY)
    assert github.decrypt_token(ciphertext, KEY) == "github_pat_example"
    assert open_sealed(ciphertext, KEY, purpose="github-token") == "github_pat_example"
    assert open_sealed("not-a-token", KEY, purpose="github-token") is None
