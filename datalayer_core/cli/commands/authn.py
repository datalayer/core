# Copyright (c) 2023-2025 Datalayer, Inc.
# Distributed under the terms of the Modified BSD License.

"""Authentication commands for Datalayer CLI - Refactored to use Client."""

import asyncio
import base64
import json
import os
import threading
import time
from datetime import datetime, timezone
from typing import Any, Optional

import questionary
import requests
import typer
from rich.console import Console

from datalayer_core.authn import AuthenticationManager, TokenStorageError
from datalayer_core.utils.network import find_http_port
from datalayer_core.utils.urls import DatalayerURLs

# Create a Typer app for auth commands
app = typer.Typer(
    name="auth",
    help="Sign in, sign out and show who you are.",
    invoke_without_command=True,
)

#: `datalayer sign in` / `datalayer sign out`: the root's way in and out, `sign`
#: the command and the direction its subcommand.
sign_app = typer.Typer(
    name="sign",
    help="Sign in to a Datalayer server, or out of it.",
    no_args_is_help=True,
)

console = Console()


@app.callback()
def auth_callback(ctx: typer.Context) -> None:
    """Authentication commands."""
    if ctx.invoked_subcommand is None:
        typer.echo(ctx.get_help())


def _fetch_memberships(
    iam_url: str, token: Optional[str]
) -> Optional[list[dict[str, Any]]]:
    """Fetch the authenticated user's organization/team memberships."""
    if not token:
        return None
    try:
        response = requests.get(
            f"{iam_url}/api/iam/v1/memberships",
            headers={"Authorization": f"Bearer {token}"},
            timeout=10,
        )
        if response.status_code != 200:
            return None
        data = response.json()
        if not data.get("success", True):
            return None
        return data.get("memberships") or []
    except Exception:
        return None


def _refusal(error: Exception) -> str:
    """IAM's answer to a refused key, in a few words (e.g. 401 Unauthorized)."""
    response = getattr(error, "response", None)
    if response is not None and getattr(response, "status_code", None):
        return f"{response.status_code} {response.reason_phrase}"
    return str(error)


def _decode_jwt_claims(token: str) -> Optional[dict[str, Any]]:
    """Decode JWT claims without verifying signature (display purpose only)."""
    try:
        parts = token.split(".")
        if len(parts) < 2:
            return None
        payload = parts[1]
        padding = "=" * (-len(payload) % 4)
        decoded = base64.urlsafe_b64decode(payload + padding)
        claims = json.loads(decoded.decode("utf-8"))
        return claims if isinstance(claims, dict) else None
    except Exception:
        return None


def _coerce_unix_timestamp(value: Any) -> Optional[int]:
    try:
        if value is None:
            return None
        if isinstance(value, bool):
            return None
        if isinstance(value, (int, float)):
            return int(value)
        if isinstance(value, str):
            return int(float(value.strip()))
    except Exception:
        return None
    return None


def _format_unix_timestamp(ts: Optional[int]) -> str:
    if ts is None:
        return "unknown"
    try:
        return datetime.fromtimestamp(ts, tz=timezone.utc).strftime(
            "%Y-%m-%dT%H:%M:%SZ"
        )
    except Exception:
        return "unknown"


def _format_duration(seconds: int) -> str:
    seconds = max(0, seconds)
    days, remainder = divmod(seconds, 86400)
    hours, remainder = divmod(remainder, 3600)
    minutes, _ = divmod(remainder, 60)
    chunks = []
    if days:
        chunks.append(f"{days}d")
    if hours:
        chunks.append(f"{hours}h")
    if minutes or not chunks:
        chunks.append(f"{minutes}m")
    return " ".join(chunks)


