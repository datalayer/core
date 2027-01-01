# Copyright (c) 2023-2025 Datalayer, Inc.
# Distributed under the terms of the Modified BSD License.

"""Organizations commands: list your organizations, grant and take back a member's role."""

import json as _json
import os
from typing import Any, Optional

import requests
import typer
from rich.console import Console
from rich.table import Table

from datalayer_core.cli.commands.authn import _fetch_memberships
from datalayer_core.cli.commands.users import _account_uid, _iam_headers, _say_refusal
from datalayer_core.client.client import DatalayerClient
from datalayer_core.utils.urls import DatalayerURLs

app = typer.Typer(
    name="organizations",
    help="List your organizations.",
    invoke_without_command=True,
)

console = Console()


def _is_owner(roles: list[str]) -> bool:
    """Return whether the given roles indicate organization ownership."""
    return any(
        (role or "").lower() in ("organization_owner", "owner")
        or (role or "").lower().endswith("_owner")
        for role in roles
    )


def _print_organizations(memberships: list[dict[str, Any]]) -> None:
    """Render a table of the user's organizations with roles and ownership."""
    orgs = [m for m in memberships if (m.get("type") or "").lower() == "organization"]
    if not orgs:
        console.print("[dim]No organization memberships.[/dim]")
        return

    table = Table(title="🏢 Organizations")
    table.add_column("Handle", style="cyan")
    table.add_column("Name")
    table.add_column("UID")
    table.add_column("Roles")
    table.add_column("Owner", justify="center")
    for org in orgs:
        roles = org.get("roles_ss") or []
        owner = "✔" if _is_owner(roles) else "-"
        table.add_row(
            str(org.get("handle") or ""),
            str(org.get("name") or ""),
            str(org.get("uid") or ""),
            ", ".join(roles) or "-",
            owner,
        )
    console.print(table)


def _run_organizations_ls(
    iam_url: Optional[str],
    api_key: Optional[str],
    as_json: bool,
) -> None:
    """Fetch memberships and print the user's organizations."""
    urls = DatalayerURLs.from_environment(iam_url=iam_url)
    access_token = api_key or os.environ.get("DATALAYER_API_KEY")
    if not access_token:
        console.print(
            "[red]No API key available. Use --api-key or set DATALAYER_API_KEY.[/red]"
        )
        raise typer.Exit(1)

    memberships = _fetch_memberships(urls.iam_url, access_token)
    if memberships is None:
        console.print("[red]Failed to fetch organizations from IAM service.[/red]")
        raise typer.Exit(1)

    orgs = [m for m in memberships if (m.get("type") or "").lower() == "organization"]
    if as_json:
        typer.echo(_json.dumps(orgs, indent=2, sort_keys=True))
        return

    _print_organizations(memberships)


@app.command(name="ls")
def organizations_ls(
    iam_url: Optional[str] = typer.Option(
        None,
        "--iam-url",
        help="Datalayer IAM server URL",
    ),
    api_key: Optional[str] = typer.Option(
        None,
        "--api-key",
        help="User API key",
    ),
    as_json: bool = typer.Option(
        False,
        "--json",
        help="Print raw JSON organizations response.",
    ),
) -> None:
    """List your organizations."""
    _run_organizations_ls(iam_url=iam_url, api_key=api_key, as_json=as_json)


@app.callback(invoke_without_command=True)
def organizations_root(
    ctx: typer.Context,
    iam_url: Optional[str] = typer.Option(
        None,
        "--iam-url",
        help="Datalayer IAM server URL",
    ),
    api_key: Optional[str] = typer.Option(
        None,
        "--api-key",
        help="User API key",
    ),
    as_json: bool = typer.Option(
        False,
        "--json",
        help="Print raw JSON organizations response.",
    ),
) -> None:
    """List your organizations."""
    if ctx.invoked_subcommand is not None:
        return
    _run_organizations_ls(iam_url=iam_url, api_key=api_key, as_json=as_json)


# ---------------------------------------------------------------------------
# The roles of an organization's members
# ---------------------------------------------------------------------------

members_app = typer.Typer(
    name="members",
    help="Grant and take back the roles of an organization's members.",
    no_args_is_help=True,
)
app.add_typer(members_app, name="members")

