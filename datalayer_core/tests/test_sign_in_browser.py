# Copyright (c) 2022-2026 Datalayer, Inc.
#
# MIT License

"""The browser sign-in checks the key the page hands back before it says it
worked, and a key that is not saved fails the sign-in."""

from typing import Any, Dict, List, Tuple

import pytest
import typer

from datalayer_core.authn import TokenStorageError
from datalayer_core.authn.server import http_server
from datalayer_core.cli.commands import authn as authn_cmd

USER = {"handle_s": "eric", "uid": "U1"}


class FakeStorage:
    location = "the system keyring (https://iam.test)"


class FakeAuth:
    def __init__(self, outcome: str) -> None:
        self.outcome = outcome
        self.storage = FakeStorage()
        self.logins: List[str] = []

    async def login(self, token: str) -> Tuple[Dict[str, Any], str]:
        self.logins.append(token)
        if self.outcome == "refused":
            raise RuntimeError("401 Invalid authentication token")
        if self.outcome == "unsaved":
            raise TokenStorageError("Could not save to the system keyring: locked")
        return USER, token


@pytest.fixture(autouse=True)
def page(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(authn_cmd, "_launch_browser", lambda port: None)
    monkeypatch.setattr(authn_cmd, "find_http_port", lambda: 45123)
    monkeypatch.setattr(
        http_server, "get_token", lambda url, port: ("eric", "page-key")
    )


def test_an_accepted_key_is_said_with_where_it_is_saved(
    capsys: pytest.CaptureFixture[str],
) -> None:
    auth = FakeAuth("ok")
    authn_cmd._authenticate_with_browser(auth, "https://iam.test")  # type: ignore[arg-type]
    out = capsys.readouterr().out
    assert auth.logins == ["page-key"]
    assert "Successfully authenticated as eric" in out
    assert "API key saved in the system keyring (https://iam.test)" in out


def test_a_refused_key_fails_the_sign_in(capsys: pytest.CaptureFixture[str]) -> None:
    with pytest.raises(typer.Exit) as exit_info:
        authn_cmd._authenticate_with_browser(FakeAuth("refused"), "https://iam.test")  # type: ignore[arg-type]
    out = capsys.readouterr().out
    assert exit_info.value.exit_code == 1
    assert "refused" in out
    assert "Successfully" not in out
    assert "saved" not in out


def test_a_key_not_saved_fails_the_sign_in(capsys: pytest.CaptureFixture[str]) -> None:
    with pytest.raises(typer.Exit) as exit_info:
        authn_cmd._authenticate_with_browser(FakeAuth("unsaved"), "https://iam.test")  # type: ignore[arg-type]
    out = capsys.readouterr().out
    assert exit_info.value.exit_code == 1
    assert "not saved" in out
    assert "Successfully" not in out
