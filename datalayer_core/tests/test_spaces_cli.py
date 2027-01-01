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
        "members": [
            {"uid": "01MEMBER", "user_uid": "01ERIC", "space_uid": "01SPACEMAIN"}
        ],
    },
    {
        "uid": "01SPACEOPEN",
        "name_t": "Open course",
        "handle_s": "open-course",
        "variant_s": "course",
        "public_b": True,
        "members": [],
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
    # A listing of spaces carries no items: `datalayer spaces items SPACE`.
    assert "Items" not in out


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
    for command in ("ls", "create", "share", "new", "items"):
        assert command in out


# --- share, new, items, ls --shared -----------------------------------------

SPACE_UID = "01MAA3SPACE0000000000000AB"
TEAM_UID = "01MAA38Z127M2M39DFQC9D0AA1"
OTHER_TEAM_UID = "01MAA39HXS562T7WYP5NTD4Y8D"
ORG_UID = "01MAA3ZRG00000000000000ZRG"
USER_UID = "01MAA3VSER0000000000000VSR"

MEMBERSHIPS = {
    "success": True,
    "profile": {"uid": "01ME", "handle_s": "eric"},
    "memberships": [
        {"type": "organization", "uid": ORG_UID, "handle": "pharmacie-bayart"},
        {
            "type": "team",
            "uid": TEAM_UID,
            "handle": "pharmacie-bayart-elouges",
            "organization_uid": ORG_UID,
        },
    ],
}


def _access(**levels: dict[str, list[str]]) -> dict[str, Any]:
    """A space's access lists, as the spacer answers them."""
    return {
        level: {
            "userUids": [],
            "teamUids": [],
            "organizationUids": [],
            "agentUids": [],
            **levels.get(level, {}),
        }
        for level in ("view", "update", "execute")
    }


class _Spacer:
    """The CLI's client over one space, recording every service call."""

    def __init__(self, api_key: Any = None) -> None:
        self.api_key = api_key

    calls: list[tuple[Any, ...]] = []
    memberships: dict[str, Any] = MEMBERSHIPS
    by_handle: dict[str, Any] = {"success": True, "space": {"uid": SPACE_UID}}
    sharing: dict[str, Any] = {}
    shared: dict[str, Any] = {}
    items: dict[str, Any] = {}
    created: dict[str, Any] = {}
    profiles: dict[str, Any] = {}
    share_refusal: Any = None

    def _get_memberships(self) -> dict[str, Any]:
        self.calls.append(("memberships",))
        return self.memberships

    def _get_public_profile(self, handle: str) -> dict[str, Any]:
        self.calls.append(("profile", handle))
        return {"success": True, "profile": self.profiles.get(handle)}

    def _get_space_by_handle(self, account: str, handle: str) -> dict[str, Any]:
        self.calls.append(("space", account, handle))
        return self.by_handle

    def _space_sharing(self, space_uid: str) -> dict[str, Any]:
        self.calls.append(("sharing", space_uid))
        return self.sharing

    def _share_space(self, space_uid: str, access: dict[str, Any]) -> dict[str, Any]:
        self.calls.append(("share", space_uid, access))
        if self.share_refusal is not None:
            return self.share_refusal
        merged = _access()
        current = (self.sharing.get("sharing") or {}).get("access") or {}
        for level in merged:
            merged[level] = {**merged[level], **current.get(level, {}), **access[level]}
        return {"success": True, "sharing": {"access": merged}}

    def _list_space_items(self, space_uid: str) -> dict[str, Any]:
        self.calls.append(("items", space_uid))
        return self.items

    def _list_shared_with_me(self) -> dict[str, Any]:
        self.calls.append(("shared",))
        return self.shared

    def _create_space_artifact(
        self, kind: str, space_uid: str, name: str, description: str
    ) -> dict[str, Any]:
        self.calls.append(("new", kind, space_uid, name, description))
        return self.created


@pytest.fixture
def spacer(monkeypatch: pytest.MonkeyPatch) -> type[_Spacer]:
    class Spacer(_Spacer):
        calls: list[tuple[Any, ...]] = []
        sharing = {"success": True, "sharing": {"access": _access()}}

    monkeypatch.setattr(spaces, "DatalayerClient", Spacer)
    return Spacer


def _run(*args: str) -> Any:
    return CliRunner().invoke(spaces.app, list(args), env=ENV)


def test_share_by_uids_reads_then_writes_the_team_at_the_level(
    spacer: type[_Spacer],
) -> None:
    answer = _run("share", SPACE_UID, "--team", TEAM_UID, "--level", "update")

    assert answer.exit_code == 0, answer.stdout
    # Two calls: nothing to look up when everything is named by uid.
    assert spacer.calls == [
        ("sharing", SPACE_UID),
        (
            "share",
            SPACE_UID,
            {
                "view": {"teamUids": []},
                "update": {"teamUids": [TEAM_UID]},
                "execute": {"teamUids": []},
            },
        ),
    ]
    out = _plain(answer.stdout)
    assert TEAM_UID in out and "update" in out and "Can edit" in out


def test_share_resolves_the_handles_with_one_memberships_read(
    spacer: type[_Spacer],
) -> None:
    answer = _run(
        "share",
        "pharmacie-bayart-elouges",
        "--team",
        "pharmacie-bayart-elouges",
        "--organization",
        "@pharmacie-bayart",
        "--level",
        "view",
    )

    assert answer.exit_code == 0, answer.stdout
    assert [call[0] for call in spacer.calls] == [
        "memberships",
        "space",
        "sharing",
        "share",
    ]
    # A bare handle is a space of the caller's own account.
    assert spacer.calls[1] == ("space", "eric", "pharmacie-bayart-elouges")
    assert spacer.calls[3][2]["view"] == {
        "organizationUids": [ORG_UID],
        "teamUids": [TEAM_UID],
    }


def test_share_moves_somebody_named_at_another_level(spacer: type[_Spacer]) -> None:
    spacer.sharing = {
        "success": True,
        "sharing": {
            "access": _access(
                view={"teamUids": [TEAM_UID, OTHER_TEAM_UID], "userUids": [USER_UID]}
            )
        },
    }

    answer = _run("share", SPACE_UID, "-t", TEAM_UID, "-l", "execute")

    assert answer.exit_code == 0, answer.stdout
    # The other team stays where it is; the people's list is not sent at all.
    assert spacer.calls[1][2] == {
        "view": {"teamUids": [OTHER_TEAM_UID]},
        "update": {"teamUids": []},
        "execute": {"teamUids": [TEAM_UID]},
    }


def test_share_a_person_by_handle_asks_who_they_are(spacer: type[_Spacer]) -> None:
    spacer.profiles = {"jo": {"uid": USER_UID, "handle": "jo"}}

    answer = _run("share", SPACE_UID, "--user", "@jo", "--level", "view")

    assert answer.exit_code == 0, answer.stdout
    assert spacer.calls[0] == ("profile", "jo")
    assert spacer.calls[2][2]["view"] == {"userUids": [USER_UID]}


def test_share_nobody_by_that_handle_changes_nothing(spacer: type[_Spacer]) -> None:
    answer = _run("share", SPACE_UID, "--user", "ghost", "--level", "view")

    assert answer.exit_code == 1
    assert "Nobody on Datalayer has the handle 'ghost'" in _plain(answer.stdout)
    assert spacer.calls == [("profile", "ghost")]


def test_share_remove_takes_them_off_every_level(spacer: type[_Spacer]) -> None:
    spacer.sharing = {
        "success": True,
        "sharing": {"access": _access(update={"teamUids": [TEAM_UID]})},
    }

    answer = _run("share", SPACE_UID, "--team", TEAM_UID, "--remove")

    assert answer.exit_code == 0, answer.stdout
    assert spacer.calls[1][2] == {
        "view": {"teamUids": []},
        "update": {"teamUids": []},
        "execute": {"teamUids": []},
    }
    assert "shared with nobody" in _plain(answer.stdout)


def test_share_remove_of_somebody_not_in_it_is_refused(spacer: type[_Spacer]) -> None:
    answer = _run("share", SPACE_UID, "--team", TEAM_UID, "--remove")

    assert answer.exit_code == 1
    assert f"not shared with the team {TEAM_UID}" in _plain(answer.stdout)
    assert [call[0] for call in spacer.calls] == ["sharing"]


def test_share_show_reads_and_changes_nothing(spacer: type[_Spacer]) -> None:
    spacer.sharing = {
        "success": True,
        "sharing": {
            "access": _access(
                update={"teamUids": [TEAM_UID]}, view={"userUids": [USER_UID]}
            )
        },
    }

    answer = _run("share", SPACE_UID, "--show", "--json")

    assert answer.exit_code == 0, answer.stdout
    assert spacer.calls == [("sharing", SPACE_UID)]
    said = json.loads(answer.stdout)
    assert said["space_uid"] == SPACE_UID
    assert said["access"]["update"]["teamUids"] == [TEAM_UID]


@pytest.mark.parametrize(
    ("args", "sentence"),
    [
        (["--show", "--team", TEAM_UID], "--show changes nothing"),
        (["--remove"], "Say who it is shared with no more"),
        (["--team", TEAM_UID], "--level view, update or execute"),
        (["--team", TEAM_UID, "--remove", "--level", "view"], "without --level"),
        (["--level", "view"], "Say who it is shared with"),
    ],
)
def test_share_refuses_what_does_not_add_up_before_any_call(
    spacer: type[_Spacer], args: list[str], sentence: str
) -> None:
    answer = _run("share", SPACE_UID, *args)

    assert answer.exit_code == 1
    assert sentence in _plain(answer.stdout)
    assert spacer.calls == []


def test_share_knows_three_levels_only(spacer: type[_Spacer]) -> None:
    answer = _run("share", SPACE_UID, "--team", TEAM_UID, "--level", "write")

    assert answer.exit_code != 0
    assert spacer.calls == []


def test_share_with_a_team_handle_that_is_not_yours_is_refused(
    spacer: type[_Spacer],
) -> None:
    answer = _run("share", SPACE_UID, "--team", "nobody-knows", "--level", "view")

    assert answer.exit_code == 1
    out = _plain(answer.stdout)
    assert "not a member of a team with the handle 'nobody-knows'" in out
    assert "pharmacie-bayart-elouges" in out and "by its uid" in out
    assert spacer.calls == [("memberships",)]


def test_share_with_a_team_uid_the_spacer_does_not_know_says_so(
    spacer: type[_Spacer],
) -> None:
    spacer.share_refusal = {
        "success": False,
        "message": f"Unknown team uid [{OTHER_TEAM_UID}] in sharing payload.",
        "status": 400,
    }

    answer = _run("share", SPACE_UID, "--team", OTHER_TEAM_UID, "--level", "update")

    assert answer.exit_code == 1
    assert f"Unknown team uid [{OTHER_TEAM_UID}]" in _plain(answer.stdout)


def test_share_of_a_space_that_is_not_yours_is_refused(spacer: type[_Spacer]) -> None:
    spacer.sharing = {
        "success": False,
        "message": "Not authorized to manage space sharing.",
        "sharing": None,
    }

    answer = _run("share", SPACE_UID, "--team", TEAM_UID, "--level", "update")

    assert answer.exit_code == 1
    assert "Only the owner of the space" in _plain(answer.stdout)
    assert [call[0] for call in spacer.calls] == ["sharing"]


def test_a_space_named_account_slash_handle_is_one_lookup(
    spacer: type[_Spacer],
) -> None:
    spacer.items = {"success": True, "items": []}

    answer = _run("items", "eric/pharmacie-bayart-elouges")

    assert answer.exit_code == 0, answer.stdout
    assert spacer.calls == [
        ("space", "eric", "pharmacie-bayart-elouges"),
        ("items", SPACE_UID),
    ]


def test_a_space_handle_nobody_may_open_is_refused(spacer: type[_Spacer]) -> None:
    spacer.by_handle = {"success": True, "space": None}

    answer = _run("items", "elsewhere")

    assert answer.exit_code == 1
    assert "There is no space 'elsewhere' of eric that you may open" in _plain(
        answer.stdout
    )


def test_a_space_named_with_too_many_slashes_is_refused(spacer: type[_Spacer]) -> None:
    answer = _run("items", "a/b/c")

    assert answer.exit_code == 1
    assert spacer.calls == []


def test_items_lists_kind_name_and_uid(spacer: type[_Spacer]) -> None:
    spacer.items = {
        "success": True,
        "items": [
            {"uid": "01NB", "type_s": "notebook", "name_t": "Stock"},
            {"uid": "01DOC", "type_s": "document", "name_t": "Procedures"},
            {"uid": "01SHEET", "type_s": "spreadsheet", "name_t": "Orders"},
            {"uid": "01DECK", "type_s": "deck", "name_t": "Briefing"},
        ],
    }

    answer = _run("items", SPACE_UID)

    assert answer.exit_code == 0, answer.stdout
    # One call for a uid, whatever the number of items.
    assert spacer.calls == [("items", SPACE_UID)]
    out = _plain(answer.stdout)
    for kind, name, uid in (
        ("notebook", "Stock", "01NB"),
        ("document", "Procedures", "01DOC"),
        ("spreadsheet", "Orders", "01SHEET"),
        ("deck", "Briefing", "01DECK"),
    ):
        row = next(line for line in out.splitlines() if uid in line)
        assert kind in row and name in row


def test_items_json_and_an_empty_space(spacer: type[_Spacer]) -> None:
    spacer.items = {"success": True, "items": [{"uid": "01NB", "type_s": "notebook"}]}
    assert json.loads(_run("items", SPACE_UID, "--json").stdout) == [
        {"uid": "01NB", "type_s": "notebook"}
    ]

    spacer.items = {"success": True, "items": []}
    out = _plain(_run("items", SPACE_UID).stdout)
    assert "No items" in out and "datalayer spaces new" in out


def test_items_failure_exits_1(spacer: type[_Spacer]) -> None:
    spacer.items = {"success": False, "message": "Failed to request the URL"}

    answer = _run("items", SPACE_UID)

    assert answer.exit_code == 1
    assert "Could not list the items" in _plain(answer.stdout)


@pytest.mark.parametrize(
    "kind", ["notebook", "document", "spreadsheet", "deck", "board"]
)
def test_new_creates_each_kind_in_the_space(spacer: type[_Spacer], kind: str) -> None:
    spacer.created = {"success": True, "artifact": {"uid": "01NEW"}}

    answer = _run("new", kind, "Stock", "--space", SPACE_UID, "--description", "d")

    assert answer.exit_code == 0, answer.stdout
    assert spacer.calls == [("new", kind, SPACE_UID, "Stock", "d")]
    out = _plain(answer.stdout)
    assert f"The {kind} 'Stock' is created" in out and "01NEW" in out


def test_new_in_a_space_by_handle_looks_it_up_once(spacer: type[_Spacer]) -> None:
    spacer.created = {"success": True, "artifact": {"uid": "01NEW"}}

    answer = _run("new", "deck", "Briefing", "-s", "pharmacie-bayart-elouges", "--json")

    assert answer.exit_code == 0, answer.stdout
    assert [call[0] for call in spacer.calls] == ["memberships", "space", "new"]
    assert json.loads(answer.stdout) == {
        "kind": "deck",
        "name": "Briefing",
        "space_uid": SPACE_UID,
        "uid": "01NEW",
    }


def test_new_refused_by_the_spacer_is_red_and_exits_1(spacer: type[_Spacer]) -> None:
    spacer.created = {
        "success": False,
        "message": "Not authorized to create a notebook in this space.",
        "status": 403,
    }

    answer = _run("new", "notebook", "Stock", "--space", SPACE_UID)

    assert answer.exit_code == 1
    assert "Not authorized to create a notebook in this space" in _plain(answer.stdout)


def test_new_knows_four_kinds_and_needs_a_space(spacer: type[_Spacer]) -> None:
    assert _run("new", "cell", "Stock", "--space", SPACE_UID).exit_code != 0
    assert _run("new", "notebook", "Stock").exit_code != 0
    assert _run("new", "notebook", "  ", "--space", SPACE_UID).exit_code == 1
    assert spacer.calls == []


SHARED = {
    "success": True,
    "spaces": [
        {
            "uid": SPACE_UID,
            "name": "Pharmacie Bayart Elouges",
            "handle": "pharmacie-bayart-elouges",
            "accountHandle": "eric",
            "role": "update",
            "via": "team",
        }
    ],
    "items": [
        {
            "uid": "01NB",
            "type": "notebook",
            "name": "Stock",
            "spaceHandle": "pharmacie-bayart-elouges",
            "role": "update",
            "via": "space",
        }
    ],
    "counts": {"notebook": 1, "document": 0, "deck": 0, "spreadsheet": 0, "space": 1},
    "nextCursor": None,
}


def test_ls_shared_lists_the_spaces_and_their_items_in_one_call(
    spacer: type[_Spacer],
) -> None:
    spacer.shared = SHARED

    answer = _run("ls", "--shared")

    assert answer.exit_code == 0, answer.stdout
    assert spacer.calls == [("shared",)]
    out = _plain(answer.stdout)
    space = next(line for line in out.splitlines() if SPACE_UID in line)
    assert "pharmacie-bayart-elouges" in space and "update" in space and "team" in space
    item = next(line for line in out.splitlines() if "01NB" in line)
    assert "notebook" in item and "Stock" in item and "space" in item


def test_ls_shared_json_and_nothing_shared(spacer: type[_Spacer]) -> None:
    spacer.shared = SHARED
    said = json.loads(_run("ls", "--shared", "--json").stdout)
    assert said["spaces"] == SHARED["spaces"] and said["items"] == SHARED["items"]

    spacer.shared = {"success": True, "spaces": [], "items": [], "nextCursor": None}
    assert "Nothing is shared with you" in _plain(_run("ls", "--shared").stdout)


def test_ls_shared_failure_exits_1(spacer: type[_Spacer]) -> None:
    spacer.shared = {"success": False, "message": "status=401"}

    answer = _run("ls", "--shared")

    assert answer.exit_code == 1
    assert "Could not list what is shared with you" in _plain(answer.stdout)


class _Routes(_HttpClient):
    """A client with both services' addresses."""

    urls = property(
        lambda self: SimpleNamespace(
            spacer_url="https://spacer.example", iam_url="https://iam.example"
        )
    )


def test_the_mixin_reads_and_writes_a_space_sharing() -> None:
    client = _Routes({"success": True, "sharing": {"access": {}}})

    client._space_sharing(SPACE_UID)
    client._share_space(SPACE_UID, {"update": {"teamUids": [TEAM_UID]}})

    (read_url, read), (write_url, write) = client.calls
    assert (
        read_url == f"https://spacer.example/api/spacer/v1/spaces/{SPACE_UID}/sharing"
    )
    assert read["method"] == "GET"
    assert write_url == read_url and write["method"] == "PUT"
    assert write["json"] == {"access": {"update": {"teamUids": [TEAM_UID]}}}


def test_the_mixin_looks_a_space_up_lists_its_items_and_what_is_shared() -> None:
    client = _Routes({"success": True})

    client._get_space_by_handle("eric", "my space")
    client._list_space_items(SPACE_UID)
    client._list_shared_with_me()
    client._get_memberships()
    client._get_public_profile("jo")

    assert [(url, kwargs.get("params")) for url, kwargs in client.calls] == [
        (
            "https://spacer.example/api/spacer/v1/layouts/accounts/eric/spaces/my%20space",
            None,
        ),
        (f"https://spacer.example/api/spacer/v1/spaces/{SPACE_UID}/items", None),
        ("https://spacer.example/api/spacer/v1/sharing/shared-with-me", {"limit": 200}),
        ("https://iam.example/api/iam/v1/memberships", None),
        ("https://iam.example/api/iam/v1/users/public/jo", None),
    ]


@pytest.mark.parametrize(
    ("kind", "route", "type_field", "answer_key"),
    [
        ("notebook", "notebooks", "notebookType", "notebook"),
        ("document", "lexicals", "documentType", "document"),
        ("deck", "decks", "deckType", "deck"),
        ("board", "boards", "boardType", "board"),
    ],
)
def test_the_mixin_creates_an_artifact_the_spacer_starts(
    kind: str, route: str, type_field: str, answer_key: str
) -> None:
    client = _Routes({"success": True, answer_key: {"uid": "01NEW"}})

    answer = client._create_space_artifact(kind, SPACE_UID, "Stock", "d")

    assert answer["success"] and answer["artifact"] == {"uid": "01NEW"}
    url, kwargs = client.calls[0]
    assert url == f"https://spacer.example/api/spacer/v1/{route}"
    assert kwargs["method"] == "POST"
    # A multipart form with no file: the spacer gives the starter content.
    assert kwargs["files"] == {
        "name": (None, "Stock"),
        "description": (None, "d"),
        "spaceId": (None, SPACE_UID),
        type_field: (None, kind),
    }


def test_the_mixin_creates_a_spreadsheet_from_the_starter_workbook() -> None:
    client = _Routes({"success": True, "document": {"uid": "01SHEET"}})

    answer = client._create_space_artifact("spreadsheet", SPACE_UID, "Orders")

    assert answer["artifact"] == {"uid": "01SHEET"}
    url, kwargs = client.calls[0]
    assert url == "https://spacer.example/api/spacer/v1/lexicals"
    assert kwargs["files"]["documentType"] == (None, "spreadsheet")
    filename, content, content_type = kwargs["files"]["file"]
    assert filename == "Orders.cells.json" and content_type == "application/json"
    workbook = json.loads(content)
    assert workbook["version"] == 1
    rows = workbook["sheets"][0]["rows"]
    assert rows["0"]["cells"]["0"] == {"v": "Orders"}
    assert rows["5"]["cells"]["3"] == {"f": "SUM(D4:D5)"}


def test_the_mixin_says_a_refusal_in_the_services_words() -> None:
    response = requests.Response()
    response.status_code = 404
    response._content = b'{"detail": "Space not found."}'
    error = RuntimeError("Failed to request the URL")
    error.__cause__ = requests.exceptions.HTTPError(response=response)

    assert _Routes(error)._space_sharing(SPACE_UID) == {
        "success": False,
        "message": "Space not found.",
        "status": 404,
    }


def test_the_notebooks_across_spaces_are_two_requests_whatever_the_spaces() -> None:
    class Client(_Routes):
        def _fetch(self, request: str, **kwargs: Any) -> Any:
            self.calls.append((request, kwargs))
            if request.endswith("/spaces/items/types/notebook"):
                return _Response(
                    {
                        "success": True,
                        "items": [
                            {
                                "uid": "01NB",
                                "name_t": "Analysis",
                                "type_s": "notebook",
                                "space_uid": "01SPACEOPEN",
                            }
                        ],
                    }
                )
            return _Response({"success": True, "spaces": SPACES})

    client = Client(None)

    notebooks = client.list_notebooks()

    assert [url for url, _ in client.calls] == [
        "https://spacer.example/api/spacer/v1/spaces/items/types/notebook",
        "https://spacer.example/api/spacer/v1/spaces/users/me",
    ]
    assert [(n.uid, n.space_uid, n.space_name) for n in notebooks] == [
        ("01NB", "01SPACEOPEN", "Open course")
    ]
    # A space is named by its uid and carries no items.
    assert [space.uid for space in client.list_spaces()] == [
        "01SPACEMAIN",
        "01SPACEOPEN",
    ]
