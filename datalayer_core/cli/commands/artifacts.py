# Copyright (c) 2023-2025 Datalayer, Inc.
# Distributed under the terms of the Modified BSD License.

"""Artifacts commands: the decks, boards, notebooks, spreadsheets and documents of a space."""

import json as _json
import re
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Optional

import typer
from rich.console import Console
from rich.table import Table

from datalayer_core.cli.commands.spaces import (
    ArtifactKind,
    SpacesRefused,
    _Me,
    _space_uid,
)
from datalayer_core.client.client import DatalayerClient
from datalayer_core.mixins.spaces import ARTIFACT_OF_ITEM_TYPE

app = typer.Typer(
    name="artifacts",
    help="Create, list, read, change and remove decks, boards, notebooks, spreadsheets and documents.",
    invoke_without_command=True,
)

#: The most items one page of a space's listing answers.
_PAGE = 200

#: The most requests in flight at once when many artifacts are read or removed.
_CONCURRENCY = 8

#: A duration: a count and its unit.
_DURATION = re.compile(r"^\s*(\d+)\s*([smhdw])\s*$")
_UNITS = {"s": "seconds", "m": "minutes", "h": "hours", "d": "days", "w": "weeks"}

#: The kinds whose raw content is JSON; a deck's and a board's are YAML.
_JSON_KINDS = {"notebook", "document", "spreadsheet"}

_SPACE_HELP = (
    "The space: its uid, its handle when it is yours, or ACCOUNT/HANDLE "
    "(eric/benchmarks for https://datalayer.ai/eric/benchmarks)."
)

_FILE_HELP = (
    "The raw content, from this file or from stdin with '-': the .ipynb JSON of a "
    "notebook, the Lexical state JSON of a document, the workbook JSON of a "
    "spreadsheet, the YAML specification of a deck or a board."
)

console = Console()


def _now() -> datetime:
    """The time ages are counted from."""
    return datetime.now(timezone.utc)


def _exit(refused: SpacesRefused) -> None:
    """Print a refusal in red and exit 1."""
    console.print(f"[red]{refused}[/red]", highlight=False)
    raise typer.Exit(1)


def _duration(said: str) -> timedelta:
    """A duration such as ``2d`` or ``12h``."""
    match = _DURATION.match(said)
    if not match or int(match.group(1)) == 0:
        raise SpacesRefused(
            f"'{said}' is not a duration: a positive count and a unit, "
            "s, m, h, d or w (2d, 12h, 1w)."
        )
    return timedelta(**{_UNITS[match.group(2)]: int(match.group(1))})


def _kind(item: dict[str, Any]) -> Optional[str]:
    """The artifact an item is, or none when it is another kind of item."""
    return ARTIFACT_OF_ITEM_TYPE.get(str(item.get("type_s") or ""))


def _modified(item: dict[str, Any]) -> Optional[datetime]:
    """When the item was last changed, else when it was created."""
    said = item.get("last_update_ts_dt") or item.get("creation_ts_dt")
    if not said:
        return None
    try:
        when = datetime.fromisoformat(str(said).replace("Z", "+00:00"))
    except ValueError:
        return None
    return when if when.tzinfo else when.replace(tzinfo=timezone.utc)


def _row(item: dict[str, Any]) -> dict[str, Any]:
    """What an artifact is listed with."""
    modified = _modified(item)
    return {
        "uid": str(item.get("uid") or ""),
        "type": _kind(item),
        "name": str(item.get("name_t") or ""),
        "description": str(item.get("description_t") or ""),
        "last_modified": modified.isoformat() if modified else None,
    }


def _read_content(path: str) -> bytes:
    """The raw content of a file, or of stdin for '-'."""
    if path == "-":
        return sys.stdin.buffer.read()
    file = Path(path)
    if not file.is_file():
        raise SpacesRefused(f"There is no file '{path}'.")
    return file.read_bytes()


def _checked(kind: str, content: bytes) -> bytes:
    """The content, refused here when a JSON kind is handed something else."""
    if not content.strip():
        raise SpacesRefused(f"The content of the {kind} is empty.")
    if kind in _JSON_KINDS:
        try:
            _json.loads(content.decode("utf-8"))
        except (UnicodeDecodeError, ValueError) as error:
            raise SpacesRefused(f"The content of a {kind} is JSON: {error}") from error
    return content


