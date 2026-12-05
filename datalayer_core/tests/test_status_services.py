# Copyright (c) 2023-2026 Datalayer, Inc.
# Distributed under the terms of the Modified BSD License.

"""``datalayer status services``: the services asked over HTTP (mocked), the table and the CLI."""

from __future__ import annotations

import json
from typing import Any

import pytest
import requests
import yaml
from rich.console import Console
from typer.testing import CliRunner

import datalayer_core.cli.commands.status as status_commands
from datalayer_core.cli.__main__ import app
from datalayer_core.displays.services import services_status_table, services_verdict
from datalayer_core.mixins.services import (
    SERVICE_STATUS_TARGETS,
    ServicesMixin,
    service_payload_healthy,
    service_version,
)
from datalayer_core.utils.urls import DatalayerURLs

URLS = DatalayerURLs.from_environment(
    iam_url="https://core.example",
    runtimes_url="https://core.example",
    spacer_url="https://core.example",
    library_url="https://core.example",
    manager_url="https://run.example",
    ai_agents_url="https://run.example",
    ai_inference_url="https://run.example",
    growth_url="https://core.example",
    otel_url="https://core.example",
    scheduler_url="https://core.example",
    contents_url="https://core.example",
)


class _Response:
    def __init__(self, payload: Any, status: int = 200) -> None:
        self._payload = payload
        self.status_code = status

    def json(self) -> Any:
        return self._payload


def _http_error(status: int, payload: Any) -> RuntimeError:
    """What ``AuthnMixin._fetch`` raises on an HTTP error: a RuntimeError from the HTTPError."""
    http_error = requests.exceptions.HTTPError(response=_Response(payload, status))  # type: ignore[arg-type]
    error = RuntimeError("Failed to request the URL")
    error.__cause__ = http_error
    return error


class _Client(ServicesMixin):
    def __init__(self, answers: dict[str, Any]) -> None:
        self.urls = URLS
        self.answers = answers
        self.asked: list[tuple[str, dict[str, Any]]] = []

    def _fetch(self, url: str, **kwargs: Any) -> _Response:
        self.asked.append((url, kwargs))
        answer = self.answers.get(url, {"success": True})
        if isinstance(answer, Exception):
            raise answer
        return _Response(answer)


def test_every_service_is_asked_its_route_in_order() -> None:
    client = _Client({})
    rows = client.get_services_status()
    assert [row["id"] for row in rows] == [t.id for t in SERVICE_STATUS_TARGETS]
    asked = {url for url, _ in client.asked}
    assert asked == {
        "https://core.example/api/iam/v1/status",
        "https://core.example/api/runtimes/v1/status",
        "https://core.example/api/spacer/v1/status",
        "https://core.example/api/library/v1/status",
        "https://core.example/api/contents/v1/status",
        "https://run.example/api/ai-agents/v1/ping",
        "https://run.example/api/ai-inference/v1/ping",
        "https://core.example/api/scheduler/v1/status",
        "https://core.example/api/growth/v1/ping",
        "https://run.example/api/manager/v1/status",
        "https://core.example/api/iam/v1/redis/status",
        "https://core.example/api/otel/v1/ping",
    }
    assert all(kwargs.get("timeout") for _, kwargs in client.asked)
    assert all(row["ok"] and row["status"] == "Operational" for row in rows)