def _expiration_status(exp_ts: Optional[int]) -> str:
    if exp_ts is None:
        return "[red]unknown[/red]"

    now = int(time.time())
    remaining = exp_ts - now
    if remaining <= 0:
        return f"[red]expired {_format_duration(abs(remaining))} ago[/red]"
    if remaining <= 900:
        return f"[red]{_format_duration(remaining)} remaining[/red]"
    if remaining <= 86400:
        return f"[yellow]{_format_duration(remaining)} remaining[/yellow]"
    return f"[green]{_format_duration(remaining)} remaining[/green]"


@app.command("in")
def login(
    api_key: Optional[str] = typer.Option(
        None,
        "--api-key",
        help="User API key",
    ),
    handle: Optional[str] = typer.Option(
        None,
        "--handle",
        help="Handle (username) for credentials authentication",
    ),
    password: Optional[str] = typer.Option(
        None,
        "--password",
        help="Password for credentials authentication",
    ),
    no_browser: bool = typer.Option(
        False,
        "--no-browser",
        help="Use CLI-only authentication (no browser)",
    ),
) -> None:
    """
    Sign in to a Datalayer server.

    Examples
    --------
    Token authentication::

        datalayer sign in --api-key YOUR_TOKEN

    Credentials authentication::

        datalayer sign in --handle user@example.com --password secret

    Browser OAuth (default)::

        datalayer sign in

    CLI-only mode::

        datalayer sign in --no-browser
    """
    try:
        # Use DatalayerURLs for proper URL configuration
        urls = DatalayerURLs.from_environment()

        # Initialize Client authentication manager
        auth = AuthenticationManager(urls.iam_url)

        # Determine authentication method
        access_token = api_key or os.environ.get("DATALAYER_API_KEY")

        if access_token:
            # Token-based authentication
            console.print("🔑 Authenticating with provided token...")
            asyncio.run(_login_with_token(auth, access_token, urls.iam_url))

        elif handle and password:
            # Credentials-based authentication
            console.print(f"👤 Authenticating as {handle}...")
            asyncio.run(_login_with_credentials(auth, handle, password, urls.iam_url))

        else:
            # Try stored token first
            stored_token = auth.get_stored_token()
            if stored_token:
                console.print("🔑 Found stored token, validating...")
                try:
                    asyncio.run(_login_with_token(auth, stored_token, urls.iam_url))
                    return
                except Exception:
                    console.print(
                        "[yellow]Stored token is invalid, clearing...[/yellow]"
                    )
                    auth.clear_stored_token()

            # Need interactive authentication
            if no_browser:
                # CLI-only mode - ask for credentials
                console.print("[yellow]CLI-only authentication selected[/yellow]")
                credentials = _ask_credentials()

                if credentials.get("credentials_type") == "api_key":
                    asyncio.run(
                        _login_with_api_key(auth, credentials["api_key"], urls.iam_url)
                    )
                else:
                    asyncio.run(
                        _login_with_credentials(
                            auth,
                            credentials["handle"],
                            credentials["password"],
                            urls.iam_url,
                        )
                    )
            else:
                # Browser-based OAuth
                console.print(
                    "[yellow]No API key found. Starting browser-based authentication...[/yellow]"
                )
                _authenticate_with_browser(auth, urls.iam_url)

    except typer.Exit:
        raise
    except Exception as e:
        console.print(f"[red]Login failed: {e}[/red]")
        raise typer.Exit(1)


async def _login_with_api_key(
    auth: AuthenticationManager, api_key: str, server_url: str
) -> None:
    """Login using API key via Client."""
    try:
        user, _ = await auth.login(token=api_key)
        user_handle = user.get("handle_s", user.get("handle", "unknown"))

        console.print(
            f"🎉 Successfully authenticated as [cyan]{user_handle}[/cyan] on [green]{server_url}[/green]"
        )
        console.print(f"🔑 API key saved in {auth.storage.location}")

    except TokenStorageError as e:
        console.print(f"[red]Your API key was accepted but not saved: {e}[/red]")
        raise typer.Exit(1)
    except Exception as e:
        console.print(f"[red]Authentication failed: {e}[/red]")
        console.print("[yellow]Please check your API key and try again.[/yellow]")
        raise typer.Exit(1)


