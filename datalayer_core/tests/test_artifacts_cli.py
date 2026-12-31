# Copyright (c) 2023-2025 Datalayer, Inc.
# Distributed under the terms of the Modified BSD License.

"""`datalayer artifacts`: the artifacts of a space, with the spacer mocked."""

from __future__ import annotations

import json
import re
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from typer.testing import CliRunner

from datalayer_core.cli.commands import artifacts
from datalayer_core.client.client import DatalayerClient
from datalayer_core.mixins.spaces import SpaceArtifactsMixin, SpacesListMixin

ENV = {"COLUMNS": "200", "NO_COLOR": "1", "TERM": "dumb"}

NOW = datetime(2026, 6, 10, 12, 0, tzinfo=timezone.utc)
SPACE = "01KSPACE0000000000000000AA"


def _item(uid: str, type_s: str, name: str, modified: str) -> dict[str, Any]:
    return {
        "uid": uid,
        "type_s": type_s,
        "name_t": name,
        "description_t": f"About {name}",
        "creation_ts_dt": "2026-01-01T00:00:00Z",
        "last_update_ts_dt": modified,
    }


DECK = _item("01DECK", "deck", "Quarterly", "2026-06-10T08:00:00Z")
DOC = _item("01DOC", "document", "Report", "2026-06-09T08:00:00Z")
SHEET = _item("01SHEET", "spreadsheet", "Budget", "2026-06-05T08:00:00Z")
NOTEBOOK = _item("01NB", "notebook", "Analysis", "2026-05-01T08:00:00Z")
CELL = _item("01CELL", "cell", "A cell", "2026-04-01T08:00:00Z")


def _plain(text: str) -> str:
    return re.sub(r"\x1b\[[0-9;]*m", "", text)


class _Client:
    """The CLI's client, answering canned spacer responses."""

    pages: list[list[dict[str, Any]]] = []
    records: dict[str, dict[str, Any]] = {}
    contents: dict[str, str] = {}
    calls: list[tuple[Any, ...]] = []
    deleted: list[str] = []
    refuse_delete: set[str] = set()
    in_flight = 0
    most_in_flight = 0
    lock = threading.Lock()

    def __init__(self, api_key: Any = None) -> None:
        self.api_key = api_key

    def _get_memberships(self) -> dict[str, Any]:
        return {"success": True, "profile": {"handle_s": "eric"}, "memberships": []}

    def _get_space_by_handle(self, account: str, handle: str) -> dict[str, Any]:
        self.calls.append(("space", account, handle))
        if (account, handle) == ("eric", "benchmarks"):
            return {"success": True, "space": {"uid": SPACE}}
        return {"success": True, "space": None}

    def _list_space_items_page(
        self, space_uid: str, limit: int = 200, cursor: str | None = None
    ) -> dict[str, Any]:
        self.calls.append(("page", space_uid, limit, cursor))
        index = int(cursor or 0)
        page = self.pages[index]
        return {
            "success": True,
            "items": page,
            "next_cursor": str(index + 1) if index + 1 < len(self.pages) else None,
        }

    def _get_space_item(self, uid: str) -> dict[str, Any]:
        self.calls.append(("item", uid))
        if uid in self.records:
            return {"success": True, "item": dict(self.records[uid])}
        return {"success": False, "message": "Item not found."}

    def _get_artifact(self, kind: str, uid: str) -> dict[str, Any]:
        self.calls.append(("artifact", kind, uid))
        return {
            "success": True,
            "artifact": {**self.records[uid], "model_s": self.contents[uid]},
        }

    def _create_space_artifact(self, *args: Any, **kwargs: Any) -> dict[str, Any]:
        self.calls.append(("create", args, kwargs))
        return {"success": True, "artifact": {"uid": "01CREATED"}}

    def _update_artifact(self, *args: Any) -> dict[str, Any]:
        self.calls.append(("update", *args))
        return {"success": True}

    def _update_artifact_content(self, *args: Any) -> dict[str, Any]:
        self.calls.append(("content", *args))
        return {"success": True}

    def _delete_space_item(self, uid: str) -> dict[str, Any]:
        with self.lock:
            type(self).in_flight += 1
            type(self).most_in_flight = max(self.most_in_flight, self.in_flight)
        time.sleep(0.02)
        with self.lock:
            type(self).in_flight -= 1
            self.deleted.append(uid)
        if uid in self.refuse_delete:
            return {"success": False, "message": "Not authorized to update this item."}
        return {"success": True}


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch) -> type[_Client]:
    class Client(_Client):
        pages = [[DECK, DOC], [SHEET, CELL, NOTEBOOK]]
        records = {i["uid"]: i for i in (DECK, DOC, SHEET, NOTEBOOK, CELL)}
        contents = {
            "01DECK": "deck:\n  title: Q\nslides: []\n",
            "01NB": '{"cells": []}',
        }
        calls: list[tuple[Any, ...]] = []
        deleted: list[str] = []
        refuse_delete: set[str] = set()
        in_flight = 0
        most_in_flight = 0
        lock = threading.Lock()

    monkeypatch.setattr(artifacts, "DatalayerClient", Client)
    monkeypatch.setattr(artifacts, "_now", lambda: NOW)
    return Client