#: The roles an owner grants to a member, by the short name the command line takes. Membership
#: itself is not one: it is given by adding the person and taken by removing them.
GRANTED_ROLES = {
    "owner": "organization_owner",
    "admin": "organization_admin",
    "security-auditor": "organization_security_auditor",
    "usage-reviewer": "organization_usage_reviewer",
}


def _role_id(role: str) -> str:
    """
    Give IAM's id of a role named by its short name or by that id; exit 1 for any other.
    """
    named = role.strip().lower()
    if named in GRANTED_ROLES:
        return GRANTED_ROLES[named]
    if named in GRANTED_ROLES.values():
        return named
    console.print(
        f"[red]{role} is not a role an owner grants: {', '.join(GRANTED_ROLES)}.[/red]"
    )
    raise typer.Exit(1)


def _role_name(role_id: str) -> str:
    """
    A role as a sentence says it: `organization_security_auditor` is a security auditor.
    """
    return role_id.removeprefix("organization_").replace("_", " ")


def _organization_uid(client: DatalayerClient, organization: str) -> str:
    """
    The uid of an organization named by its uid or, among your own, by its handle.
    """
    if (
        len(organization) == 26
        and organization.isalnum()
        and organization.upper() == organization
    ):
        return organization
    memberships = _fetch_memberships(client.urls.iam_url, client._get_api_key())
    if memberships is None:
        console.print("[red]Failed to fetch organizations from IAM service.[/red]")
        raise typer.Exit(1)
    for membership in memberships:
        if (membership.get("type") or "").lower() == "organization" and str(
            membership.get("handle") or ""
        ) == organization:
            return str(membership.get("uid") or "")
    console.print(
        f"[red]You are not a member of an organization named {organization}.[/red]"
    )
    raise typer.Exit(1)


def _change_role(
    organization: str,
    member: str,
    role: str,
    api_key: Optional[str],
    as_json: bool,
    grant: bool,
) -> None:
    """
    Grant a role to a member of an organization, or take it back: one call to IAM.
    """
    role_id = _role_id(role)
    client = DatalayerClient(api_key=api_key)
    organization_uid = _organization_uid(client, organization)
    member_uid = _account_uid(client, member)
    response = requests.request(
        "POST" if grant else "DELETE",
        f"{client.urls.iam_url}/api/iam/v1/organizations/{organization_uid}"
        f"/members/{member_uid}/roles/{role_id}",
        headers=_iam_headers(client),
        timeout=30,
    )
    if not response.ok:
        _say_refusal(response)
    if as_json:
        typer.echo(
            _json.dumps(
                {
                    "organization": organization_uid,
                    "member": member_uid,
                    "role": role_id,
                    "granted": grant,
                }
            )
        )
        return
    name = _role_name(role_id)
    article = "an" if name[0] in "aeiou" else "a"
    said = "is now" if grant else "is no longer"
    console.print(f"{member} {said} {article} {name} of {organization}.")


_ORGANIZATION = typer.Argument(..., help="The organization: its handle or its uid.")
_MEMBER = typer.Argument(..., help="The member: their handle or their uid.")
_ROLE = typer.Argument(
    ..., help="The role: owner, admin, security-auditor or usage-reviewer."
)
_API_KEY = typer.Option(None, "--api-key", help="User API key")
_AS_JSON = typer.Option(False, "--json", help="Print what was done as JSON.")


@members_app.command(name="grant")
def members_grant(
    organization: str = _ORGANIZATION,
    member: str = _MEMBER,
    role: str = _ROLE,
    api_key: Optional[str] = _API_KEY,
    as_json: bool = _AS_JSON,
) -> None:
    """Grant a role to a member of an organization."""
    _change_role(organization, member, role, api_key, as_json, grant=True)


@members_app.command(name="revoke")
def members_revoke(
    organization: str = _ORGANIZATION,
    member: str = _MEMBER,
    role: str = _ROLE,
    api_key: Optional[str] = _API_KEY,
    as_json: bool = _AS_JSON,
) -> None:
    """Take a role back from a member of an organization."""
    _change_role(organization, member, role, api_key, as_json, grant=False)
