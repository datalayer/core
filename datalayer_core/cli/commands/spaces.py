# Copyright (c) 2023-2025 Datalayer, Inc.
# Distributed under the terms of the Modified BSD License.

"""Spaces commands: list, create and share spaces, and what they hold."""

import json as _json
import re
from enum import Enum
from typing import Any, Optional

import typer
from rich.console import Console
from rich.table import Table

from datalayer_core.client.client import DatalayerClient
from datalayer_core.mixins.spaces import SHARING_KINDS, SHARING_LEVELS

app = typer.Typer(
    name="spaces",
    help="List, create and share your spaces, and what they hold.",
    invoke_without_command=True,
)

#: A uid, as the platform writes one: 26 letters and digits.
_UID = re.compile(r"^[0-9A-HJKMNP-TV-Z]{26}$", re.IGNORECASE)

#: What each level lets somebody do, as the web application says it.
_LEVEL_WORDS = {"view": "Can view", "update": "Can edit", "execute": "Can run"}

#: The kinds a space's items are listed under; a document is kept as either.
_ITEM_KINDS = {"lexical": "document"}

_SPACE_HELP = (
    "The space: its uid, its handle when it is yours, "
    "or ACCOUNT/HANDLE for a space of somebody else or of an organization."
)

console = Console()


class SpacesRefused(Exception):
    """A spaces command that cannot go on, with the sentence to print."""


class ArtifactKind(str, Enum):
    """What is created in a space."""

    NOTEBOOK = "notebook"
    DOCUMENT = "document"
    SPREADSHEET = "spreadsheet"
    DECK = "deck"


class SharingLevel(str, Enum):
    """What somebody a space is shared with may do."""

    VIEW = "view"
    UPDATE = "update"
    EXECUTE = "execute"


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


def _is_uid(said: str) -> bool:
    """Whether this is written as a uid rather than as a handle."""
    return bool(_UID.match(said))


def _exit(refused: SpacesRefused) -> None:
    """Print a refusal in red and exit 1."""
    console.print(f"[red]{refused}[/red]", highlight=False)
    raise typer.Exit(1)


class _Me:
    """The caller and their teams and organizations, read once when asked."""

    def __init__(self, client: Any) -> None:
        self._client = client
        self._answer: Optional[dict[str, Any]] = None

    def _read(self) -> dict[str, Any]:
        if self._answer is None:
            answer = self._client._get_memberships()
            if not answer.get("success"):
                raise SpacesRefused(
                    "Your teams and organizations could not be read: "
                    f"{answer.get('message') or 'no answer'}"
                )
            self._answer = answer
        return self._answer

    def handle(self) -> str:
        """The caller's own handle."""
        handle = str((self._read().get("profile") or {}).get("handle_s") or "")
        if not handle:
            raise SpacesRefused("Your handle could not be read: name the space by uid.")
        return handle

    def member(self, kind: str, said: str) -> str:
        """The uid of the team or organization of the caller's with this handle."""
        mine = [
            m
            for m in self._read().get("memberships") or []
            if str(m.get("type") or "").lower() == kind
        ]
        found = [m for m in mine if str(m.get("handle") or "").lower() == said.lower()]
        if not found:
            names = ", ".join(
                sorted(str(m.get("handle") or m.get("uid")) for m in mine)
            )
            raise SpacesRefused(
                f"You are not a member of a {kind} with the handle '{said}'. "
                + (f"Your {kind}s: {names}. " if names else f"You are in no {kind}. ")
                + f"Name another {kind} by its uid."
            )
        if len(found) > 1:
            uids = ", ".join(str(m.get("uid")) for m in found)
            raise SpacesRefused(
                f"Several of your {kind}s have the handle '{said}': name one by its uid ({uids})."
            )
        return str(found[0]["uid"])


def _space_uid(client: Any, me: _Me, said: str) -> str:
    """The uid of the space named: a uid as it is, a handle looked up once."""
    said = said.strip()
    if _is_uid(said):
        return said.upper()
    account, slash, handle = said.rpartition("/")
    if slash and (not account or not handle or "/" in account):
        raise SpacesRefused(
            f"A space is named by its uid, its handle, or ACCOUNT/HANDLE, not '{said}'."
        )
    account = account.lstrip("@") or me.handle()
    answer = client._get_space_by_handle(account, handle)
    space = answer.get("space")
    if not answer.get("success"):
        raise SpacesRefused(
            f"The space '{said}' could not be read: {answer.get('message') or 'no answer'}"
        )
    if not space or not space.get("uid"):
        raise SpacesRefused(
            f"There is no space '{handle}' of {account} that you may open."
        )
    return str(space["uid"])


