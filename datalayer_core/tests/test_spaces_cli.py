# Copyright (c) 2023-2025 Datalayer, Inc.
# Distributed under the terms of the Modified BSD License.

"""`datalayer spaces`: listing and creating spaces, with the spacer mocked."""

from __future__ import annotations

import json
import re
from types import SimpleNamespace
from typing import Any

import pytest
import requests
from typer.testing import CliRunner

from datalayer_core.cli.commands import spaces
from datalayer_core.client.client import DatalayerClient

ENV = {"COLUMNS": "160", "NO_COLOR": "1", "TERM": "dumb"}

SPACES = [
    {
        "uid": "01SPACEMAIN",
        "name_t": "Main space",
        "handle_s": "main",
        "variant_s": "default",
        "public_b": False,
        "items": [{"uid": "a"}, {"uid": "b"}],
    },
    {
        "uid": "01SPACEOPEN",
        "name_t": "Open course",
        "handle_s": "open-course",
        "variant_s": "course",
        "public_b": True,
        "items": [],
    },
]


def _plain(text: str) -> str:
    return re.sub(r"\x1b\[[0-9;]*m", "", text)


class _Client:
    """The CLI's client, answering canned spacer responses."""

    listed: dict[str, Any] = {"success": True, "spaces": SPACES}
    created: dict[str, Any] = {}
    requests: list[dict[str, Any]] = []

    def __init__(self, api_key: Any = None) -> None:
        self.api_key = api_key

    def _list_spaces(self) -> dict[str, Any]:
        return self.listed

    def _create_space(self, **kwargs: Any) -> dict[str, Any]:
        self.requests.append(kwargs)
        return self.created


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch) -> type[_Client]:
    class Client(_Client):
        requests: list[dict[str, Any]] = []

    monkeypatch.setattr(spaces, "DatalayerClient", Client)
    return Client


def test_ls_prints_a_table(client: type[_Client]) -> None:
    answer = CliRunner().invoke(spaces.app, ["ls"], env=ENV)

    assert answer.exit_code == 0, answer.stdout
    out = _plain(answer.stdout)
    for text in ("Main space", "main", "01SPACEMAIN", "default", "private"):
        assert text in out
    for text in ("Open course", "open-course", "course", "public"):
        assert text in out
    assert "Items" in out
    row = next(line for line in out.splitlines() if "Main space" in line)
    assert row.rstrip(" │").endswith("2")


def test_ls_json_prints_the_spaces(client: type[_Client]) -> None:
    answer = CliRunner().invoke(spaces.app, ["ls", "--json"], env=ENV)

    assert answer.exit_code == 0
    assert json.loads(answer.stdout) == SPACES


def test_ls_without_spaces_says_how_to_create_one(client: type[_Client]) -> None:
    client.listed = {"success": True, "spaces": []}

    answer = CliRunner().invoke(spaces.app, ["ls"], env=ENV)

    assert answer.exit_code == 0
    out = _plain(answer.stdout)
    assert "No spaces." in out
    assert "datalayer spaces create NAME" in out


def test_ls_failure_exits_1(client: type[_Client]) -> None:
    client.listed = {"success": False, "message": "Failed to request the URL"}

    answer = CliRunner().invoke(spaces.app, ["ls"], env=ENV)

    assert answer.exit_code == 1
    assert "Could not list your spaces" in _plain(answer.stdout)


def test_create_sends_the_options_and_prints_the_space(client: type[_Client]) -> None:
    client.created = {
        "success": True,
        "message": "Space created successfully.",
        "space": {"uid": "01NEWSPACE", "name": "My Research", "handle": "my-research"},
    }

    answer = CliRunner().invoke(
        spaces.app,
        [
            "create",
            "My Research",
            "--description",
            "Notes and notebooks",
            "--variant",
            "project",
            "--public",
        ],
        env=ENV,
    )

    assert answer.exit_code == 0, answer.stdout
    out = _plain(answer.stdout)
    assert "My Research" in out and "01NEWSPACE" in out
    assert client.requests == [
        {
            "handle": "my-research",
            "name": "My Research",
            "description": "Notes and notebooks",
            "variant": "project",
            "public": True,
            "organization_uid": None,
            "team_uid": None,
        }
    ]


def test_create_is_private_by_default(client: type[_Client]) -> None:
    client.created = {"success": True, "space": {"uid": "u", "name": "n"}}

    answer = CliRunner().invoke(
        spaces.app, ["create", "Lab", "--handle", "lab-2"], env=ENV
    )

    assert answer.exit_code == 0
    assert client.requests[0]["public"] is False
    assert client.requests[0]["handle"] == "lab-2"
    assert client.requests[0]["variant"] == "default"


def test_a_refused_create_is_red_and_exits_1(client: type[_Client]) -> None:
    client.created = {
        "success": False,
        "message": "A space with handle [main] already exists in this user scope.",
    }

    answer = CliRunner().invoke(spaces.app, ["create", "Main"], env=ENV)

    assert answer.exit_code == 1
    assert "already exists in this user scope" in _plain(answer.stdout)


def test_an_unknown_variant_is_refused_before_any_call(client: type[_Client]) -> None:
    answer = CliRunner().invoke(
        spaces.app, ["create", "Lab", "--variant", "workspace"], env=ENV
    )

    assert answer.exit_code != 0
    assert client.requests == []


class _Response:
    def __init__(self, payload: Any) -> None:
        self._payload = payload

    def json(self) -> Any:
        return self._payload


class _HttpClient(DatalayerClient):
    """A client whose HTTP is one canned answer."""

    urls = property(lambda self: SimpleNamespace(spacer_url="https://spacer.example"))

    def __init__(self, answer: Any) -> None:
        self.answer = answer
        self.calls: list[tuple[str, dict[str, Any]]] = []

    def _fetch(self, request: str, **kwargs: Any) -> Any:
        self.calls.append((request, kwargs))
        if isinstance(self.answer, Exception):
            raise self.answer
        return _Response(self.answer)


def test_the_mixin_posts_the_spacer_create_body() -> None:
    client = _HttpClient({"success": True, "space": {"uid": "u"}})

    assert client._create_space("lab", "Lab", "d", "project", True, "org-1")["success"]

    url, kwargs = client.calls[0]
    assert url == "https://spacer.example/api/spacer/v1/spaces"
    assert kwargs["method"] == "POST"
    assert kwargs["json"] == {
        "spaceHandle": "lab",
        "name": "Lab",
        "description": "d",
        "variant": "project",
        "public": True,
        "visibility": "public",
        "organizationId": "org-1",
    }


def test_the_mixin_returns_the_spacer_refusal_in_its_words() -> None:
    response = requests.Response()
    response.status_code = 409
    response._content = (
        b'{"success": false, "message": "A space with handle [lab] already exists."}'
    )
    error = RuntimeError("Failed to request the URL")
    error.__cause__ = requests.exceptions.HTTPError(response=response)

    answer = _HttpClient(error)._create_space("lab", "Lab")

    assert answer == {
        "success": False,
        "message": "A space with handle [lab] already exists.",
    }


def test_the_group_is_registered_at_the_root() -> None:
    from datalayer_core.cli import __main__ as cli_main

    out = _plain(CliRunner().invoke(cli_main.app, ["spaces", "--help"], env=ENV).stdout)
    assert "ls" in out and "create" in out
