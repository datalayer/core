/*
 * Copyright (c) 2023-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * Each resource its own sharing, and access taken away for good: nothing
 * read or saved for one resource is written to another, a change made just
 * before closing is sent, and restricting turns the links off too.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const toasts = vi.hoisted(() => [] as string[]);
vi.mock('../../../state', () => ({
  useIAMStore: () => ({ token: 'a-token', user: { uid: 'u1', roles: [] } }),
  // No IAM address: the principals to share with are not looked up here.
  useCoreStore: () => ({ configuration: {} }),
}));
vi.mock('../../../hooks/useToast', () => ({
  useToast: () => ({
    enqueueToast: (message: string) => void toasts.push(message),
  }),
}));
vi.mock('../../principal/PrincipalAvatar', () => ({
  PrincipalAvatar: () => null,
}));

import { ShareAccessComponent, SAVE_SETTLES_MS } from '../ShareAccessComponent';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const URL_A = 'https://spacer.test/api/spacer/v1/spaces/A/sharing';
const URL_B = 'https://spacer.test/api/spacer/v1/spaces/B/sharing';

type Call = {
  url: string;
  method: string;
  body?: any;
  answer: (status: number, body?: unknown) => Promise<void>;
};
let calls: Call[];
let container: HTMLDivElement;
let root: Root;

const link = (uid: string) => ({
  uid,
  token: uid,
  url: `https://datalayer.test/s/${uid}`,
  level: 'view',
  createdBy: 'u1',
  createdAt: '2026-12-01T00:00:00Z',
  expiresAt: null,
});
const sharingOf = (userUids: string[], more: Record<string, unknown> = {}) => ({
  success: true,
  sharing: { access: { view: { userUids } }, invites: [], links: [], ...more },
});

beforeEach(() => {
  vi.useFakeTimers();
  toasts.length = 0;
  calls = [];
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  vi.stubGlobal(
    'fetch',
    vi.fn(
      (url: string, init?: RequestInit) =>
        new Promise(resolve => {
          calls.push({
            url,
            method: init?.method ?? 'GET',
            body: init?.body ? JSON.parse(String(init.body)) : undefined,
            answer: (status, body = {}) =>
              act(async () =>
                resolve({
                  ok: status < 300,
                  status,
                  json: async () => body,
                }),
              ),
          });
        }),
    ),
  );
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const show = (props: Record<string, unknown>) =>
  act(async () =>
    root.render(
      <ShareAccessComponent
        isOpen
        displayMode="inline"
        resourceLabel="Space"
        allowLinks
        allowPublic
        onClose={() => undefined}
        {...props}
      />,
    ),
  );
const sent = (method: string, url: string) =>
  calls.filter(call => call.method === method && call.url === url);
const find = (selector: string) =>
  container.querySelector(selector) as HTMLElement | null;
const settle = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(SAVE_SETTLES_MS + 1);
  });
const remove = (uid: string) =>
  act(async () =>
    find(`[data-sharing-row="personal:${uid}"] [data-sharing-remove]`)!.click(),
  );
const restrict = () =>
  act(async () => {
    const general = find(
      '[data-testid="sharing-general"]',
    ) as HTMLSelectElement;
    general.value = 'restricted';
    general.dispatchEvent(new Event('change', { bubbles: true }));
  });

describe('each resource has its own sharing', () => {
  it('never writes what another resource has over the one being saved', async () => {
    await show({ requestUrl: URL_A });
    await sent('GET', URL_A)[0].answer(200, sharingOf(['a1', 'a2']));
    await remove('a1');
    await settle();
    // The save of A is on its way when the panel moves to B.
    await show({ requestUrl: URL_B });
    await sent('GET', URL_B)[0].answer(200, sharingOf(['b1']));
    await sent('PUT', URL_A)[0].answer(200, { success: true });
    await settle();
    expect(sent('PUT', URL_A)).toHaveLength(1);
    expect(sent('PUT', URL_A)[0].body.access.view.userUids).toEqual(['a2']);
    expect(sent('PUT', URL_B)).toHaveLength(0);
    expect(find('[data-sharing-row="personal:b1"]')).not.toBeNull();
  });

  it('does not put the shares of a refused save on the next resource', async () => {
    await show({ requestUrl: URL_A });
    await sent('GET', URL_A)[0].answer(200, sharingOf(['a1']));
    await remove('a1');
    await settle();
    await show({ requestUrl: URL_B });
    await sent('GET', URL_B)[0].answer(200, sharingOf(['b1', 'b2']));
    await sent('PUT', URL_A)[0].answer(500, { message: 'Not now.' });
    expect(find('[data-sharing-row="personal:a1"]')).toBeNull();
    // The person is told, though the panel has moved on.
    expect(toasts.join()).toContain('was not saved. Not now.');
    await remove('b1');
    await settle();
    expect(sent('PUT', URL_B)[0].body.access.view.userUids).toEqual(['b2']);
  });
});

describe('access taken away', () => {
  it('is sent when the panel closes before the change settled, once', async () => {
    await show({ requestUrl: URL_A });
    await sent('GET', URL_A)[0].answer(200, sharingOf(['a1', 'a2']));
    await remove('a1');
    expect(sent('PUT', URL_A)).toHaveLength(0);
    await show({ requestUrl: URL_A, isOpen: false });
    expect(sent('PUT', URL_A)).toHaveLength(1);
    expect(sent('PUT', URL_A)[0].body.access.view.userUids).toEqual(['a2']);
    await sent('PUT', URL_A)[0].answer(200, { success: true });
    await settle();
    expect(sent('PUT', URL_A)).toHaveLength(1);
  });

  it('is not sent again by closing once it is saved', async () => {
    await show({ requestUrl: URL_A });
    await sent('GET', URL_A)[0].answer(200, sharingOf(['a1']));
    await remove('a1');
    await settle();
    await sent('PUT', URL_A)[0].answer(200, { success: true });
    await show({ requestUrl: URL_A, isOpen: false });
    expect(sent('PUT', URL_A)).toHaveLength(1);
  });

  it('is read after the save when the panel opens again meanwhile', async () => {
    await show({ requestUrl: URL_A });
    await sent('GET', URL_A)[0].answer(200, sharingOf(['a1']));
    await remove('a1');
    await show({ requestUrl: URL_A, isOpen: false });
    await show({ requestUrl: URL_A });
    expect(sent('GET', URL_A)).toHaveLength(1);
    await sent('PUT', URL_A)[0].answer(200, { success: true });
    expect(sent('GET', URL_A)).toHaveLength(2);
  });
});

describe('restricting', () => {
  it('asks for the links too when a public resource has some', async () => {
    await show({ requestUrl: URL_A });
    await sent('GET', URL_A)[0].answer(
      200,
      sharingOf([], { public: true, links: [link('l1'), link('l2')] }),
    );
    await restrict();
    await settle();
    expect(sent('PUT', URL_A)[0].body.public).toBe(false);
    await sent('PUT', URL_A)[0].answer(200, { success: true });
    const confirm = find('[data-sharing-confirm="links-off"]')!;
    expect(confirm.textContent).toContain('The 2 links stop working at once');
    await act(async () => confirm.querySelectorAll('button')[1].click());
    // One refused does not leave the other open.
    await sent('DELETE', `${URL_A}/links/l1`)[0].answer(500, {
      detail: 'Not now.',
    });
    await sent('DELETE', `${URL_A}/links/l2`)[0].answer(204);
    expect(find('[data-sharing-link="l1"]')).not.toBeNull();
    expect(find('[data-sharing-link="l2"]')).toBeNull();
    expect(find('[data-sharing-link-error]')?.textContent).toContain(
      'Not now.',
    );
  });
});