def _principal_uid(client: Any, me: _Me, kind: str, said: str) -> str:
    """The uid of who a space is shared with: a uid as it is, a handle looked up."""
    said = said.strip().lstrip("@")
    if not said:
        raise SpacesRefused(f"A {kind} is named by its uid or its handle.")
    if _is_uid(said):
        return said.upper()
    if kind != "user":
        return me.member(kind, said)
    answer = client._get_public_profile(said)
    if not answer.get("success"):
        raise SpacesRefused(
            f"Who '{said}' is could not be read: {answer.get('message') or 'no answer'}"
        )
    profile = answer.get("profile") or {}
    if not profile.get("uid"):
        raise SpacesRefused(f"Nobody on Datalayer has the handle '{said}'.")
    return str(profile["uid"])


def _shared_at(
    access: dict[str, Any],
    level: Optional[str],
    principals: list[tuple[str, str]],
    remove: bool,
) -> dict[str, Any]:
    """The lists to send so each principal is at ``level``, or at none.

    Each is at one level: named at another, it moves. Only the lists of the
    kinds named are sent; the others are kept as they are.
    """
    kinds = sorted({kind for kind, _ in principals})
    said: dict[str, dict[str, list[str]]] = {
        each: {
            SHARING_KINDS[kind]: [
                str(uid)
                for uid in (access.get(each) or {}).get(SHARING_KINDS[kind]) or []
            ]
            for kind in kinds
        }
        for each in SHARING_LEVELS
    }
    for kind, uid in principals:
        held = False
        for each in SHARING_LEVELS:
            names = said[each][SHARING_KINDS[kind]]
            if uid in names:
                held = True
                names.remove(uid)
        if remove and not held:
            raise SpacesRefused(f"The space is not shared with the {kind} {uid}.")
        if not remove and level is not None:
            said[level][SHARING_KINDS[kind]].append(uid)
    return said


def _print_sharing(space: str, access: dict[str, Any]) -> None:
    """Render who a space is shared with, the most they may do first."""
    rows = [
        (level, kind, str(uid))
        for level in reversed(SHARING_LEVELS)
        for kind, field in SHARING_KINDS.items()
        for uid in (access.get(level) or {}).get(field) or []
    ]
    if not rows:
        console.print(f"Space {space} is shared with nobody.", highlight=False)
        return
    table = Table(title=f"Space {space} is shared with")
    table.add_column("Kind", style="magenta")
    table.add_column("UID", overflow="fold")
    table.add_column("Level", style="cyan")
    table.add_column("May")
    for level, kind, uid in rows:
        table.add_row(kind, uid, level, _LEVEL_WORDS[level])
    console.print(table)


def _print_shared(listing: dict[str, Any]) -> None:
    """Render what other people shared with the caller."""
    spaces = listing.get("spaces") or []
    items = listing.get("items") or []
    if not spaces and not items:
        console.print("[dim]Nothing is shared with you.[/dim]")
        return
    if spaces:
        table = Table(title="🪐 Spaces shared with you")
        table.add_column("Name", style="cyan")
        table.add_column("Handle", overflow="fold")
        table.add_column("Account")
        table.add_column("UID", style="dim", overflow="fold")
        table.add_column("Level", style="magenta")
        table.add_column("Through")
        for space in spaces:
            table.add_row(
                str(space.get("name") or ""),
                str(space.get("handle") or ""),
                str(space.get("accountHandle") or ""),
                str(space.get("uid") or ""),
                str(space.get("role") or ""),
                str(space.get("via") or ""),
            )
        console.print(table)
    if items:
        table = Table(title="Items shared with you")
        table.add_column("Kind", style="magenta")
        table.add_column("Name", style="cyan")
        table.add_column("UID", style="dim", overflow="fold")
        table.add_column("Space")
        table.add_column("Level", style="magenta")
        table.add_column("Through")
        for item in items:
            table.add_row(
                str(item.get("type") or ""),
                str(item.get("name") or ""),
                str(item.get("uid") or ""),
                str(item.get("spaceHandle") or "-"),
                str(item.get("role") or ""),
                str(item.get("via") or ""),
            )
        console.print(table)
    if listing.get("nextCursor"):
        counts = listing.get("counts") or {}
        total = sum(int(n) for kind, n in counts.items() if kind != "space")
        console.print(
            f"[dim]The first {len(items)} of {total} items. "
            "List one space's with: datalayer spaces items SPACE.[/dim]"
        )


