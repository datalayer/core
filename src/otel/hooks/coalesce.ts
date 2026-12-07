/*
 * Copyright (c) 2023-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * One list's refetches, coalesced: at most one request in flight and one
 * trailing after it, however often it is asked for.
 *
 * The Telemetry live view refetched its traces, logs and metrics on every
 * WebSocket message, each request started whether or not the last had
 * answered; in a few tabs that filled the OTEL service's scan queue and
 * every other telemetry read was refused (core1, 7 December 2026).
 */
export interface CoalescedRefetch {
  /** Fetch now, or once more after the request in flight. */
  now(): Promise<void>;
  /**
   * Fetch at least `minGapMs` after the last request started, or once more
   * after the one in flight: what a live message asks for.
   */
  soon(minGapMs: number): void;
  /** Drop a scheduled or trailing fetch (the view went away). */
  cancel(): void;
}

export function createCoalescedRefetch(
  run: () => Promise<unknown>,
  clock: () => number = () => Date.now(),
): CoalescedRefetch {
  let inFlight: Promise<void> | null = null;
  /** The gap the trailing fetch keeps, or null when none is asked for. */
  let trailingGapMs: number | null = null;
  let lastStart = Number.NEGATIVE_INFINITY;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const start = (): Promise<void> => {
    lastStart = clock();
    inFlight = (async () => {
      try {
        await run();
      } catch {
        // The list's own error state says it; the next ask tries again.
      } finally {
        inFlight = null;
        if (trailingGapMs !== null) {
          const gap = trailingGapMs;
          trailingGapMs = null;
          soon(gap);
        }
      }
    })();
    return inFlight;
  };

  const ask = (gapMs: number) => {
    trailingGapMs =
      trailingGapMs === null ? gapMs : Math.min(trailingGapMs, gapMs);
  };

  function soon(minGapMs: number): void {
    if (inFlight) {
      ask(minGapMs);
      return;
    }
    const wait = lastStart + minGapMs - clock();
    if (wait <= 0) {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      void start();
      return;
    }
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      soon(0);
    }, wait);
  }

  return {
    now() {
      if (inFlight) {
        ask(0);
        return inFlight;
      }
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      return start();
    },
    soon,
    cancel() {
      trailingGapMs = null;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    },
  };
}
