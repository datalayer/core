# Copyright (c) 2023-2026 Datalayer, Inc.
# Distributed under the terms of the Modified BSD License.

"""The status of the platform's services, as the ``/admin/services`` page shows it."""

from __future__ import annotations

from typing import Any

from rich.table import Table
from rich.text import Text


def services_verdict(rows: list[dict[str, Any]]) -> Text:
    """One line for all of them: operational, or which are down."""
    down = [row["service"] for row in rows if not row.get("ok")]
    if not down:
        return Text(f"All {len(rows)} services operational.", style="bold green")
    return Text(
        f"{len(down)} of {len(rows)} services down: {', '.join(down)}.",
        style="bold red",
    )


def services_status_table(rows: list[dict[str, Any]]) -> Table:
    """A row per service: its status, version, answer time, and what failed."""
    table = Table(title="Services")
    table.add_column("Service", style="cyan", no_wrap=True)
    table.add_column("Status", no_wrap=True)
    table.add_column("Version", no_wrap=True)
    table.add_column("Time", justify="right", no_wrap=True)
    table.add_column("Endpoint / Error", overflow="fold")
    for row in rows:
        ok = bool(row.get("ok"))
        status = Text(
            row.get("status") or ("Operational" if ok else "Down"),
            style="green" if ok else "red",
        )
        version = row.get("version")
        duration = row.get("duration_ms")
        detail = Text(row.get("url") or "", style="dim")
        if row.get("error"):
            detail = Text(str(row["error"]), style="red")
        table.add_row(
            str(row.get("service", "")),
            status,
            f"v{version}" if version else "-",
            f"{duration} ms" if duration is not None else "-",
            detail,
        )
    return table