def _listed(
    client: Any,
    space_uid: str,
    space: str,
    kinds: set[str],
    older_than: Optional[timedelta],
) -> tuple[list[dict[str, Any]], int]:
    """
    The space's artifacts, of these kinds and this old, and how many other items it holds.

    One request a page, the most recently changed first.
    """
    found: list[dict[str, Any]] = []
    others = 0
    cursor: Optional[str] = None
    cutoff = _now() - older_than if older_than is not None else None
    while True:
        answer = client._list_space_items_page(space_uid, limit=_PAGE, cursor=cursor)
        if not answer.get("success"):
            raise SpacesRefused(
                f"Could not list the artifacts of the space '{space}': "
                f"{answer.get('message') or 'no answer'}"
            )
        for item in answer.get("items") or []:
            if not isinstance(item, dict):
                continue
            kind = _kind(item)
            if kind is None:
                others += 1
                continue
            if kinds and kind not in kinds:
                continue
            if cutoff is not None:
                modified = _modified(item)
                if modified is None or modified >= cutoff:
                    continue
            found.append(item)
        cursor = answer.get("next_cursor")
        if not cursor:
            return found, others


def _record(client: Any, uid: str) -> dict[str, Any]:
    """An artifact's record, or the refusal naming why there is none."""
    answer = client._get_space_item(uid)
    item = answer.get("item")
    if not answer.get("success") or not isinstance(item, dict):
        raise SpacesRefused(
            f"The artifact {uid} could not be read: {answer.get('message') or 'no answer'}"
        )
    if _kind(item) is None:
        raise SpacesRefused(
            f"{uid} is a {item.get('type_s') or 'item'}, not a deck, board, notebook, "
            "spreadsheet or document."
        )
    return item


def _print_artifacts(items: list[dict[str, Any]], title: str) -> None:
    """Render artifacts as a table."""
    table = Table(title=title)
    table.add_column("UID", style="dim", overflow="fold")
    table.add_column("Type", style="magenta")
    table.add_column("Name", style="cyan")
    table.add_column("Last modified")
    for item in items:
        row = _row(item)
        table.add_row(row["uid"], row["type"], row["name"], row["last_modified"] or "-")
    console.print(table)


def _kinds(types: list[ArtifactKind]) -> set[str]:
    """The kinds asked for, as the words they are listed with; all when none."""
    return {kind.value for kind in types}


@app.callback()
def artifacts_callback(ctx: typer.Context) -> None:
    """Create, list, read, change and remove the artifacts of a space."""
    if ctx.invoked_subcommand is None:
        typer.echo(ctx.get_help())


@app.command(name="create")
def artifacts_create(
    kind: ArtifactKind = typer.Argument(
        ..., help="What to create: deck, board, notebook, spreadsheet or document."
    ),
    name: str = typer.Argument(..., help="Its name."),
    space: str = typer.Option(..., "--space", "-s", help=_SPACE_HELP),
    description: str = typer.Option("", "--description", help="What it is for."),
    file: Optional[str] = typer.Option(
        None,
        "--file",
        "-f",
        help=_FILE_HELP
        + " Without it, it starts as a new one does in the web application.",
    ),
    as_json: bool = typer.Option(
        False, "--json", help="Print what was created as JSON."
    ),
    api_key: Optional[str] = typer.Option(None, "--api-key", help="Datalayer API key."),
) -> None:
    """Create a deck, a board, a notebook, a spreadsheet or a document in a space, from its raw content."""
    client = DatalayerClient(api_key=api_key)
    try:
        if not name.strip():
            raise SpacesRefused(f"A {kind.value} needs a name.")
        content = _checked(kind.value, _read_content(file)) if file else None
        space_uid = _space_uid(client, _Me(client), space)
        answer = client._create_space_artifact(
            kind.value, space_uid, name.strip(), description, content=content
        )
        artifact = answer.get("artifact")
        if not answer.get("success") or not artifact or not artifact.get("uid"):
            raise SpacesRefused(
                f"The {kind.value} '{name}' was not created: "
                f"{answer.get('message') or 'no answer'}"
            )
    except SpacesRefused as refused:
        _exit(refused)
        return
    if as_json:
        typer.echo(
            _json.dumps(
                {
                    "uid": artifact["uid"],
                    "type": kind.value,
                    "name": name.strip(),
                    "space_uid": space_uid,
                },
                indent=2,
                sort_keys=True,
            )
        )
        return
    console.print(
        f"[green]The {kind.value} '{name.strip()}' is created.[/green] "
        f"UID [cyan]{artifact['uid']}[/cyan], in the space [cyan]{space_uid}[/cyan].",
        highlight=False,
    )