def _run(*args: str, input: str | None = None) -> Any:
    return CliRunner().invoke(artifacts.app, list(args), env=ENV, input=input)


# list


def test_list_resolves_the_handle_and_reads_every_page(client: type[_Client]) -> None:
    answer = _run("list", "eric/benchmarks")

    assert answer.exit_code == 0, answer.stdout
    out = _plain(answer.stdout)
    for text in ("01DECK", "Quarterly", "deck", "01DOC", "document", "01SHEET", "01NB"):
        assert text in out
    assert "01CELL" not in out
    assert "4 artifacts: 1 deck, 1 document, 1 notebook, 1 spreadsheet." in out
    assert "1 other items" in out
    assert ("space", "eric", "benchmarks") in client.calls
    pages = [c for c in client.calls if c[0] == "page"]
    assert pages == [("page", SPACE, 200, None), ("page", SPACE, 200, "1")]
    # No request per artifact.
    assert not [c for c in client.calls if c[0] in ("item", "artifact")]


def test_list_filters_by_type_and_age_as_json(client: type[_Client]) -> None:
    answer = _run(
        "list", SPACE, "--older-than", "2d", "--type", "spreadsheet", "--json"
    )

    assert answer.exit_code == 0, answer.stdout
    listed = json.loads(answer.stdout)
    assert [row["uid"] for row in listed] == ["01SHEET"]
    assert listed[0]["type"] == "spreadsheet"
    assert listed[0]["last_modified"].startswith("2026-06-05T08:00:00")
    # A uid needs no lookup.
    assert not [c for c in client.calls if c[0] == "space"]


def test_list_older_than_counts_from_now(client: type[_Client]) -> None:
    answer = _run("list", SPACE, "--older-than", "12h", "--json")

    assert [row["uid"] for row in json.loads(answer.stdout)] == [
        "01DOC",
        "01SHEET",
        "01NB",
    ]


def test_list_refuses_a_bad_duration(client: type[_Client]) -> None:
    answer = _run("list", SPACE, "--older-than", "2 days")

    assert answer.exit_code == 1
    assert "is not a duration" in _plain(answer.stdout)


def test_list_refuses_an_unknown_space(client: type[_Client]) -> None:
    answer = _run("list", "eric/nowhere")

    assert answer.exit_code == 1
    assert "There is no space 'nowhere' of eric" in _plain(answer.stdout)


# get


def test_get_prints_the_record(client: type[_Client]) -> None:
    answer = _run("get", "01DOC")

    assert answer.exit_code == 0, answer.stdout
    out = _plain(answer.stdout)
    for text in ("01DOC", "document", "Report", "About Report"):
        assert text in out
    assert not [c for c in client.calls if c[0] == "artifact"]


def test_get_raw_to_stdout_reads_by_the_route_of_its_type(
    client: type[_Client],
) -> None:
    answer = _run("get", "01DECK", "--raw", "-")

    assert answer.exit_code == 0, answer.stdout
    assert answer.stdout == "deck:\n  title: Q\nslides: []\n"
    assert ("artifact", "deck", "01DECK") in client.calls


def test_get_raw_to_a_file(client: type[_Client], tmp_path: Path) -> None:
    target = tmp_path / "nb.ipynb"

    answer = _run("get", "01NB", "--raw", str(target))

    assert answer.exit_code == 0, answer.stdout
    assert target.read_text() == '{"cells": []}'


def test_get_refuses_an_item_that_is_not_an_artifact(client: type[_Client]) -> None:
    answer = _run("get", "01CELL")

    assert answer.exit_code == 1
    assert "01CELL is a cell, not a deck" in _plain(answer.stdout)


# create


def test_create_from_a_file(client: type[_Client], tmp_path: Path) -> None:
    source = tmp_path / "analysis.ipynb"
    source.write_text('{"cells": [], "nbformat": 4}')

    answer = _run(
        "create",
        "notebook",
        "Analysis",
        "--space",
        "eric/benchmarks",
        "--description",
        "Numbers",
        "--file",
        str(source),
        "--json",
    )

    assert answer.exit_code == 0, answer.stdout
    assert json.loads(answer.stdout)["uid"] == "01CREATED"
    create = [c for c in client.calls if c[0] == "create"][0]
    assert create[1] == ("notebook", SPACE, "Analysis", "Numbers")
    assert create[2] == {"content": b'{"cells": [], "nbformat": 4}'}