async def _login_with_token(
    auth: AuthenticationManager, token: str, server_url: str
) -> None:
    """Backward-compatible helper for token login path."""
    await _login_with_api_key(auth, token, server_url)


async def _login_with_credentials(
    auth: AuthenticationManager, handle: str, password: str, server_url: str
) -> None:
    """Login using handle/password via Client."""
    try:
        user, _ = await auth.login(handle=handle, password=password)
        user_handle = user.get("handle_s", user.get("handle", "unknown"))

        console.print(
            f"🎉 Successfully authenticated as [cyan]{user_handle}[/cyan] on [green]{server_url}[/green]"
        )
        console.print(f"🔑 API key saved in {auth.storage.location}")

    except TokenStorageError as e:
        console.print(f"[red]You were signed in but your key was not saved: {e}[/red]")
        raise typer.Exit(1)
    except Exception as e:
        console.print(f"[red]Failed to authenticate as {handle} on {server_url}[/red]")
        console.print(f"[red]Error: {e}[/red]")
        raise typer.Exit(1)


def _ask_credentials() -> dict[str, str]:
    """Ask user for login credentials via CLI."""
    questions = [
        {
            "type": "select",
            "name": "credentials_type",
            "message": "How do you want to log in?",
            "choices": [
                {"name": "Username/Password", "value": "password"},
                {"name": "API key", "value": "api_key"},
            ],
        },
        {
            "type": "text",
            "name": "handle",
            "message": "Username:",
            "when": lambda x: x["credentials_type"] == "password",
            "validate": lambda x: True if len(x) > 0 else "Please enter a username",
        },
        {
            "type": "password",
            "name": "password",
            "message": "Password:",
            "when": lambda x: x["credentials_type"] == "password",
            "validate": lambda x: (
                True if len(x) >= 8 else "Password must have at least 8 characters"
            ),
        },
        {
            "type": "password",
            "name": "api_key",
            "message": "API key:",
            "when": lambda x: x["credentials_type"] == "api_key",
            "validate": lambda x: (
                True if len(x) >= 8 else "API key must have at least 8 characters"
            ),
        },
    ]
    return questionary.prompt(questions)


def _launch_browser(port: int) -> None:
    """
    Launch browser in separate thread.
    """

    def target() -> None:
        try:
            import webbrowser

            time.sleep(1)  # Allow server to start
            browser = webbrowser.get()
            if browser:
                browser.open(f"http://localhost:{port}/datalayer/login/cli")
            else:
                console.print(
                    "[yellow]No web browser found. Please manually open:[/yellow]"
                )
                console.print(
                    f"[cyan]http://localhost:{port}/datalayer/login/cli[/cyan]"
                )
        except Exception as e:
            console.print(f"[yellow]Could not launch browser: {e}[/yellow]")
            console.print(
                f"[yellow]Please manually open: http://localhost:{port}/datalayer/login/cli[/yellow]"
            )

    threading.Thread(target=target, daemon=True).start()


