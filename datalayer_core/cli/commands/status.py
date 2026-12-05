# Copyright (c) 2023-2026 Datalayer, Inc.
# Distributed under the terms of the Modified BSD License.

"""
The ``datalayer status`` command group.

``datalayer status services`` asks every platform service its status, over
the routes the web application's ``/admin/services`` page asks, with the
caller's own token. The routes are reserved to platform administrators.
"""

from __future__ import annotations

import json

import typer
import yaml
from rich.console import Console

from datalayer_core.cli.commands.contents import OutputFormat
from datalayer_core.client.client import DatalayerClient
from datalayer_core.displays.services import services_status_table, services_verdict

console = Console()
error_console = Console(stderr=True)


app = typer.Typer(
    name="status",
    help="The status of the platform and its services.",
    no_args_is_help=True,
)


@app.command(name="services")
def services(
    output: OutputFormat = typer.Option(
        OutputFormat.TABLE,
        "--output",
        "-o",
        case_sensitive=False,
        help="Output format: table, json or yaml.",
    ),
) -> None:
    """
    Every platform service with its status, version and answer time.

    The routes the /admin/services page asks, with your token. Exits with 1
    when any service is down.
    """
    try:
        client = DatalayerClient()
    except Exception as error:
        error_console.print(f"[red]{error}[/red]")
        raise typer.Exit(1) from None
    rows = client.get_services_status()
    if output is OutputFormat.JSON:
        console.print_json(json.dumps(rows))
    elif output is OutputFormat.YAML:
        console.print(yaml.safe_dump(rows, sort_keys=False).rstrip())
    else:
        console.print(services_status_table(rows))
        console.print(services_verdict(rows))
    if any(not row["ok"] for row in rows):
        raise typer.Exit(1)
