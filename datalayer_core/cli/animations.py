# Copyright (c) 2023-2025 Datalayer, Inc.
# Distributed under the terms of the Modified BSD License.

"""The Datalayer mark as a terminal animation: it pulses, walks to the right, and pulses again."""

from __future__ import annotations

import asyncio
import sys
import time
from contextlib import contextmanager
from typing import Callable, Generator, Optional, Sequence

from rich.console import Console, RenderableType
from rich.live import Live
from rich.text import Text

#: The mark: three layers and two feet.
LAYER = "▄▄▄▄▄▄"
FEET = "▀    ▀"

#: How much of each row, from the left, takes the lighter of the two colours.
LIGHT_CELLS = (2, 3, 4, 1)

#: The mark at rest: the brand's light green over its dark one.
REST = ("rgb(46,204,113)", "rgb(22,160,133)")

#: One pulse, as (lighter, darker) colours a frame.
PULSE = (
    ("cyan", "cyan"),
    ("green", "cyan"),
    ("bright_green", "green"),
    ("bold bright_green", "bright_green"),
    ("bright_green", "green"),
    ("green", "cyan"),
)

#: The colour of the mark while it walks.
WALKING = "bright_green"

#: Columns before the mark where it starts, and how many it walks.
INDENT = 0
STEPS = 22

#: One step, as how far each row (three layers, then the feet) has moved: the
#: feet first, then the layers from the bottom up.
STRIDE = ((0, 0, 0, 1), (0, 0, 1, 1), (0, 1, 1, 1), (1, 1, 1, 1))

PULSE_SECONDS = 2.0
PULSE_FRAME_SECONDS = 0.15
STRIDE_FRAME_SECONDS = 0.08


def logo(
    offset: int = INDENT,
    colours: Sequence[str] = REST,
    moved: Sequence[int] = (0, 0, 0, 0),
) -> Text:
    """
    The mark, four rows, no trailing space.

    Parameters
    ----------
    offset : int
        Columns before the mark.
    colours : Sequence[str]
        The lighter colour and the darker one.
    moved : Sequence[int]
        How many more columns each row stands to the right.

    Returns
    -------
    Text
        The mark in its colours.
    """
    light, dark = colours
    drawn = Text()
    for number, row in enumerate((LAYER, LAYER, LAYER, FEET)):
        if number:
            drawn.append("\n")
        cells = LIGHT_CELLS[number]
        drawn.append(" " * (offset + moved[number]))
        drawn.append(row[:cells], style=light)
        drawn.append(row[cells:], style=dark)
    return drawn


@contextmanager
def raw_terminal() -> Generator[None, None, None]:
    """
    Read keys as they are typed, for the time of the block.

    Yields
    ------
    None
        The terminal is given back as it was when the block ends.
    """
    import termios
    import tty

    fd = sys.stdin.fileno()
    before = termios.tcgetattr(fd)
    try:
        tty.setcbreak(fd)
        yield
    finally:
        termios.tcsetattr(fd, termios.TCSADRAIN, before)


def escape_pressed() -> bool:
    """
    Whether Escape was typed since the last look, without waiting.

    Returns
    -------
    bool
        True when an Escape is among what was typed.
    """
    import select

    seen = False
    while select.select([sys.stdin], [], [], 0)[0]:
        char = sys.stdin.read(1)
        if not char:
            break
        if char == "\x1b":
            seen = True
    return seen


def can_animate(console: Console) -> bool:
    """
    Whether the mark can move here: a terminal on both ends, and keys that can be read.

    Parameters
    ----------
    console : Console
        Where the mark would be drawn.

    Returns
    -------
    bool
        False for a pipe, a file, or a system with no termios.
    """
    if not console.is_terminal or not sys.stdin.isatty():
        return False
    try:
        import termios  # noqa: F401
    except ImportError:
        return False
    return True


async def walking_logo(
    console: Console,
    frame: Optional[Callable[[Text], RenderableType]] = None,
) -> None:
    """
    Play the mark: two seconds of pulse, a walk to the right, two seconds of pulse.

    Nothing of it stays on the screen: the caller prints what remains. Escape
    or Ctrl-C ends it at once. Where the mark cannot move (`can_animate`),
    nothing is played.

    Parameters
    ----------
    console : Console
        Where the mark is drawn.
    frame : Optional[Callable[[Text], RenderableType]]
        What is drawn around the mark at each frame, given the mark: a panel,
        text under it. The mark alone when omitted.
    """
    if not can_animate(console):
        return
    around = frame or (lambda mark: mark)

    async def pulse(live: Live, offset: int) -> bool:
        started = time.monotonic()
        while time.monotonic() - started < PULSE_SECONDS:
            for colours in PULSE:
                if escape_pressed():
                    return False
                if time.monotonic() - started >= PULSE_SECONDS:
                    break
                live.update(around(logo(offset, colours)))
                await asyncio.sleep(PULSE_FRAME_SECONDS)
        return True

    async def walk(live: Live) -> bool:
        for step in range(STEPS):
            for moved in STRIDE:
                if escape_pressed():
                    return False
                live.update(around(logo(INDENT + step, (WALKING, WALKING), moved)))
                await asyncio.sleep(STRIDE_FRAME_SECONDS)
        return True

    try:
        with (
            raw_terminal(),
            Live(console=console, refresh_per_second=8, transient=True) as live,
        ):
            if await pulse(live, INDENT) and await walk(live):
                await pulse(live, INDENT + STEPS)
    except KeyboardInterrupt:
        pass