@app.command(name="list")
def artifacts_list(
    space: str = typer.Argument(..., help=_SPACE_HELP),
    types: list[ArtifactKind] = typer.Option(
        [], "--type", "-t", help="Only artifacts of this type. Repeatable."
    ),
    older_than: Optional[str] = typer.Option(
        None,
        "--older-than",
        help="Only artifacts last modified longer ago than this: 2d, 12h, 1w.",
    ),
    as_json: bool = typer.Option(False, "--json", help="Print the artifacts as JSON."),
    api_key: Optional[str] = typer.Option(None, "--api-key", help="Datalayer API key."),
) -> None:
    """List the artifacts of a space, the most recently modified first."""
    client = DatalayerClient(api_key=api_key)
    try:
        age = _duration(older_than) if older_than is not None else None
        space_uid = _space_uid(client, _Me(client), space)
        items, others = _listed(client, space_uid, space, _kinds(types), age)
    except SpacesRefused as refused:
        _exit(refused)
        return
    if as_json:
        typer.echo(_json.dumps([_row(item) for item in items], indent=2))
        return
    if not items:
        console.print(f"[dim]No such artifact in the space '{space}'.[/dim]")
        return
    _print_artifacts(items, f"Artifacts of the space {space}")
    counts: dict[str, int] = {}
    for item in items:
        kind = _kind(item) or ""
        counts[kind] = counts.get(kind, 0) + 1
    summary = ", ".join(f"{n} {kind}" for kind, n in sorted(counts.items()))
    console.print(f"{len(items)} artifacts: {summary}.", highlight=False)
    if others:
        console.print(
            f"[dim]{others} other items of the space are not artifacts and are not listed.[/dim]"
        )


@app.command(name="get")
def artifacts_get(
    uid: str = typer.Argument(..., help="The artifact's uid."),
    raw: Optional[str] = typer.Option(
        None,
        "--raw",
        help="Write its raw content to this file, or to stdout with '-': the deck's "
        "YAML specification, the notebook's .ipynb JSON, the document's Lexical "
        "state JSON, the spreadsheet's workbook JSON.",
    ),
    as_json: bool = typer.Option(False, "--json", help="Print its record as JSON."),
    api_key: Optional[str] = typer.Option(None, "--api-key", help="Datalayer API key."),
) -> None:
    """Show an artifact's record, or write its raw content with --raw."""
    client = DatalayerClient(api_key=api_key)
    try:
        if raw == "-" and as_json:
            raise SpacesRefused("--raw - writes to stdout: say it without --json.")
        item = _record(client, uid.strip())
        kind = _kind(item) or ""
        content: Optional[str] = None
        if raw is not None:
            answer = client._get_artifact(kind, uid.strip())
            artifact = answer.get("artifact")
            if not answer.get("success") or not isinstance(artifact, dict):
                raise SpacesRefused(
                    f"The content of the {kind} {uid} could not be read: "
                    f"{answer.get('message') or 'no answer'}"
                )
            content = artifact.get("model_s")
            if not isinstance(content, str):
                raise SpacesRefused(f"The {kind} {uid} holds no content.")
    except SpacesRefused as refused:
        _exit(refused)
        return
    if content is not None and raw is not None:
        if raw == "-":
            sys.stdout.write(content)
            sys.stdout.flush()
            return
        Path(raw).write_text(content, encoding="utf-8")
        if not as_json:
            console.print(
                f"The content of the {kind} {uid} is written to {raw}.", highlight=False
            )
    if as_json:
        typer.echo(_json.dumps(item, indent=2, sort_keys=True))
        return
    if raw is not None:
        return
    row = _row(item)
    table = Table(title=f"{kind.capitalize()} {row['uid']}", show_header=False)
    table.add_column("Field", style="magenta")
    table.add_column("Value", overflow="fold")
    for label, value in (
        ("UID", row["uid"]),
        ("Type", row["type"]),
        ("Name", row["name"]),
        ("Description", row["description"]),
        ("Created", item.get("creation_ts_dt")),
        ("Last modified", row["last_modified"]),
    ):
        table.add_row(label, str(value or "-"))
    console.print(table)