def _item_kind(item: dict[str, Any]) -> str:
    """The kind an item is listed under."""
    kind = str(item.get("type_s") or "")
    return _ITEM_KINDS.get(kind, kind)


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
    """List, create and share your spaces, and what they hold."""
    if ctx.invoked_subcommand is None:
        typer.echo(ctx.get_help())


@app.command(name="ls")
def spaces_ls(
    shared: bool = typer.Option(
        False,
        "--shared",
        help="List what other people shared with you instead: the spaces, and the items they hold.",
    ),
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
    """List your spaces, or with --shared what other people shared with you.

    --shared lists the spaces shared with you, with one of your teams or with
    one of your organizations, and the notebooks, documents, spreadsheets and
    decks they hold, each with what you may do (view, update, execute).
    """
    client = DatalayerClient(api_key=api_key)
    if shared:
        listing = client._list_shared_with_me()
        if not listing.get("success"):
            console.print(
                "[red]Could not list what is shared with you: "
                f"{listing.get('message') or 'no answer'}[/red]"
            )
            raise typer.Exit(1)
        if as_json:
            typer.echo(
                _json.dumps(
                    {
                        key: listing.get(key)
                        for key in ("spaces", "items", "counts", "nextCursor")
                    },
                    indent=2,
                    sort_keys=True,
                )
            )
            return
        _print_shared(listing)
        return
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
    """Create a space.

    Yours unless --team or --organization names who owns it. To keep a space
    yours and let a team work in it, create it and then share it:
    `datalayer spaces share SPACE --team TEAM --level update`.
    """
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


@app.command(name="items")
def spaces_items(
    space: str = typer.Argument(..., help=_SPACE_HELP),
    as_json: bool = typer.Option(
        False,
        "--json",
        help="Print the items as JSON.",
    ),
    api_key: Optional[str] = typer.Option(
        None,
        "--api-key",
        help="Datalayer API key.",
    ),
) -> None:
    """List what a space holds: its notebooks, documents, spreadsheets and decks.

    Of a space of yours, or of one shared with you: you are listed what you
    may open.
    """
    client = DatalayerClient(api_key=api_key)
    try:
        space_uid = _space_uid(client, _Me(client), space)
        answer = client._list_space_items(space_uid)
        if not answer.get("success"):
            raise SpacesRefused(
                f"Could not list the items of the space '{space}': "
                f"{answer.get('message') or 'no answer'}"
            )
    except SpacesRefused as refused:
        _exit(refused)
        return
    items = [item for item in answer.get("items") or [] if isinstance(item, dict)]
    if as_json:
        typer.echo(_json.dumps(items, indent=2, sort_keys=True))
        return
    if not items:
        console.print(f"[dim]No items in the space '{space}' that you may open.[/dim]")
        console.print(
            "Create one with [cyan]datalayer spaces new KIND NAME --space SPACE[/cyan]."
        )
        return
    table = Table(title=f"Items of the space {space}")
    table.add_column("Kind", style="magenta")
    table.add_column("Name", style="cyan")
    table.add_column("UID", style="dim", overflow="fold")
    for item in items:
        table.add_row(
            _item_kind(item), str(item.get("name_t") or ""), str(item.get("uid") or "")
        )
    console.print(table)


@app.command(name="new")
def spaces_new(
    kind: ArtifactKind = typer.Argument(
        ..., help="What to create: notebook, document, spreadsheet or deck."
    ),
    name: str = typer.Argument(..., help="Its name."),
    space: str = typer.Option(..., "--space", "-s", help=_SPACE_HELP),
    description: str = typer.Option(
        "",
        "--description",
        help="What it is for.",
    ),
    as_json: bool = typer.Option(
        False,
        "--json",
        help="Print what was created as JSON.",
    ),
    api_key: Optional[str] = typer.Option(
        None,
        "--api-key",
        help="Datalayer API key.",
    ),
) -> None:
    """Create a notebook, a document, a spreadsheet or a deck in a space.

    It starts with what a new one has in the web application: the starter
    notebook, document or deck, a spreadsheet with a small table and a total.
    In a space of yours, or in one shared with you to update.
    """
    if not name.strip():
        _exit(SpacesRefused(f"A {kind.value} needs a name."))
        return
    client = DatalayerClient(api_key=api_key)
    try:
        space_uid = _space_uid(client, _Me(client), space)
        answer = client._create_space_artifact(
            kind.value, space_uid, name.strip(), description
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
                    "kind": kind.value,
                    "uid": artifact["uid"],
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


@app.command(name="share")
def spaces_share(
    space: str = typer.Argument(..., help=_SPACE_HELP),
    team: list[str] = typer.Option(
        [],
        "--team",
        "-t",
        help="A team, by uid, or by handle when you are a member of it. Repeatable.",
    ),
    organization: list[str] = typer.Option(
        [],
        "--organization",
        "-o",
        help="An organization, by uid, or by handle when you are a member of it. Repeatable.",
    ),
    user: list[str] = typer.Option(
        [], "--user", "-u", help="A person, by uid or handle. Repeatable."
    ),
    level: Optional[SharingLevel] = typer.Option(
        None,
        "--level",
        "-l",
        help=(
            "What they may do: view (open and read what it holds), update (also "
            "change it and add to it) or execute (also run it; opening a document "
            "asks for it)."
        ),
    ),
    remove: bool = typer.Option(
        False, "--remove", help="Share it with them no more, at any level."
    ),
    show: bool = typer.Option(
        False, "--show", help="Show who it is shared with, and change nothing."
    ),
    as_json: bool = typer.Option(
        False, "--json", help="Print who it is shared with as JSON."
    ),
    api_key: Optional[str] = typer.Option(
        None,
        "--api-key",
        help="Datalayer API key.",
    ),
) -> None:
    """Share a space with a team, an organization or a person.

    The space stays yours: they reach it, and everything it holds, at the
    level you say, and list it with `datalayer spaces ls --shared`. Naming
    nobody shows who it is shared with. Each is at one level: naming them
    again moves them. A team or an organization you share with is of an
    organization you are a member of. Yours to say as the space's owner.
    """
    asked = [("team", t) for t in team]
    asked += [("organization", o) for o in organization]
    asked += [("user", u) for u in user]
    client = DatalayerClient(api_key=api_key)
    try:
        if show and (asked or remove or level is not None):
            raise SpacesRefused("--show changes nothing: say it alone.")
        if remove and not asked:
            raise SpacesRefused(
                "Say who it is shared with no more: --team, --organization or --user."
            )
        if remove and level is not None:
            raise SpacesRefused("--remove is at any level: say it without --level.")
        if asked and not remove and level is None:
            raise SpacesRefused(
                "Say what they may do: --level view, update or execute."
            )
        if level is not None and not asked:
            raise SpacesRefused(
                "Say who it is shared with: --team, --organization or --user."
            )
        me = _Me(client)
        space_uid = _space_uid(client, me, space)
        named = [(kind, _principal_uid(client, me, kind, who)) for kind, who in asked]
        kept = _sharing_of(client._space_sharing(space_uid), space)
        if named:
            said = _shared_at(
                kept.get("access") or {},
                level.value if level is not None else None,
                named,
                remove,
            )
            kept = _sharing_of(client._share_space(space_uid, said), space)
    except SpacesRefused as refused:
        _exit(refused)
        return
    access = kept.get("access") or {}
    if as_json:
        typer.echo(
            _json.dumps(
                {"space_uid": space_uid, "access": access}, indent=2, sort_keys=True
            )
        )
        return
    _print_sharing(space, access)


def _sharing_of(answer: dict[str, Any], space: str) -> dict[str, Any]:
    """The sharing an answer carries, or the refusal it is."""
    sharing = answer.get("sharing")
    if answer.get("success") and isinstance(sharing, dict):
        return sharing
    said = str(answer.get("message") or "no answer")
    if said == "Not authorized to manage space sharing.":
        raise SpacesRefused(
            f"Only the owner of the space '{space}' says who it is shared with."
        )
    raise SpacesRefused(
        f"The sharing of the space '{space}' could not be read or changed: {said}"
    )
