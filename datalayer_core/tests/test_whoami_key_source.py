# Copyright (c) 2022-2026 Datalayer, Inc.
#
# MIT License

"""``whoami`` says which key answered, and never stores a key it was given."""

from typing import Any, Callable, Dict, List, Optional, Tuple

import pytest
import typer
from click.testing import Result
from typer.testing import CliRunner

from datalayer_core.cli.commands import authn as authn_cmd

#: The `run` fixture: the whoami command, invoked with arguments and an environment.
Run = Callable[..., Result]

USER = {"handle_s": "eric", "uid": "U1", "roles_ss": ["platform_member"]}


class FakeStorage:
    location = "the system keyring (https://iam.test)"


class FakeAuth:
    """An AuthenticationManager with a stored key, recording what it is asked."""

    stored: Optional[str] = "stored-key"
    logins: List[str] = []
    stores: List[str] = []
    refuse: bool = False

    def __init__(self, url: str) -> None:
        self.current_token: Optional[str] = None
        self.storage = FakeStorage()

    async def login(
        self, token: str, no_store: bool = False
    ) -> Tuple[Dict[str, Any], str]:
        FakeAuth.logins.append(token)
        if FakeAuth.refuse:
            raise RuntimeError("401")
        return USER, token

    async def whoami(self) -> Optional[Dict[str, Any]]:
        return USER if FakeAuth.stored else None

    def get_stored_token(self) -> Optional[str]:
        return FakeAuth.stored

    def store_token(self, token: str) -> None:
        FakeAuth.stores.append(token)


@pytest.fixture
def run(monkeypatch: pytest.MonkeyPatch) -> Run:
    FakeAuth.stored, FakeAuth.logins, FakeAuth.stores, FakeAuth.refuse = (
        "stored-key",
        [],
        [],
        False,
    )
    monkeypatch.setattr(authn_cmd, "AuthenticationManager", FakeAuth)
    for name in (
        "DATALAYER_API_KEY",
        "TEST_DATALAYER_API_KEY",
        "DATALAYER_EXTERNAL_TOKEN",
    ):
        monkeypatch.delenv(name, raising=False)
    app = typer.Typer()
    app.command()(authn_cmd.whoami)

    def invoke(*args: str, env: Optional[Dict[str, str]] = None) -> Result:
        return CliRunner().invoke(
            app, list(args), env={"COLUMNS": "200", **(env or {})}
        )

    return invoke


def test_the_sign_in_key(run: Run) -> None:
    result = run()
    assert result.exit_code == 0, result.output
    assert "🔑 Key: from your sign-in" in result.output
    assert "not used" not in result.output


def test_the_environment_key_is_said_and_never_stored(run: Run) -> None:
    result = run(env={"DATALAYER_API_KEY": "env-key"})
    assert result.exit_code == 0, result.output
    assert (
        "🔑 Key: from the DATALAYER_API_KEY environment variable "
        "(your sign-in's key is not used)" in result.output
    )
    assert FakeAuth.logins == ["env-key"]
    assert FakeAuth.stores == []


def test_the_option_wins_over_the_environment(run: Run) -> None:
    result = run("--api-key", "flag-key", env={"DATALAYER_API_KEY": "env-key"})
    assert "🔑 Key: from the --api-key option" in result.output
    assert FakeAuth.logins == ["flag-key"]


def test_a_refused_given_key_does_not_fall_back_to_the_sign_in(run: Run) -> None:
    FakeAuth.refuse = True
    result = run(env={"DATALAYER_API_KEY": "bad-key"})
    assert result.exit_code == 1
    assert (
        "The API key from the DATALAYER_API_KEY environment variable was refused."
        in result.output
    )
    assert "User:" not in result.output
    assert "Failed to get user info" not in result.output


def test_the_test_key_is_said_by_its_name(run: Run) -> None:
    result = run(env={"TEST_DATALAYER_API_KEY": "test-key"})
    assert result.exit_code == 0, result.output
    assert (
        "🔑 Key: from the TEST_DATALAYER_API_KEY environment variable" in result.output
    )
    assert FakeAuth.logins == ["test-key"]


def test_no_key_anywhere_says_so_and_where_it_looked(run: Run) -> None:
    FakeAuth.stored = None
    result = run()
    assert result.exit_code == 1
    assert "Not authenticated" in result.output
    assert "no sign-in kept in the system keyring (https://iam.test)" in result.output
    assert FakeAuth.logins == []


def test_a_refused_stored_sign_in_is_said_as_refused(run: Run) -> None:
    FakeAuth.refuse = True
    result = run()
    assert result.exit_code == 1
    assert "Your stored sign-in (in the system keyring (https://iam.test))" in (
        result.output
    )
    assert "was refused" in result.output
    assert "datalayer sign in" in result.output
    assert FakeAuth.logins == ["stored-key"]
    assert FakeAuth.stores == []


def test_the_connected_accounts_are_sorted_by_provider(
    run: Run, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setitem(
        USER,
        "iam_providers",
        [
            {"iam_provider_name_s": name, "linked_account_id_s": f"id-{name}"}
            for name in ("linkedin", "github", "google", "bluesky", "x", "github")
        ],
    )
    result = run("--details")
    assert result.exit_code == 0, result.output
    lines = [
        line.strip()
        for line in result.output.splitlines()
        if "🔗 " in line and ": ID " in line
    ]
    assert lines == [
        "🔗 Bluesky: ID id-bluesky",
        "🔗 Github: ID id-github",
        "🔗 Google: ID id-google",
        "🔗 Linkedin: ID id-linkedin",
        "🔗 X: ID id-x",
    ]


def test_the_details_leave_the_urls_to_config(run: Run) -> None:
    """`datalayer config` shows the service URLs; `whoami --details` does not."""
    result = run("--details")
    assert result.exit_code == 0, result.output
    assert "DATALAYER_" not in result.output
    assert "Defined URLs" not in result.output


def test_the_emoji_is_shown_when_set(run: Run, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        FakeAuth,
        "login",
        lambda self, token, no_store=False: _answer({**USER, "emoji_s": "🚀"}, token),
    )
    result = run()
    assert result.exit_code == 0, result.output
    assert "Emoji: 🚀" in result.output


def test_no_emoji_line_when_unset(run: Run) -> None:
    result = run()
    assert result.exit_code == 0, result.output
    assert "Emoji:" not in result.output


async def _answer(user: Dict[str, Any], token: str) -> Tuple[Dict[str, Any], str]:
    return user, token
