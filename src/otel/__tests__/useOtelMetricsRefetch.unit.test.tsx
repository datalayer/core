/*
 * Copyright (c) 2023-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * The metrics list hook: live refetches never start a request while one is in
 * flight, and the list asks for its `days`.
 *
 * @module otel/__tests__/useOtelMetricsRefetch.unit.test
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useOtelMetrics } from '../hooks';

const TOKEN = `e30.${btoa(JSON.stringify({ sub: 'user-1' })).replace(/=+$/, '')}.sig`;

describe('useOtelMetrics refetches', () => {
  let root: Root;
  let container: HTMLDivElement;
  let gates: Array<() => void>;
  let urls: string[];

  beforeEach(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    gates = [];
    urls = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (url: string) =>
          new Promise(resolve => {
            urls.push(url);
            gates.push(() =>
              resolve({
                ok: true,
                status: 200,
                json: async () => ({ data: [] }),
              }),
            );
          }),
      ),
    );
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it('coalesces live refetches behind the request in flight', async () => {
    let soon: ((gap: number) => void) | null = null;
    const Probe = () => {
      soon = useOtelMetrics({
        token: TOKEN,
        baseUrl: 'http://otel',
        days: 2,
      }).refetchSoon;
      return null;
    };
    await act(async () => root.render(<Probe />));
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain('days=2');

    // Twenty live messages while the first request is in flight.
    await act(async () => {
      for (let i = 0; i < 20; i++) soon!(0);
    });
    expect(urls).toHaveLength(1);

    // Answered: one trailing request, no more.
    await act(async () => {
      gates.shift()!();
    });
    expect(urls).toHaveLength(2);
    await act(async () => {
      gates.shift()!();
    });
    expect(urls).toHaveLength(2);
  });
});
