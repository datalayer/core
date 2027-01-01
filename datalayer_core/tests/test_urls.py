# Copyright (c) 2023-2025 Datalayer, Inc.
# Distributed under the terms of the Modified BSD License.

"""Where each service is, when the environment only says where some of them are."""

import pytest

import datalayer_core.utils.urls as urls_module
from datalayer_core.utils.urls import DatalayerURLs


def test_contents_follows_runtimes_not_iam(monkeypatch: pytest.MonkeyPatch) -> None:
    """Contents lives on the runtimes plane, beside the NFS it serves.

    Setting `DATALAYER_IAM_URL` makes every other service inherit that host.
    Contents must not: the IAM plane runs no Contents service, so inheriting it
    pointed every client at a host that answers nothing — which reaches a
    browser as a CORS failure rather than as anything diagnosable.
    """
    monkeypatch.setenv("DATALAYER_IAM_URL", "https://iam.example")
    monkeypatch.delenv("DATALAYER_CONTENTS_URL", raising=False)
    monkeypatch.delenv("DATALAYER_RUNTIMES_URL", raising=False)
    # Pin what the user's configuration file would say. Left to read the real
    # one this passed on a developer's machine and failed anywhere without a
    # `~/.datalayer` -- CI included -- because with runtimes unresolved
    # everything, contents included, falls back to the IAM host.
    monkeypatch.setattr(
        urls_module, "_get_config_runtimes_url", lambda: "https://runtimes.example"
    )

    urls = DatalayerURLs.from_environment()

    assert urls.iam_url == "https://iam.example"
    assert urls.contents_url == urls.runtimes_url
    assert urls.contents_url != urls.iam_url


def test_contents_follows_runtimes_wherever_runtimes_is_put(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Including a plane that puts every service on one host."""
    monkeypatch.setenv("DATALAYER_IAM_URL", "https://one-host.example")
    monkeypatch.setenv("DATALAYER_RUNTIMES_URL", "https://one-host.example")
    monkeypatch.delenv("DATALAYER_CONTENTS_URL", raising=False)

    urls = DatalayerURLs.from_environment()

    assert urls.contents_url == "https://one-host.example"


def test_an_explicit_contents_url_still_wins(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("DATALAYER_IAM_URL", "https://iam.example")
    monkeypatch.setenv("DATALAYER_RUNTIMES_URL", "https://runtimes.example")
    monkeypatch.setenv("DATALAYER_CONTENTS_URL", "https://contents.example")

    assert DatalayerURLs.from_environment().contents_url == "https://contents.example"


def test_scheduler_follows_runtimes_not_iam(monkeypatch: pytest.MonkeyPatch) -> None:
    """The scheduler runs on the runtimes plane: the IAM host answers it 404."""
    monkeypatch.setenv("DATALAYER_IAM_URL", "https://iam.example")
    monkeypatch.setenv("DATALAYER_RUNTIMES_URL", "https://runtimes.example")
    monkeypatch.delenv("DATALAYER_SCHEDULER_URL", raising=False)

    assert DatalayerURLs.from_environment().scheduler_url == "https://runtimes.example"


def test_an_explicit_scheduler_url_still_wins(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("DATALAYER_RUNTIMES_URL", "https://runtimes.example")
    monkeypatch.setenv("DATALAYER_SCHEDULER_URL", "https://scheduler.example")

    assert DatalayerURLs.from_environment().scheduler_url == "https://scheduler.example"


def test_ai_and_mcp_services_default_to_the_runtimes_plane(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Dedicated run1 services must not inherit the IAM/control-plane host."""
    monkeypatch.setenv("DATALAYER_IAM_URL", "https://iam.example")
    monkeypatch.delenv("DATALAYER_AI_AGENTS_URL", raising=False)
    monkeypatch.delenv("DATALAYER_AI_INFERENCE_URL", raising=False)
    monkeypatch.delenv("DATALAYER_MCP_SERVER_URL", raising=False)

    urls = DatalayerURLs.from_environment()

    assert urls.ai_agents_url == "https://run1.datalayer.run"
    assert urls.ai_inference_url == "https://run1.datalayer.run"
    assert urls.datalayer_mcp_server_url == "https://mcp.datalayer.run/mcp"


def test_service_urls_names_every_service_and_its_source(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """`datalayer config` lists each service URL once, with where it comes from."""
    from datalayer_core.utils import urls as urls_module

    for _, variable in urls_module.SERVICE_URL_VARIABLES:
        monkeypatch.delenv(variable, raising=False)
    monkeypatch.setattr(urls_module, "_get_config_iam_url", lambda: None)
    monkeypatch.setattr(urls_module, "_get_config_runtimes_url", lambda: None)
    monkeypatch.setenv("DATALAYER_AI_AGENTS_URL", "https://agents.example")

    rows = {
        variable: (url, source) for variable, url, source in urls_module.service_urls()
    }

    assert len(rows) == len(urls_module.SERVICE_URL_VARIABLES)
    assert rows["DATALAYER_AI_AGENTS_URL"] == ("https://agents.example", "environment")
    assert rows["DATALAYER_IAM_URL"][1] == "default"
    assert rows["DATALAYER_SCHEDULER_URL"][1] == "runtimes"
    assert rows["DATALAYER_DURABLE_URL"][1] == "runtimes"
