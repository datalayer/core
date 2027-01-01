/*
 * Copyright (c) 2023-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * A list's refetches, coalesced: one request in flight and one trailing,
 * live messages throttled to a minimum gap.
 *
 * @module otel/__tests__/coalesce.unit.test
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCoalescedRefetch } from '../hooks/coalesce';

/** A fetch that answers when told to. */
function gatedFetch() {
  const gates: Array<() => void> = [];
  const run = vi.fn(
    () =>
      new Promise<void>(resolve => {
        gates.push(resolve);
      }),
  );
  const answer = async () => {
    gates.shift()?.();
    // Let the coalescer's `finally` run.
    await vi.advanceTimersByTimeAsync(0);
  };
  return { run, answer };
}

describe('createCoalescedRefetch', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('starts no request while one is in flight, and one trailing after it', async () => {
    const { run, answer } = gatedFetch();
    const list = createCoalescedRefetch(run);
    void list.now();
    for (let i = 0; i < 50; i++) list.soon(0);
    void list.now();
    expect(run).toHaveBeenCalledTimes(1);
    await answer();
    expect(run).toHaveBeenCalledTimes(2);
    await answer();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('keeps live refetches at least the gap apart', async () => {
    const { run, answer } = gatedFetch();
    const list = createCoalescedRefetch(run);
    void list.now();
    await answer();
    // A message a second, for ten seconds.
    for (let s = 1; s <= 10; s++) {
      await vi.advanceTimersByTimeAsync(1_000);
      list.soon(5_000);
      if (run.mock.calls.length > 1) await answer();
    }
    // The first fetch at 0 s, then 5 s and 10 s.
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('a message within the gap is fetched when the gap ends, once', async () => {
    const { run, answer } = gatedFetch();
    const list = createCoalescedRefetch(run);
    void list.now();
    await answer();
    list.soon(5_000);
    list.soon(5_000);
    await vi.advanceTimersByTimeAsync(4_999);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('a trailing live refetch still keeps the gap', async () => {
    const { run, answer } = gatedFetch();
    const list = createCoalescedRefetch(run);
    void list.now();
    list.soon(5_000);
    await vi.advanceTimersByTimeAsync(1_000);
    await answer();
    // Asked while in flight: after it, but not before 5 s from its start.
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('a failed fetch does not stop the next', async () => {
    const run = vi
      .fn()
      .mockRejectedValueOnce(new Error('503'))
      .mockResolvedValue(undefined);
    const list = createCoalescedRefetch(run);
    await list.now();
    await list.now();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('cancel drops the scheduled and trailing fetches', async () => {
    const { run, answer } = gatedFetch();
    const list = createCoalescedRefetch(run);
    void list.now();
    list.soon(0);
    list.cancel();
    await answer();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(run).toHaveBeenCalledTimes(1);
  });
});