def test_create_from_stdin(client: type[_Client]) -> None:
    answer = _run(
        "create",
        "deck",
        "Quarterly",
        "-s",
        SPACE,
        "--file",
        "-",
        input="deck: {}\nslides: []\n",
    )

    assert answer.exit_code == 0, answer.stdout
    create = [c for c in client.calls if c[0] == "create"][0]
    assert create[2] == {"content": b"deck: {}\nslides: []\n"}


def test_create_refuses_a_document_that_is_not_json(
    client: type[_Client], tmp_path: Path
) -> None:
    source = tmp_path / "doc.txt"
    source.write_text("not json")

    answer = _run("create", "document", "Doc", "-s", SPACE, "--file", str(source))

    assert answer.exit_code == 1
    assert "The content of a document is JSON" in _plain(answer.stdout)
    assert not [c for c in client.calls if c[0] == "create"]


# update


def test_update_name_keeps_the_description(client: type[_Client]) -> None:
    answer = _run("update", "01DOC", "--name", "Final report")

    assert answer.exit_code == 0, answer.stdout
    assert (
        "update",
        "document",
        "01DOC",
        "Final report",
        "About Report",
    ) in client.calls
    assert not [c for c in client.calls if c[0] == "content"]


def test_update_content(client: type[_Client], tmp_path: Path) -> None:
    source = tmp_path / "sheet.json"
    source.write_text('{"version": 1, "sheets": []}')

    answer = _run("update", "01SHEET", "--file", str(source))

    assert answer.exit_code == 0, answer.stdout
    assert (
        "content",
        "spreadsheet",
        "01SHEET",
        b'{"version": 1, "sheets": []}',
    ) in client.calls
    assert not [c for c in client.calls if c[0] == "update"]


def test_update_without_a_change_is_refused(client: type[_Client]) -> None:
    answer = _run("update", "01DOC")

    assert answer.exit_code == 1
    assert "Say what changes" in _plain(answer.stdout)


# rm


def test_rm_older_than_dry_run_removes_nothing(client: type[_Client]) -> None:
    answer = _run("rm", "--space", "eric/benchmarks", "--older-than", "2d", "--dry-run")

    assert answer.exit_code == 0, answer.stdout
    out = _plain(answer.stdout)
    assert "2 artifacts to remove" in out
    assert "01SHEET" in out and "01NB" in out
    assert "01DOC" not in out and "01CELL" not in out
    assert "Dry run" in out
    assert client.deleted == []


def test_rm_older_than_asks_and_stops_when_declined(client: type[_Client]) -> None:
    answer = _run("rm", "-s", SPACE, "--older-than", "2d", input="n\n")

    assert answer.exit_code == 0, answer.stdout
    assert "Nothing is removed." in _plain(answer.stdout)
    assert client.deleted == []


def test_rm_older_than_removes_what_it_listed_when_confirmed(
    client: type[_Client],
) -> None:
    answer = _run("rm", "-s", SPACE, "--older-than", "2d", input="y\n")

    assert answer.exit_code == 0, answer.stdout
    assert sorted(client.deleted) == ["01NB", "01SHEET"]
    assert "2 artifacts removed." in _plain(answer.stdout)
    # Selected from the listing: no record read per artifact.
    assert not [c for c in client.calls if c[0] == "item"]


def test_rm_runs_deletions_concurrently_with_a_bound(client: type[_Client]) -> None:
    many = [
        _item(f"01OLD{n:02d}", "notebook", f"Old {n}", "2026-01-02T00:00:00Z")
        for n in range(30)
    ]
    client.pages = [many]

    answer = _run("rm", "-s", SPACE, "--older-than", "1w", "--yes")

    assert answer.exit_code == 0, answer.stdout
    assert len(client.deleted) == 30
    assert 1 < client.most_in_flight <= artifacts._CONCURRENCY


def test_rm_by_uid_reports_a_refused_deletion(client: type[_Client]) -> None:
    client.refuse_delete = {"01DOC"}

    answer = _run("rm", "01DECK", "01DOC", "--yes")

    assert answer.exit_code == 1
    out = _plain(answer.stdout)
    assert "1 artifacts removed." in out
    assert "01DOC is not removed: Not authorized" in out
    assert sorted(client.deleted) == ["01DECK", "01DOC"]


