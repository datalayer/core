# Copyright (c) 2023-2025 Datalayer, Inc.
# Distributed under the terms of the Modified BSD License.

"""Tests for CLI main argument normalization."""

import re
from typing import Any

import pytest
from typer.testing import CliRunner

import datalayer_core.cli.__main__ as cli_main
from datalayer_core.cli.__main__ import _normalize_global_options


def test_normalize_global_options_hoists_runtimes_url_after_subcommands() -> None:
    argv = [
        "d",
        "ray",
        "clusters",
        "ls",
        "--runtimes-url",
        "http://localhost:9500",
    ]

    normalized = _normalize_global_options(argv)

    assert normalized == [
        "d",
        "--runtimes-url",
        "http://localhost:9500",
        "ray",
        "clusters",
        "ls",
    ]


def test_normalize_global_options_preserves_equals_syntax() -> None:
    argv = ["d", "whoami", "--iam-url=https://iam.example"]

    normalized = _normalize_global_options(argv)

    assert normalized == ["d", "--iam-url=https://iam.example", "whoami"]


def test_register_extensions_adds_discovered_cli_groups(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Extensions found through the reactor register into the host app."""

    class FakePlatform:
        def __init__(self) -> None:
            self.discovered: list[str] = []
            self.cli: object = None

        def discover(self, group: str) -> list[str]:
            self.discovered.append(group)
            return ["agent-runtimes"]

        def register_cli(self, cli: object) -> list[str]:
            self.cli = cli
            return ["agent-runtimes"]

    fake = FakePlatform()
    import reactor
    import typer

    monkeypatch.setattr(reactor, "PluginPlatform", lambda: fake)

    host = typer.Typer()
    cli_main._register_extensions(host)

    assert fake.discovered == ["datalayer.cli"]
    # Through a view of the host that merges a group the host already has.
    assert isinstance(fake.cli, cli_main._ExtensionHost)
    assert fake.cli.registered_groups is host.registered_groups


def test_an_extension_group_the_host_has_joins_it_rather_than_replacing_it() -> None:
    """`runtimes` is the host's (`discover`) and agent-runtimes' (`ls` and the rest).

    Click keys a group's subcommands by name, so a second group under a name
    the host has replaced the host's own: `datalayer runtimes discover` was gone
    the moment agent-runtimes registered its `runtimes`.
    """
    import typer

    host = typer.Typer()
    ours = typer.Typer(name="runtimes")

    @ours.command("discover")
    def discover() -> None:
        typer.echo("the host's discover")

    host.add_typer(ours)

    theirs = typer.Typer(name="runtimes")

    @theirs.command("ls")
    def ls() -> None:
        typer.echo("the extension's ls")

    @theirs.command("discover")
    def their_discover() -> None:
        typer.echo("the extension's discover")

    other = typer.Typer(name="sandboxes")

    @other.command("ls")
    def sandboxes_ls() -> None:
        typer.echo("the extension's sandboxes")

    extension = cli_main._ExtensionHost(host)
    extension.add_typer(theirs)
    extension.add_typer(other)

    runner = CliRunner()
    assert (
        runner.invoke(host, ["runtimes", "ls"]).stdout.strip() == "the extension's ls"
    )
    assert (
        runner.invoke(host, ["runtimes", "discover"]).stdout.strip()
        == "the host's discover"
    )
    assert (
        runner.invoke(host, ["sandboxes", "ls"]).stdout.strip()
        == "the extension's sandboxes"
    )


def test_the_orchestration_commands_are_registered() -> None:
    executions = _plain(CliRunner().invoke(cli_main.app, ["workers", "--help"]).stdout)
    for command in ("run", "watch", "steer", "cancel", "artifacts"):
        assert command in executions
    runtimes = _plain(CliRunner().invoke(cli_main.app, ["runtimes", "--help"]).stdout)
    assert "discover" in runtimes
    # No `datalayer agents`: an agent is reached through its runtime.
    assert CliRunner().invoke(cli_main.app, ["agents", "--help"]).exit_code != 0


def _plain(text: str) -> str:
    """
    Return the text without the styling rich puts through it.

    Rich styles the leading dash of an option separately from the rest, so a
    coloured help page holds no literal ``--output`` to search for.

    Parameters
    ----------
    text : str
        Output captured from a command.

    Returns
    -------
    str
        The same text with every ANSI escape removed.
    """
    return re.sub(r"\x1b\[[0-9;]*m", "", text)


def test_the_root_listing_gives_a_group_one_short_line() -> None:
    # A group's long sentence is its own `--help`; among fifty commands it is
    # listed by a short one, which fits a 120-column terminal on one line.
    env = {"COLUMNS": "120", "NO_COLOR": "1", "TERM": "dumb"}
    # Read as one line: a runner that ignores COLUMNS folds the listing at 80.
    root = " ".join(
        _plain(CliRunner().invoke(cli_main.app, ["--help"], env=env).stdout)
        .replace("│", " ")
        .split()
    )
    assert "Run, watch and steer the work delegated to agents." in root
    assert "over A2A and ACP" not in root
    assert "The MCP gateway, its clients and its servers." in root
    assert "their audit log and runs" not in root
    for group in (cli_main.executions_app, cli_main.mcp_app):
        assert len(group.info.short_help) <= 80
    executions = " ".join(
        _plain(
            CliRunner().invoke(cli_main.app, ["workers", "--help"], env=env).stdout
        ).split()
    )
    assert "over A2A and ACP" in executions
    mcp = " ".join(
        _plain(
            CliRunner().invoke(cli_main.app, ["mcp", "--help"], env=env).stdout
        ).split()
    )
    assert "their audit log and runs" in mcp


def test_every_description_keeps_the_house_style() -> None:
    # One sentence ending with a period, a capital, short enough not to wrap,
    # not opening with the command's own name: at every level, so that a new
    # command keeps the style. The long explanation is the command's --help.
    from reactor.cli import help_style_violations

    assert help_style_violations(cli_main.app) == []


def test_no_description_says_who_may_run_the_command() -> None:
    # The server enforces it and its refusal says so; the listing does not.
    from typer.main import get_command

    def lines(command: Any, path: str = "") -> list[str]:
        found = []
        for name, child in (getattr(command, "commands", None) or {}).items():
            text = child.short_help or (child.help or "").split("\n\n")[0]
            found.append(f"{path} {name}: {text}")
            found += lines(child, f"{path} {name}")
        return found

    for line in lines(get_command(cli_main.app)):
        lowered = line.lower()
        for said in (
            "administrator",
            "platform_admin",
            "admin only",
            "root command",
            "alias)",
        ):
            assert said not in lowered, line


def test_organizations_are_listed_under_their_whole_name() -> None:
    env = {"COLUMNS": "120", "NO_COLOR": "1", "TERM": "dumb"}
    root = _plain(CliRunner().invoke(cli_main.app, ["--help"], env=env).stdout)
    assert " organizations " in root
    for alias in ("organizations-ls", "teams-ls", "secrets-ls", "api-keys-ls"):
        assert f" {alias} " not in root
    assert " orgs " not in root and "orgs-ls" not in root
    assert CliRunner().invoke(cli_main.app, ["orgs", "--help"]).exit_code != 0
    for group in ("organizations", "teams", "secrets", "api-keys"):
        assert (
            CliRunner().invoke(cli_main.app, [group, "ls", "--help"]).exit_code == 0
        ), group
        assert (
            CliRunner().invoke(cli_main.app, [group, "list", "--help"]).exit_code != 0
        ), group


def test_contents_group_is_registered_with_shared_output_option() -> None:
    result = CliRunner().invoke(cli_main.app, ["contents", "--help"])
    assert result.exit_code == 0
    help_text = _plain(result.stdout)
    assert "Browse, transfer, attach" in help_text
    assert "--output" in help_text


def test_contents_url_is_a_normalized_global_option() -> None:
    argv = ["datalayer", "contents", "--contents-url", "http://localhost:9400/"]
    assert _normalize_global_options(argv) == [
        "datalayer",
        "--contents-url",
        "http://localhost:9400/",
        "contents",
    ]