@app.command(name="update")
def artifacts_update(
    uid: str = typer.Argument(..., help="The artifact's uid."),
    name: Optional[str] = typer.Option(None, "--name", help="Its new name."),
    description: Optional[str] = typer.Option(
        None, "--description", help="Its new description."
    ),
    file: Optional[str] = typer.Option(
        None, "--file", "-f", help=_FILE_HELP + " It replaces the content it has."
    ),
    api_key: Optional[str] = typer.Option(None, "--api-key", help="Datalayer API key."),
) -> None:
    """Change an artifact's name, description and/or raw content."""
    client = DatalayerClient(api_key=api_key)
    try:
        if name is None and description is None and file is None:
            raise SpacesRefused(
                "Say what changes: --name, --description and/or --file."
            )
        if name is not None and not name.strip():
            raise SpacesRefused("An artifact's name is not empty.")
        item = _record(client, uid.strip())
        kind = _kind(item) or ""
        content = _checked(kind, _read_content(file)) if file else None
        if name is not None or description is not None:
            # The spacer sets the name and the description together: the one
            # not said is sent as it is.
            answer = client._update_artifact(
                kind,
                uid.strip(),
                name.strip() if name is not None else str(item.get("name_t") or ""),
                description
                if description is not None
                else str(item.get("description_t") or ""),
            )
            if not answer.get("success"):
                raise SpacesRefused(
                    f"The {kind} {uid} was not renamed or described: "
                    f"{answer.get('message') or 'no answer'}"
                )
        if content is not None:
            answer = client._update_artifact_content(kind, uid.strip(), content)
            if not answer.get("success"):
                raise SpacesRefused(
                    f"The content of the {kind} {uid} was not replaced: "
                    f"{answer.get('message') or 'no answer'}"
                )
    except SpacesRefused as refused:
        _exit(refused)
        return
    console.print(f"[green]The {kind} {uid} is updated.[/green]", highlight=False)


@app.command(name="rm")
def artifacts_rm(
    uids: list[str] = typer.Argument(None, help="The uids of the artifacts to remove."),
    space: Optional[str] = typer.Option(
        None, "--space", "-s", help=_SPACE_HELP + " With --older-than."
    ),
    older_than: Optional[str] = typer.Option(
        None,
        "--older-than",
        help="Remove every artifact of --space last modified longer ago than this: 2d, 12h, 1w.",
    ),
    types: list[ArtifactKind] = typer.Option(
        [],
        "--type",
        "-t",
        help="With --older-than, only artifacts of this type. Repeatable.",
    ),
    yes: bool = typer.Option(False, "--yes", "-y", help="Remove without asking."),
    dry_run: bool = typer.Option(
        False, "--dry-run", help="Print what would be removed, and remove nothing."
    ),
    api_key: Optional[str] = typer.Option(None, "--api-key", help="Datalayer API key."),
) -> None:
    """
    Remove artifacts: by uid, or every one of a space older than a duration.

    Lists what it removes and asks first, unless --yes.
    """
    named = [uid.strip() for uid in uids or [] if uid.strip()]
    client = DatalayerClient(api_key=api_key)
    try:
        if named and (space is not None or older_than is not None or types):
            raise SpacesRefused(
                "Name the artifacts by uid, or say --space with --older-than: not both."
            )
        if not named:
            if space is None or older_than is None:
                raise SpacesRefused(
                    "Say what to remove: uids, or --space SPACE --older-than DURATION."
                )
            age = _duration(older_than)
            space_uid = _space_uid(client, _Me(client), space)
            items, _ = _listed(client, space_uid, space, _kinds(types), age)
        else:
            with ThreadPoolExecutor(max_workers=_CONCURRENCY) as pool:
                read = list(pool.map(lambda uid: _safely(_record, client, uid), named))
            refusals = [str(each) for each in read if isinstance(each, SpacesRefused)]
            if refusals:
                raise SpacesRefused("Nothing is removed. " + " ".join(refusals))
            items = [each for each in read if isinstance(each, dict)]
    except SpacesRefused as refused:
        _exit(refused)
        return
    if not items:
        console.print("[dim]No artifact to remove.[/dim]")
        return
    _print_artifacts(items, f"{len(items)} artifacts to remove")
    if dry_run:
        console.print("[dim]Dry run: nothing is removed.[/dim]")
        return
    if not yes and not typer.confirm(f"Remove these {len(items)} artifacts?"):
        console.print("Nothing is removed.")
        return
    uids_to_remove = [str(item.get("uid")) for item in items]
    with ThreadPoolExecutor(max_workers=_CONCURRENCY) as pool:
        answers = list(pool.map(client._delete_space_item, uids_to_remove))
    failed = [
        (uid, answer.get("message") or "no answer")
        for uid, answer in zip(uids_to_remove, answers)
        if not answer.get("success")
    ]
    removed = len(uids_to_remove) - len(failed)
    console.print(f"[green]{removed} artifacts removed.[/green]", highlight=False)
    if failed:
        for uid, said in failed:
            console.print(f"[red]{uid} is not removed: {said}[/red]", highlight=False)
        raise typer.Exit(1)


def _safely(read: Any, client: Any, uid: str) -> Any:
    """What ``read`` answers, or the refusal it raised, to gather them all."""
    try:
        return read(client, uid)
    except SpacesRefused as refused:
        return refused