def test_rm_by_uid_removes_nothing_when_one_is_missing(client: type[_Client]) -> None:
    answer = _run("rm", "01DECK", "01GONE", "--yes")

    assert answer.exit_code == 1
    assert "Nothing is removed. The artifact 01GONE could not be read" in _plain(
        answer.stdout
    )
    assert client.deleted == []


def test_rm_refuses_uids_with_older_than(client: type[_Client]) -> None:
    answer = _run("rm", "01DECK", "-s", SPACE, "--older-than", "2d")

    assert answer.exit_code == 1
    assert "not both" in _plain(answer.stdout)


def test_rm_needs_a_space_with_older_than(client: type[_Client]) -> None:
    answer = _run("rm", "--older-than", "2d")

    assert answer.exit_code == 1
    assert "Say what to remove" in _plain(answer.stdout)


# The client's requests


class _Recorder(SpacesListMixin, SpaceArtifactsMixin):
    def __init__(self) -> None:
        self.urls = SimpleNamespace(spacer_url="https://spacer.test")
        self.sent: list[tuple[str, dict[str, Any]]] = []

    def _fetch(self, url: str, **kwargs: Any) -> Any:
        self.sent.append((url, kwargs))
        return SimpleNamespace(json=lambda: {"success": True, "deck": {"uid": "01D"}})


def test_client_pages_the_space_items() -> None:
    recorder = _Recorder()

    recorder._list_space_items_page(SPACE, limit=200, cursor="abc")

    url, sent = recorder.sent[0]
    assert url == f"https://spacer.test/api/spacer/v1/spaces/{SPACE}/items"
    assert sent == {"method": "GET", "params": {"limit": 200, "cursor": "abc"}}


def test_client_sends_a_deck_as_yaml() -> None:
    recorder = _Recorder()

    recorder._update_artifact_content("deck", "01D", b"deck: {}\nslides: []\n")

    url, sent = recorder.sent[0]
    assert url == "https://spacer.test/api/spacer/v1/decks/01D/model"
    assert sent["method"] == "PUT"
    assert sent["data"] == b"deck: {}\nslides: []\n"
    assert sent["headers"]["Content-Type"] == "application/yaml"


def test_client_sends_notebook_and_document_models() -> None:
    recorder = _Recorder()

    recorder._update_artifact_content("notebook", "01N", b'{"cells": []}')
    recorder._update_artifact_content("document", "01L", b'{"root": {"type": "root"}}')

    assert recorder.sent[0][0].endswith("/notebooks/01N/model")
    assert recorder.sent[0][1]["json"] == {"nbformat": {"cells": []}}
    assert recorder.sent[1][0].endswith("/lexicals/01L/model")
    assert recorder.sent[1][1]["json"] == {"model": '{"root": {"type": "root"}}'}


@pytest.mark.parametrize(
    ("kind", "route"),
    [
        ("notebook", "notebooks"),
        ("document", "lexicals"),
        ("spreadsheet", "lexicals"),
        ("deck", "decks"),
        ("board", "boards"),
    ],
)
def test_client_names_the_spacer_route_of_each_kind(kind: str, route: str) -> None:
    recorder = _Recorder()
    base = f"https://spacer.test/api/spacer/v1/{route}"

    recorder._create_space_artifact(kind, SPACE, "Stock", "")
    recorder._get_artifact(kind, "01A")
    recorder._update_artifact(kind, "01A", "Stock", "")
    recorder._update_artifact_content(kind, "01A", b"{}")

    assert [(url, sent["method"]) for url, sent in recorder.sent] == [
        (base, "POST"),
        (f"{base}/01A", "GET"),
        (f"{base}/01A", "PUT"),
        (f"{base}/01A/model", "PUT"),
    ]


def test_client_creates_a_deck_from_its_yaml() -> None:
    recorder = _Recorder()

    answer = recorder._create_space_artifact(
        "deck", SPACE, "Quarterly", "", content=b"deck: {}\nslides: []\n"
    )

    url, sent = recorder.sent[0]
    assert url == "https://spacer.test/api/spacer/v1/decks"
    assert sent["files"]["file"] == (
        "Quarterly.yaml",
        b"deck: {}\nslides: []\n",
        "application/yaml",
    )
    assert answer["artifact"] == {"uid": "01D"}


def test_client_deletes_by_the_item_route() -> None:
    recorder = _Recorder()

    recorder._delete_space_item("01X")

    assert recorder.sent[0] == (
        "https://spacer.test/api/spacer/v1/spaces/items/01X",
        {"method": "DELETE"},
    )


def test_the_client_has_the_artifact_methods() -> None:
    for name in (
        "_list_space_items_page",
        "_get_space_item",
        "_get_artifact",
        "_update_artifact",
        "_update_artifact_content",
        "_delete_space_item",
    ):
        assert callable(getattr(DatalayerClient, name))