def _authenticate_with_browser(auth: AuthenticationManager, server_url: str) -> None:
    """
    Authenticate using browser-based flow.

    Note: This still uses the old HTTP server for OAuth callback.
    TODO: Integrate with Client BrowserAuthStrategy when implemented.
    """
    try:
        port = find_http_port()

        console.print("🌐 Opening browser for authentication...")
        console.print(f"🔗 URL: [cyan]http://localhost:{port}[/cyan]")
        console.print("📋 Please complete authentication in your browser")
        console.print("⌨️  Press CTRL+C to cancel")
        console.print()

        # Launch browser
        _launch_browser(port)

        # Get token from HTTP server. Imported for the browser login alone: the
        # server it starts is a Jupyter one, and imported at the top it made
        # every `datalayer` command load jupyter_server first (about 1 s).
        from datalayer_core.authn.server.http_server import get_token

        result = get_token(server_url, port)

        if result is None:
            console.print("[yellow]Authentication was cancelled or failed[/yellow]")
            raise typer.Exit(1)

        _, token = result

        # The key the page handed back is checked with IAM before it is said
        # to work, and stored (and read back) only once IAM accepts it.
        try:
            user, _ = asyncio.run(auth.login(token=token))
        except TokenStorageError:
            raise
        except Exception as e:
            console.print(
                f"[red]The sign-in page handed back a key {server_url} refused"
                f" ({_refusal(e)}).[/red]"
            )
            console.print("Run 'datalayer sign in' again.")
            raise typer.Exit(1)
        user_handle = user.get("handle_s", user.get("handle", "unknown"))

        console.print(
            f"🎉 Successfully authenticated as [cyan]{user_handle}[/cyan] on [green]{server_url}[/green]"
        )
        console.print(f"🔑 API key saved in {auth.storage.location}")

    except KeyboardInterrupt:
        console.print("\n[yellow]Authentication cancelled by user[/yellow]")
        raise typer.Exit(1)
    except typer.Exit:
        raise
    except TokenStorageError as e:
        console.print(f"[red]You were signed in but your key was not saved: {e}[/red]")
        raise typer.Exit(1)
    except Exception as e:
        console.print(f"[red]Browser authentication failed: {e}[/red]")
        raise typer.Exit(1)


@app.command("out")
def logout() -> None:
    """Sign out of a Datalayer server."""
    try:
        urls = DatalayerURLs.from_environment()
        auth = AuthenticationManager(urls.iam_url)

        asyncio.run(auth.logout())

        console.print(f"👋 Logged out from [green]{urls.iam_url}[/green]")
        console.print("🧹 Stored API key cleared")

    except Exception as e:
        console.print(f"[red]Logout failed: {e}[/red]")
        raise typer.Exit(1)


