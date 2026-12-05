# Copyright (c) 2023-2025 Datalayer, Inc.
# Distributed under the terms of the Modified BSD License.

"""Spaces commands: list and create the spaces of the authenticated user."""

import json as _json
import re
from enum import Enum
from typing import Any, Optional

import typer
from rich.console import Console
from rich.table import Table

from datalayer_core.client.client import DatalayerClient

app = typer.Typer(
    name="spaces",
    help="List and create your spaces.",
    invoke_without_command=True,
)

console = Console()


class SpaceVariant(str, Enum):
    """The kinds of space the spacer creates."""

    DEFAULT = "default"
    PROJECT = "project"
    COURSE = "course"


def _field(space: dict[str, Any], *names: str) -> Any:
    """The first of the spellings the spacer answers a field under."""
    for name in names:
        value = space.get(name)
        if value not in (None, ""):
            return value
    return None


def _handle_from_name(name: str) -> str:
    """A handle derived from a display name: lowercase words joined by dashes."""
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")


def _print_spaces(spaces: list[dict[str, Any]]) -> None:
    """Render the spaces as a table."""
    if not spaces:
        console.print("[dim]No spaces.[/dim]")
        console.print("Create one with [cyan]datalayer spaces create NAME[/cyan].")
        return
    with_items = any("items" in space for space in spaces)
    table = Table(title="🪐 Spaces")
    table.add_column("Name", style="cyan")
    table.add_column("Handle", overflow="fold")
    table.add_column("UID", style="dim", overflow="fold")
    table.add_column("Variant", style="magenta")
    table.add_column("Visibility")
    if with_items:
        table.add_column("Items", justify="right")
    for space in spaces:
        public = bool(_field(space, "public_b", "public"))
        row = [
            str(_field(space, "name_t", "name") or ""),
            str(_field(space, "handle_s", "handle") or ""),
            str(space.get("uid") or ""),
            str(_field(space, "variant_s", "variant") or "-"),
            "[green]public[/green]" if public else "private",
        ]
        if with_items:
            row.append(str(len(space.get("items") or [])))
        table.add_row(*row)
    console.print(table)


@app.callback()
def spaces_callback(ctx: typer.Context) -> None:
    """List and create your spaces."""
    if ctx.invoked_subcommand is None:
        typer.echo(ctx.get_help())


@app.command(name="ls")
def spaces_ls(
    as_json: bool = typer.Option(
        False,
        "--json",
        help="Print the spaces as JSON.",
    ),
    api_key: Optional[str] = typer.Option(
        None,
        "--api-key",
        help="Datalayer API key.",
    ),
) -> None:
    """List your spaces."""
    client = DatalayerClient(api_key=api_key)
    response = client._list_spaces()
    if not response.get("success"):
        console.print(
            f"[red]Could not list your spaces: {response.get('message') or 'no answer'}[/red]"
        )
        raise typer.Exit(1)
    spaces = response.get("spaces") or []
    if as_json:
        typer.echo(_json.dumps(spaces, indent=2, sort_keys=True))
        return
    _print_spaces(spaces)


@app.command(name="create")
def spaces_create(
    name: str = typer.Argument(..., help="Display name of the space."),
    handle: Optional[str] = typer.Option(
        None,
        "--handle",
        help="Handle of the space, derived from its name when omitted.",
    ),
    description: str = typer.Option(
        "",
        "--description",
        help="What the space is for.",
    ),
    variant: SpaceVariant = typer.Option(
        SpaceVariant.DEFAULT,
        "--variant",
        help="Kind of space.",
    ),
    public: bool = typer.Option(
        False,
        "--public/--private",
        help="Whether anyone may view the space.",
    ),
    organization: Optional[str] = typer.Option(
        None,
        "--organization",
        help="UID of the organization owning the space.",
    ),
    team: Optional[str] = typer.Option(
        None,
        "--team",
        help="UID of the team owning the space.",
    ),
    api_key: Optional[str] = typer.Option(
        None,
        "--api-key",
        help="Datalayer API key.",
    ),
) -> None:
    """Create a space."""
    space_handle = handle or _handle_from_name(name)
    if not space_handle:
        console.print(
            f"[red]No handle can be derived from '{name}'. Pass --handle.[/red]"
        )
        raise typer.Exit(1)
    client = DatalayerClient(api_key=api_key)
    response = client._create_space(
        handle=space_handle,
        name=name,
        description=description,
        variant=variant.value,
        public=public,
        organization_uid=organization,
        team_uid=team,
    )
    space = response.get("space")
    if not response.get("success") or not space:
        console.print(
            f"[red]Space '{name}' not created: {response.get('message') or 'no answer'}[/red]"
        )
        raise typer.Exit(1)
    console.print(
        f"[green]Space '{space.get('name') or name}' created.[/green] "
        f"UID [cyan]{space.get('uid')}[/cyan], handle [cyan]{space.get('handle') or space_handle}[/cyan]."
    )
