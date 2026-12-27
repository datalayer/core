/*
 * Copyright (c) 2023-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * Public, beside the shares: offered only when asked for (`allowPublic`),
 * read from the loaded sharing, sent with every save; a resource that does
 * not ask (a notebook) is neither offered it nor sent it. A transport saves
 * as a URL does.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';

vi.mock('../../../state', () => ({
  useIAMStore: () => ({ token: 'a-token', user: { uid: 'u1', roles: [] } }),
  useCoreStore: () => ({ configuration: {} }),
}));
vi.mock('../../principal/PrincipalAvatar', () => ({
  PrincipalAvatar: () => null,
}));

import { ShareAccessComponent } from '../ShareAccessComponent';
import { isPublicSharing, sharingPayloadOf } from '../sharingModel';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const URL_A = 'https://ai-agents.test/api/ai-agents/v1/agents/A/sharing';

let container: HTMLDivElement;
let root: Root;
let calls: { url: string; method: string; body?: any }[];
let answerWith: any;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({
        url: String(url),
        method: init?.method ?? 'GET',
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      });
      return { ok: true, status: 200, json: async () => answerWith };
    }),
  );
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const text = () => container.textContent ?? '';
const general = () =>
  container.querySelector(
    '[data-testid="sharing-general"]',
  ) as HTMLSelectElement | null;
const choose = (value: string) =>
  act(async () => {
    general()!.value = value;
    general()!.dispatchEvent(new Event('change', { bubbles: true }));
  });
const afterAutoSave = () => new Promise(resolve => setTimeout(resolve, 300));

describe('ShareAccessComponent, Public', () => {
  it('is not offered unless asked for', async () => {
    answerWith = { success: true, sharing: { access: {}, public: true } };
    await act(async () =>
      root.render(
        <ShareAccessComponent
          isOpen
          displayMode="inline"
          requestUrl={URL_A}
          resourceLabel="Notebook"
          onClose={() => undefined}
        />,
      ),
    );
    expect(text()).not.toContain('General access');
    expect(general()).toBeNull();
  });

  it('reads public from the sharing and sends it with a save', async () => {
    answerWith = {
      success: true,
      sharing: { access: { view: { userUids: ['u2'] } }, public: true },
    };
    await act(async () =>
      root.render(
        <ShareAccessComponent
          isOpen
          displayMode="inline"
          allowPublic
          requestUrl={URL_A}
          resourceLabel="Agent"
          onClose={() => undefined}
        />,
      ),
    );
    expect(text()).toContain('General access');
    expect(general()?.value).toBe('public');
    // No link is offered where the service keeps none.
    expect(Array.from(general()!.options, option => option.value)).toEqual([
      'restricted',
      'public',
    ]);
    // Nothing changed: nothing sent.
    await act(afterAutoSave);
    expect(calls.filter(c => c.method === 'PUT')).toHaveLength(0);

    answerWith = { success: true };
    await choose('restricted');
    await act(afterAutoSave);
    const puts = calls.filter(c => c.method === 'PUT');
    expect(puts).toHaveLength(1);
    expect(puts[0].url).toBe(URL_A);
    expect(puts[0].body.public).toBe(false);
    // The shares are kept beside it.
    expect(puts[0].body.access.view.userUids).toEqual(['u2']);
  });

  it('saves through a transport', async () => {
    const saved: any[] = [];
    const transport = {
      load: async () => ({ success: true, sharing: { access: {} } }),
      save: async (sharing: any) => {
        saved.push(sharing);
      },
    };
    await act(async () =>
      root.render(
        <ShareAccessComponent
          isOpen
          displayMode="inline"
          allowPublic
          transport={transport}
          resourceLabel="Agent"
          onClose={() => undefined}
        />,
      ),
    );
    expect(general()?.value).toBe('restricted');
    expect(text()).toContain('Only the people with access can open it.');
    await choose('public');
    expect(text()).toContain('signed-out visitors included');
    await act(afterAutoSave);
    expect(saved).toHaveLength(1);
    expect(saved[0].public).toBe(true);
  });
});

describe('the sharing document', () => {
  const snapshot = {
    view: {
      userUids: ['u2'],
      teamUids: [],
      organizationUids: [],
      agentUids: [],
    },
  };

  it('carries public only when the resource can be public', () => {
    expect(sharingPayloadOf(snapshot, undefined)).toEqual({
      access: snapshot,
    });
    expect('public' in sharingPayloadOf(snapshot, undefined)).toBe(false);
    expect(sharingPayloadOf(snapshot, true)).toEqual({
      access: snapshot,
      public: true,
    });
  });

  it('is public on true alone', () => {
    expect(isPublicSharing({ public: true })).toBe(true);
    expect(isPublicSharing({ public: 'true' })).toBe(false);
    expect(isPublicSharing({})).toBe(false);
    expect(isPublicSharing(undefined)).toBe(false);
  });
});