def test_rows_carry_version_time_and_errors() -> None:
    client = _Client(
        {
            "https://core.example/api/iam/v1/status": {
                "success": True,
                "data": {"version": "1.2.3"},
            },
            "https://core.example/api/otel/v1/ping": {
                "data": {"service": "otel", "version": "0.9.0"}
            },
            "https://core.example/api/spacer/v1/status": _http_error(
                403, {"detail": "Platform admin role required"}
            ),
            "https://run.example/api/manager/v1/status": requests.exceptions.Timeout(),
            "https://core.example/api/iam/v1/redis/status": {
                "success": False,
                "message": "IAM cannot reach the platform's Redis.",
            },
        }
    )
    rows = {row["id"]: row for row in client.get_services_status()}
    assert rows["iam"]["version"] == "1.2.3"
    assert rows["otel"]["version"] == "0.9.0"
    assert rows["iam"]["duration_ms"] is not None
    assert rows["spacer"]["ok"] is False
    assert rows["spacer"]["status"] == "Down"
    assert rows["spacer"]["error"] == "HTTP 403: Platform admin role required"
    assert rows["manager"]["error"].startswith("No answer within")
    assert rows["redis"]["ok"] is False
    assert rows["redis"]["error"] == "IAM cannot reach the platform's Redis."


def test_payload_health_and_version() -> None:
    assert service_payload_healthy("iam", {"success": True})
    assert not service_payload_healthy("iam", {"success": False})
    assert service_payload_healthy("runtimes", {"success": False, "status": {}})
    assert not service_payload_healthy("runtimes", {"status": {"status": "Down"}})
    assert service_version({"version": "2"}) == "2"
    assert service_version({"data": {"version": "3"}}) == "3"
    assert service_version({}) is None


def _render(renderable: Any) -> str:
    console = Console(record=True, width=200)
    console.print(renderable)
    return console.export_text()


ROWS = [
    {
        "id": "iam",
        "service": "IAM",
        "ok": True,
        "status": "Operational",
        "version": "1.2.3",
        "duration_ms": 42,
        "url": "https://core.example/api/iam/v1/status",
        "error": None,
        "checked_at": "2026-12-05T10:00:00+00:00",
    },
    {
        "id": "spacer",
        "service": "Spacer",
        "ok": False,
        "status": "Down",
        "version": None,
        "duration_ms": 10,
        "url": "https://core.example/api/spacer/v1/status",
        "error": "HTTP 503",
        "checked_at": "2026-12-05T10:00:00+00:00",
    },
]


def test_table_and_verdict() -> None:
    text = _render(services_status_table(ROWS))
    assert "IAM" in text and "Operational" in text and "v1.2.3" in text
    assert "42 ms" in text
    assert "Spacer" in text and "Down" in text and "HTTP 503" in text
    assert "1 of 2 services down: Spacer." in _render(services_verdict(ROWS))
    assert "All 1 services operational." in _render(services_verdict(ROWS[:1]))


class _FakeClient:
    rows: list[dict[str, Any]] = ROWS

    def get_services_status(self) -> list[dict[str, Any]]:
        return self.rows


@pytest.fixture
def fake_client(monkeypatch: pytest.MonkeyPatch) -> type[_FakeClient]:
    monkeypatch.setattr(status_commands, "DatalayerClient", _FakeClient)
    return _FakeClient


def test_cli_table_exits_1_when_a_service_is_down(fake_client: Any) -> None:
    result = CliRunner().invoke(app, ["status", "services"])
    assert result.exit_code == 1
    assert "Operational" in result.output and "Spacer" in result.output


def test_cli_exits_0_when_all_operational(
    fake_client: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(fake_client, "rows", ROWS[:1])
    result = CliRunner().invoke(app, ["status", "services"])
    assert result.exit_code == 0
    assert "All 1 services operational." in result.output


def test_cli_json_and_yaml(fake_client: Any, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(fake_client, "rows", ROWS[:1])
    result = CliRunner().invoke(app, ["status", "services", "-o", "json"])
    assert result.exit_code == 0
    assert json.loads(result.output)[0]["version"] == "1.2.3"
    result = CliRunner().invoke(app, ["status", "services", "--output", "yaml"])
    assert result.exit_code == 0
    assert yaml.safe_load(result.output)[0]["service"] == "IAM"


def test_cli_status_without_subcommand_shows_help() -> None:
    result = CliRunner().invoke(app, ["status"])
    assert "services" in result.output