@app.command()
def whoami(
    token: Optional[str] = typer.Option(
        None,
        "--api-key",
        help="User API key",
    ),
    details: bool = typer.Option(
        False,
        "--details",
        help="Show detailed user information",
    ),
    urls_only: bool = typer.Option(
        False,
        "--urls",
        help="Show only resolved Datalayer service URLs",
    ),
) -> None:
    """Show the authenticated user."""
    try:
        urls = DatalayerURLs.from_environment()

        if urls_only:
            url_items = [
                ("DATALAYER_IAM_URL", urls.iam_url),
                ("DATALAYER_RUNTIMES_URL", urls.runtimes_url),
                ("DATALAYER_SPACER_URL", urls.spacer_url),
                ("DATALAYER_LIBRARY_URL", urls.library_url),
                ("DATALAYER_CONTENTS_URL", urls.contents_url),
                ("DATALAYER_MANAGER_URL", urls.manager_url),
                ("DATALAYER_AI_AGENTS_URL", urls.ai_agents_url),
                ("DATALAYER_AI_INFERENCE_URL", urls.ai_inference_url),
                ("DATALAYER_OTEL_URL", urls.otel_url),
                ("DATALAYER_GROWTH_URL", urls.growth_url),
                ("DATALAYER_SUCCESS_URL", urls.success_url),
                ("DATALAYER_STATUS_URL", urls.status_url),
                ("DATALAYER_SUPPORT_URL", urls.support_url),
                (
                    "DATALAYER_MCP_SERVER_URL",
                    urls.datalayer_mcp_server_url,
                ),
                ("DATALAYER_SCHEDULER_URL", urls.scheduler_url),
            ]
            console.print("[bold]🌐 Defined URLs:[/bold]")
            for env_name, value in sorted(url_items):
                console.print(f"  🌐 {env_name}: [green]{value}[/green]")
            return

        auth = AuthenticationManager(urls.iam_url)

        # Which key answers: --api-key, else DATALAYER_API_KEY, else the one
        # kept from your last sign-in. A given key is never stored (it would
        # replace your sign-in's) and never falls back to the stored one.
        # The environment variables a client reads its key from, in its order.
        env_name = next(
            (
                name
                for name in (
                    "DATALAYER_API_KEY",
                    "TEST_DATALAYER_API_KEY",
                    "DATALAYER_EXTERNAL_TOKEN",
                )
                if os.environ.get(name)
            ),
            None,
        )
        env_key = os.environ.get(env_name) if env_name else None
        if token:
            source = "the --api-key option"
        elif env_name:
            source = f"the {env_name} environment variable"
        else:
            source = "your sign-in"
        given = token or env_key
        if given:
            try:
                user, _ = asyncio.run(auth.login(token=given, no_store=True))
            except Exception:
                console.print(f"[red]The API key from {source} was refused.[/red]")
                raise typer.Exit(1)
        else:
            # The key kept from your last sign-in: none is said as none, and
            # one IAM refuses (revoked or expired) is said as refused.
            stored = auth.get_stored_token()
            if not stored:
                console.print("[yellow]Not authenticated[/yellow]")
                console.print(
                    f"No API key in --api-key, DATALAYER_API_KEY, "
                    f"TEST_DATALAYER_API_KEY or DATALAYER_EXTERNAL_TOKEN, "
                    f"and no sign-in kept in {auth.storage.location}."
                )
                console.print("Run 'datalayer sign in' to authenticate")
                raise typer.Exit(1)
            try:
                user, _ = asyncio.run(auth.login(token=stored, no_store=True))
            except Exception as e:
                console.print(
                    f"[red]Your stored sign-in (in {auth.storage.location}) "
                    f"was refused by {urls.iam_url} ({_refusal(e)}).[/red]"
                )
                console.print("Run 'datalayer sign in' to sign in again.")
                raise typer.Exit(1)

        if user:
            handle = user.get("handle_s", user.get("handle", "unknown"))
            email = user.get("email_s", user.get("email", ""))

            console.print(f"👤 User: [cyan]{handle}[/cyan]")
            # Who you are, by default: your name, your uid and your roles.
            first_name = user.get("first_name_t", "")
            last_name = user.get("last_name_t", "")
            display_name = (
                user.get("display_name_t") or f"{first_name} {last_name}".strip()
            )
            if first_name:
                console.print(f"📝 First Name: {first_name}")
            if last_name:
                console.print(f"📝 Last Name: {last_name}")
            if display_name:
                console.print(f"🏷️  Display Name: {display_name}")
            # The one emoji set on the profile (Settings › Profile).
            emoji = str(user.get("emoji_s") or "").strip()
            if emoji:
                console.print(f"😀 Emoji: {emoji}")
            if email:
                console.print(f"📧 Email: {email}")
            if user.get("uid"):
                console.print(f"🆔 UID: {user.get('uid')}")
            roles = user.get("roles_ss", [])
            if roles:
                console.print(f"🎭 Roles: {', '.join(roles)}")
            signed_in = bool(given and auth.get_stored_token())
            # When the key in use was issued and when it expires.
            key_claims = _decode_jwt_claims(
                given or auth.current_token or auth.get_stored_token() or ""
            )
            key_dates = ""
            if key_claims:
                key_iat = _coerce_unix_timestamp(key_claims.get("iat"))
                key_exp = _coerce_unix_timestamp(key_claims.get("exp"))
                if key_iat is not None:
                    key_dates += f", issued {_format_unix_timestamp(key_iat)}"
                if key_exp is not None:
                    key_dates += (
                        f", expires {_format_unix_timestamp(key_exp)}"
                        f" ({_expiration_status(key_exp)})"
                    )
            console.print(
                f"🔑 Key: from {source}{key_dates}"
                + (" (your sign-in's key is not used)" if signed_in else "")
            )

            if details:
                console.print("\n[bold]📋 Detailed Information:[/bold]")

                url_items = [
                    ("DATALAYER_IAM_URL", urls.iam_url),
                    ("DATALAYER_RUNTIMES_URL", urls.runtimes_url),
                    ("DATALAYER_SPACER_URL", urls.spacer_url),
                    ("DATALAYER_LIBRARY_URL", urls.library_url),
                    ("DATALAYER_CONTENTS_URL", urls.contents_url),
                    ("DATALAYER_MANAGER_URL", urls.manager_url),
                    ("DATALAYER_AI_AGENTS_URL", urls.ai_agents_url),
                    ("DATALAYER_AI_INFERENCE_URL", urls.ai_inference_url),
                    ("DATALAYER_OTEL_URL", urls.otel_url),
                    ("DATALAYER_GROWTH_URL", urls.growth_url),
                    ("DATALAYER_SUCCESS_URL", urls.success_url),
                    ("DATALAYER_STATUS_URL", urls.status_url),
                    ("DATALAYER_SUPPORT_URL", urls.support_url),
                    (
                        "DATALAYER_MCP_SERVER_URL",
                        urls.datalayer_mcp_server_url,
                    ),
                    ("DATALAYER_SCHEDULER_URL", urls.scheduler_url),
                ]

                # The record's own id
                if user.get("id"):
                    console.print(f"🔑 ID: {user.get('id')}")

                # Avatar
                if user.get("avatar_url_s"):
                    console.print(f"🖼️  Avatar: {user.get('avatar_url_s')}")

                # Timestamps
                if user.get("creation_ts_dt"):
                    console.print(f"📅 Created: {user.get('creation_ts_dt')}")
                if user.get("last_update_ts_dt"):
                    console.print(f"🔄 Last Updated: {user.get('last_update_ts_dt')}")

                # JWT token details
                token_for_details = (
                    given or auth.current_token or auth.get_stored_token()
                )
                if token_for_details:
                    claims = _decode_jwt_claims(token_for_details)
                    if claims:
                        subject = claims.get("sub")
                        if isinstance(subject, dict):
                            subject = subject.get("uid") or subject
                        exp_ts = _coerce_unix_timestamp(claims.get("exp"))
                        iat_ts = _coerce_unix_timestamp(claims.get("iat"))

                        console.print("\n[bold]🔐 JWT:[/bold]")
                        if claims.get("jti"):
                            console.print(f"  🪪 JTI: {claims.get('jti')}")
                        if subject is not None:
                            console.print(f"  👤 Subject: {subject}")
                        if claims.get("iss"):
                            console.print(f"  🏷️  Issuer: {claims.get('iss')}")
                        if iat_ts is not None:
                            console.print(
                                f"  🕒 Issued At: {_format_unix_timestamp(iat_ts)}"
                            )
                        if exp_ts is not None:
                            console.print(
                                f"  ⏰ Expires At: {_format_unix_timestamp(exp_ts)}"
                            )
                        console.print(
                            f"  ⌛ Time to Expiration: {_expiration_status(exp_ts)}"
                        )

                # Memberships (organizations + teams)
                memberships = _fetch_memberships(
                    urls.iam_url, given or auth.get_stored_token()
                )
                if memberships is not None:
                    orgs = [
                        m
                        for m in memberships
                        if (m.get("type") or "").lower() == "organization"
                    ]
                    teams = [
                        m
                        for m in memberships
                        if (m.get("type") or "").lower() == "team"
                    ]
                    org_by_uid = {m.get("uid"): m for m in orgs}

                    console.print("\n[bold]👥 Memberships:[/bold]")

                    if orgs:
                        console.print("  [bold]🏢 Organizations:[/bold]")
                        for org in orgs:
                            handle = org.get("handle") or org.get("uid") or "unknown"
                            name = org.get("name") or ""
                            roles = ", ".join(org.get("roles_ss") or []) or "-"
                            label = f"    • [cyan]{handle}[/cyan]"
                            if name and name != handle:
                                label += f" ({name})"
                            label += f"  uid={org.get('uid')}  roles={roles}"
                            console.print(label)

                    if teams:
                        console.print("  [bold]👥 Teams:[/bold]")
                        for team in teams:
                            handle = team.get("handle") or team.get("uid") or "unknown"
                            name = team.get("name") or ""
                            roles = ", ".join(team.get("roles_ss") or []) or "-"
                            org_uid = team.get("organization_uid")
                            parent = org_by_uid.get(org_uid) if org_uid else None
                            parent_label = (
                                parent.get("handle")
                                if parent
                                else (org_uid or "unknown")
                            )
                            label = f"    • [cyan]{handle}[/cyan]"
                            if name and name != handle:
                                label += f" ({name})"
                            label += f"  in [magenta]{parent_label}[/magenta]"
                            label += f"  uid={team.get('uid')}  roles={roles}"
                            console.print(label)

                    if not orgs and not teams:
                        console.print(
                            "  [dim]No organization or team memberships.[/dim]"
                        )

                # Customer UID
                if user.get("stripe_customer_id_s"):
                    console.print(
                        f"\n💳 Credits Customer: {user.get('stripe_customer_id_s')}"
                    )

                # IAM Providers
                iam_providers = user.get("iam_providers", [])
                if iam_providers:
                    console.print("\n[bold]🔗 Connected Accounts:[/bold]")
                    # One line per account: the record can link the same
                    # account twice (a provider signed in with again).
                    shown_accounts: set[tuple[str, str, str]] = set()
                    # Sorted by provider name, so the list reads the same each time.
                    for provider in sorted(
                        iam_providers,
                        key=lambda p: str(
                            p.get("iam_provider_name_s", "unknown")
                        ).lower(),
                    ):
                        provider_name = provider.get("iam_provider_name_s", "unknown")
                        linked_id = provider.get("linked_account_id_s", "")
                        linked_url = provider.get("linked_account_url_s", "")
                        account = (provider_name.lower(), linked_id, linked_url)
                        if account in shown_accounts:
                            continue
                        shown_accounts.add(account)

                        if linked_url:
                            console.print(
                                f"  🔗 {provider_name.capitalize()}: {linked_url}"
                            )
                        elif linked_id:
                            console.print(
                                f"  🔗 {provider_name.capitalize()}: ID {linked_id}"
                            )
                        else:
                            console.print(f"  🔗 {provider_name.capitalize()}")

                console.print("\n[bold]🌐 Defined URLs:[/bold]")
                for env_name, value in sorted(url_items):
                    console.print(f"  🌐 {env_name}: [green]{value}[/green]")
        else:
            console.print("[yellow]Not authenticated[/yellow]")
            console.print("Run 'datalayer sign in' to authenticate")

    except typer.Exit:
        raise
    except Exception as e:
        console.print(f"[red]Failed to get user info: {e}[/red]")
        raise typer.Exit(1)


