# Copyright (c) 2023-2025 Datalayer, Inc.
# Distributed under the terms of the Modified BSD License.

# Copyright (c) 2023-2026 Datalayer, Inc.
# Distributed under the terms of the Modified BSD License.

"""`datalayer about`: the wordmark, what Datalayer is, and where to find it."""

import base64
import io
import json
from typing import Any

import pytest
from rich.console import Console

from datalayer_core.__version import __version__
from datalayer_core.cli.commands import about


def _page(width: int, *, colour: bool = False, monkeypatch: pytest.MonkeyPatch) -> str:
    monkeypatch.setattr(about, "_account", lambda: "Not signed in — `d sign in`")
    out = io.StringIO()
    console = Console(
        file=out,
        width=width,
        force_terminal=colour,
        color_system="truecolor" if colour else None,
        no_color=not colour,
    )
    about.render(console)
    return out.getvalue()


def _token(claims: dict[str, Any]) -> str:
    body = base64.urlsafe_b64encode(json.dumps(claims).encode()).decode().rstrip("=")
    return f"header.{body}.signature"


def test_the_wordmark_is_whole_at_100_columns(monkeypatch: pytest.MonkeyPatch) -> None:
    page = _page(100, monkeypatch=monkeypatch)

    lines = page.splitlines()
    for line in about.WORDMARK.splitlines():
        assert line in lines
    assert __version__ in page
    assert "https://datalayer.ai/docs" in page
    assert "https://datalayer.ai\n" in page
    assert "https://github.com/datalayer" in page
    assert "Not signed in — `d sign in`" in page
    assert "☷" not in page


def test_the_page_is_composed(monkeypatch: pytest.MonkeyPatch) -> None:
    lines = _page(100, monkeypatch=monkeypatch).split("\n")

    # One blank line above and below, none doubled, no trailing whitespace,
    # nothing wider than 80 columns.
    assert lines[0] == "" and lines[1] != ""
    assert lines[-1] == "" and lines[-2] == "" and lines[-3] != ""
    assert all(line == line.rstrip() for line in lines)
    assert max(len(line) for line in lines) <= 80
    # The facts are one aligned list: every value starts in the same column.
    names = ("Version", "Site", "Docs", "Source", "Account")
    facts = [line for line in lines if line.split()[:1] and line.split()[0] in names]
    assert [line.split()[0] for line in facts] == list(names)
    assert len({line.index(line.split()[1]) for line in facts}) == 1


def test_a_narrow_terminal_gets_the_mark(monkeypatch: pytest.MonkeyPatch) -> None:
    page = _page(50, monkeypatch=monkeypatch)

    assert "☰ DATALAYER" in page
    assert "/___/" not in page
    assert max(len(line) for line in page.splitlines()) <= 50
    assert __version__ in page and "https://datalayer.ai/docs" in page


def test_no_colour_means_no_escape(monkeypatch: pytest.MonkeyPatch) -> None:
    assert "\x1b[" not in _page(100, monkeypatch=monkeypatch)


def test_the_stripes_are_the_brands_greens(monkeypatch: pytest.MonkeyPatch) -> None:
    page = _page(100, colour=True, monkeypatch=monkeypatch)

    # #2ECC71, #1ABC9C and #16A085, one per stripe, top to bottom.
    stripes = ["38;2;46;204;113", "38;2;26;188;156", "38;2;22;160;133"]
    # Each stripe's colour opens a run of its dashes (the letters share one).
    positions = [page.index(f"{stripe}m─") for stripe in stripes]
    assert positions == sorted(positions)


def test_the_account_is_read_from_the_token_without_a_call(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("DATALAYER_IAM_URL", "https://iam.example.test")
    monkeypatch.setenv(
        "DATALAYER_API_KEY", _token({"sub": "01U", "user": {"handle": "ada"}})
    )
    assert about._account() == "Signed in as ada on iam.example.test"

    # A token that names nobody says only where it signs in.
    monkeypatch.setenv("DATALAYER_API_KEY", "opaque-key")
    assert about._account() == "Signed in on iam.example.test"


def test_nobody_signed_in_says_how_to(monkeypatch: pytest.MonkeyPatch) -> None:
    from datalayer_core.authn.authn import AuthenticationManager

    monkeypatch.delenv("DATALAYER_API_KEY", raising=False)
    monkeypatch.setattr(AuthenticationManager, "get_stored_token", lambda self: None)

    assert about._account() == "Not signed in — `d sign in`"


def test_the_wordmark_is_green_stripes_and_letters() -> None:
    art = about._wordmark()
    assert art.plain == about.WORDMARK
    # Every drawn character is in one of the brand's greens.
    for span in art.spans:
        assert any(green.lower() in str(span.style).lower() for green in about.STRIPES)
    # The letters are all one green: the brand's main.
    letters = {str(span.style) for span in art.spans if "bold" in str(span.style)}
    assert letters == {f"bold {about.STRIPES[1]}"}
    coloured = sum(span.end - span.start for span in art.spans)
    drawn = sum(len(line.strip()) for line in about.WORDMARK.splitlines())
    assert coloured >= drawn


def test_the_mark_stands_under_the_wordmark(monkeypatch: pytest.MonkeyPatch) -> None:
    from datalayer_core.cli import animations

    lines = _page(100, monkeypatch=monkeypatch).splitlines()
    under = lines.index(about.WORDMARK.splitlines()[-1].rstrip())
    assert lines[under + 1] == ""
    assert lines[under + 2 : under + 6] == animations.logo().plain.splitlines()
    # A narrow terminal gets the one-line mark alone.
    assert animations.LAYER not in _page(50, monkeypatch=monkeypatch)


def test_the_mark_walks_one_column_a_step_feet_first() -> None:
    from datalayer_core.cli import animations

    rest = animations.logo(3).plain.splitlines()
    assert rest == ["   ▄▄▄▄▄▄", "   ▄▄▄▄▄▄", "   ▄▄▄▄▄▄", "   ▀    ▀"]
    strides = [
        animations.logo(3, moved=moved).plain.splitlines()
        for moved in animations.STRIDE
    ]
    assert [row.startswith("    ") for row in strides[0]] == [False, False, False, True]
    assert strides[-1] == animations.logo(4).plain.splitlines()
    assert all(line == line.rstrip() for stride in strides for line in stride)


def test_nothing_moves_into_a_pipe(monkeypatch: pytest.MonkeyPatch) -> None:
    import asyncio
    import io

    from datalayer_core.cli import animations

    out = io.StringIO()
    console = Console(file=out, force_terminal=False, width=100)
    assert animations.can_animate(console) is False
    asyncio.run(animations.walking_logo(console))
    assert out.getvalue() == ""