# The root's `signin`, `signout` and `whoami`
def login_root(
    api_key: Optional[str] = typer.Option(
        None,
        "--api-key",
        help="User API key",
    ),
    handle: Optional[str] = typer.Option(
        None,
        "--handle",
        help="Handle (username) for credentials authentication",
    ),
    password: Optional[str] = typer.Option(
        None,
        "--password",
        help="Password for credentials authentication",
    ),
    no_browser: bool = typer.Option(
        False,
        "--no-browser",
        help="Use CLI-only authentication (no browser)",
    ),
) -> None:
    """
    Sign in to a Datalayer server.
    """
    login(
        api_key=api_key,
        handle=handle,
        password=password,
        no_browser=no_browser,
    )


def logout_root() -> None:
    """Sign out of a Datalayer server."""
    logout()


def whoami_root(
    token: Optional[str] = typer.Option(
        None,
        "--api-key",
        help="User API key",
    ),
    details: bool = typer.Option(
        False,
        "--details",
        help="Show detailed user information",
    ),
    urls_only: bool = typer.Option(
        False,
        "--urls",
        help="Show only resolved Datalayer service URLs",
    ),
) -> None:
    """Show the authenticated user."""
    whoami(
        token=token,
        details=details,
        urls_only=urls_only,
    )
