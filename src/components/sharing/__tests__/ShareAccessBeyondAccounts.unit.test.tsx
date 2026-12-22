/*
 * Copyright (c) 2023-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * Sharing beyond accounts: the four boxes (members, external users, people
 * without an account, link & public), what each sends, and what the form says
 * when the organization keeps to itself or the service refuses a change.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';

vi.mock('../../../state', () => ({
  useIAMStore: () => ({ token: 'a-token', user: { uid: 'u1', roles: [] } }),
  // No IAM address: the principals are not looked up here.
  useCoreStore: () => ({ configuration: {} }),
}));
vi.mock('../../../hooks', () => ({
  useToast: () => ({ enqueueToast: () => undefined }),
}));
vi.mock('../../principal/PrincipalAvatar', () => ({
  PrincipalAvatar: () => null,
}));
vi.mock('../../principal/PrincipalBadge', () => ({
  PrincipalBadge: () => null,
}));

import {
  ShareAccessComponent,
  expiryLabelOf,
  isInvitableEmail,
  outsideRefusalOf,
  sharingBeyondAccountsOf,
  splitAclEntries,
} from '../ShareAccessComponent';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const URL_A = 'https://spacer.test/api/spacer/v1/decks/D1/sharing';

const ORG = {
  kind: 'organization',
  uid: 'o1',
  name: 'Acme',
  externalAllowed: true,
};

const LINK = {
  id: 'l1',
  token: 't0k',
  url: 'https://datalayer.test/s/t0k',
  level: 'view',
  createdBy: 'u1',
  createdAt: '2026-12-01T00:00:00Z',
  expiresAt: null,
};

const INVITE = {
  email: 'jane@example.com',
  level: 'view',
  invitedBy: 'u1',
  createdAt: '2026-12-01T00:00:00Z',
  expiresAt: '2099-12-31T00:00:00Z',
};

const sharingOf = (overrides: Record<string, unknown> = {}) => ({
  success: true,
  sharing: {
    access: { view: { userUids: ['in1', 'out1'] } },
    owners: [{ kind: 'user', uid: 'u1' }],
    boundary: ORG,
    externalUserUids: ['out1'],
    invites: [INVITE],
    links: [LINK],
    ...overrides,
  },
});

type Answer = { status: number; body?: any };
let container: HTMLDivElement;
let root: Root;
let calls: { url: string; method: string; body?: any }[];
let answers: Record<string, Answer>;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  calls = [];
  answers = {};
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push({
        url: String(url),
        method,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      });
      const answer = answers[`${method} ${url}`] ?? { status: 404, body: {} };
      return {
        ok: answer.status >= 200 && answer.status < 300,
        status: answer.status,
        json: async () => {
          if (answer.body === undefined) {
            throw new Error('No body.');
          }
          return answer.body;
        },
      };
    }),
  );
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const text = () => container.textContent ?? '';
const section = (id: string) =>
  container.querySelector(
    `[data-sharing-section="${id}"]`,
  ) as HTMLElement | null;
const afterAutoSave = () => new Promise(resolve => setTimeout(resolve, 450));

async function open(props: Record<string, unknown> = {}) {
  await act(async () =>
    root.render(
      <ShareAccessComponent
        isOpen
        displayMode="inline"
        requestUrl={URL_A}
        resourceLabel="Deck"
        allowInvites
        allowLinks
        onClose={() => undefined}
        {...props}
      />,
    ),
  );
}

function typeInto(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value',
  )!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('the sharing answer beyond accounts', () => {
  it('reads the boundary, the external users, the invites and the links', () => {
    const beyond = sharingBeyondAccountsOf(sharingOf().sharing, {
      invites: true,
      links: true,
    });
    expect(beyond.boundary).toEqual(ORG);
    expect(beyond.externalUserUids).toEqual(['out1']);
    expect(beyond.invites).toEqual([INVITE]);
    expect(beyond.links[0].expiresAt).toBeNull();
  });

  it('fails on an answer without what the dialog offers', () => {
    expect(() =>
      sharingBeyondAccountsOf({ access: {} }, { invites: true, links: false }),
    ).toThrow('does not list its invites');
    expect(() =>
      sharingBeyondAccountsOf(
        { boundary: ORG, invites: [], links: [] },
        { invites: true, links: true },
      ),
    ).toThrow('external users');
    // No boundary: a service that has none (an agent) answers none.
    expect(
      sharingBeyondAccountsOf({ access: {} }, { invites: false, links: false }),
    ).toEqual({ boundary: null, externalUserUids: [], invites: [], links: [] });
  });

  it('puts the people outside apart, teams and organizations inside', () => {
    const { members, external } = splitAclEntries(
      [
        { kind: 'personal', uid: 'in1', levels: ['view'] },
        { kind: 'personal', uid: 'OUT1', levels: ['view'] },
        { kind: 'team', uid: 'out1', levels: ['view'] },
      ],
      ['out1'],
    );
    expect(members.map(e => `${e.kind}:${e.uid}`)).toEqual([
      'personal:in1',
      'team:out1',
    ]);
    expect(external.map(e => e.uid)).toEqual(['OUT1']);
  });

  it('says why outsiders are refused, and when links and invites end', () => {
    expect(outsideRefusalOf(ORG as any)).toBeNull();
    expect(outsideRefusalOf(null)).toBeNull();
    expect(
      outsideRefusalOf({ ...ORG, externalAllowed: false } as any),
    ).toContain('Acme does not allow sharing outside the organization');
    expect(
      outsideRefusalOf({
        kind: 'team',
        uid: 't1',
        name: 'Data',
        externalAllowed: false,
      }),
    ).toContain('The organization of Data');
    const now = new Date('2026-12-22T00:00:00Z');
    expect(expiryLabelOf(null, now)).toBe('Opens until revoked');
    expect(expiryLabelOf('2026-12-01T00:00:00Z', now)).toBe('Expired');
    expect(expiryLabelOf('2027-01-21T00:00:00Z', now)).toMatch(/^Until /);
    expect(isInvitableEmail(' jane@example.com ')).toBe(true);
    expect(isInvitableEmail('jane@example')).toBe(false);
    expect(isInvitableEmail('jane doe@example.com')).toBe(false);
  });
});

describe('ShareAccessComponent, beyond accounts', () => {
  it('draws the four boxes, the outsider in its own', async () => {
    answers[`GET ${URL_A}`] = { status: 200, body: sharingOf() };
    await open();
    expect(section('members')?.textContent).toContain('Members of Acme');
    expect(
      section('members')?.querySelector(
        '[data-sharing-principal="personal:in1"]',
      ),
    ).not.toBeNull();
    expect(
      section('members')?.querySelector(
        '[data-sharing-principal="personal:out1"]',
      ),
    ).toBeNull();
    const external = section('external')!;
    expect(
      external.querySelector('[data-sharing-principal="personal:out1"]')
        ?.textContent,
    ).toContain('External');
    expect(section('invites')?.textContent).toContain('jane@example.com');
    expect(section('invites')?.textContent).toContain('Pending');
    const linkInput = section('links')?.querySelector(
      'input[aria-label="View-only link"]',
    ) as HTMLInputElement;
    expect(linkInput.value).toBe(LINK.url);
    expect(section('links')?.textContent).toContain('Opens until revoked');
  });

  it('offers no external box for a personal resource, nor invites or links unasked', async () => {
    answers[`GET ${URL_A}`] = {
      status: 200,
      body: sharingOf({
        boundary: {
          kind: 'personal',
          uid: 'u1',
          name: 'Me',
          externalAllowed: true,
        },
        externalUserUids: [],
      }),
    };
    await open({ allowInvites: false, allowLinks: false });
    expect(section('members')?.textContent).toContain(
      'People, teams and organizations',
    );
    expect(section('external')).toBeNull();
    expect(section('invites')).toBeNull();
    expect(section('links')).toBeNull();
  });

  it('says it when the organization keeps to itself', async () => {
    answers[`GET ${URL_A}`] = {
      status: 200,
      body: sharingOf({ boundary: { ...ORG, externalAllowed: false } }),
    };
    await open();
    expect(
      container.querySelector('[data-sharing-refusal="external"]')?.textContent,
    ).toContain('Acme does not allow sharing outside the organization');
    expect(
      container.querySelector('[data-sharing-refusal="invites"]'),
    ).not.toBeNull();
    // Nothing to add outside; what is there can still be removed.
    expect(
      container.querySelector('input[aria-label="Search external users"]'),
    ).toBeNull();
    expect(
      container.querySelector('input[aria-label="Email address to invite"]'),
    ).toBeNull();
    expect(section('external')?.textContent).toContain('Remove');
    expect(section('invites')?.textContent).toContain('Revoke');
  });

  it('fails the load when the answer has no invites to show', async () => {
    answers[`GET ${URL_A}`] = {
      status: 200,
      body: sharingOf({ invites: undefined }),
    };
    await open();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'does not list its invites',
    );
  });

  it('invites an address, and lists it as pending', async () => {
    answers[`GET ${URL_A}`] = {
      status: 200,
      body: sharingOf({ invites: [] }),
    };
    answers[`POST ${URL_A}/invites`] = {
      status: 201,
      body: { success: true, invite: { ...INVITE, email: 'bob@example.com' } },
    };
    await open();
    const input = container.querySelector(
      'input[aria-label="Email address to invite"]',
    ) as HTMLInputElement;
    const send = container.querySelector(
      '[data-testid="sharing-send-invite"]',
    ) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    await act(async () => typeInto(input, 'bob@example.com'));
    expect(send.disabled).toBe(false);
    await act(async () => send.click());
    const posts = calls.filter(c => c.method === 'POST');
    expect(posts).toEqual([
      {
        url: `${URL_A}/invites`,
        method: 'POST',
        body: { email: 'bob@example.com', level: 'view' },
      },
    ]);
    expect(
      container.querySelector('[data-sharing-invite="bob@example.com"]')
        ?.textContent,
    ).toContain('Pending');
    expect(input.value).toBe('');
  });

  it('reads the sharing again when the address has an account', async () => {
    answers[`GET ${URL_A}`] = { status: 200, body: sharingOf({ invites: [] }) };
    answers[`POST ${URL_A}/invites`] = {
      status: 200,
      body: { success: true, granted: { kind: 'user', uid: 'out2' } },
    };
    await open();
    answers[`GET ${URL_A}`] = {
      status: 200,
      body: sharingOf({
        access: { view: { userUids: ['in1', 'out1', 'out2'] } },
        externalUserUids: ['out1', 'out2'],
        invites: [],
      }),
    };
    const input = container.querySelector(
      'input[aria-label="Email address to invite"]',
    ) as HTMLInputElement;
    await act(async () => typeInto(input, 'carol@example.com'));
    await act(async () =>
      (
        container.querySelector(
          '[data-testid="sharing-send-invite"]',
        ) as HTMLButtonElement
      ).click(),
    );
    expect(calls.filter(c => c.method === 'GET')).toHaveLength(2);
    expect(
      section('external')?.querySelector(
        '[data-sharing-principal="personal:out2"]',
      ),
    ).not.toBeNull();
    // What the service granted is not sent back.
    await act(afterAutoSave);
    expect(calls.filter(c => c.method === 'PUT')).toHaveLength(0);
  });

  it('says a refused invite where it was asked', async () => {
    answers[`GET ${URL_A}`] = { status: 200, body: sharingOf({ invites: [] }) };
    answers[`POST ${URL_A}/invites`] = {
      status: 502,
      body: { detail: 'The invitation could not be sent (500).' },
    };
    await open();
    const input = container.querySelector(
      'input[aria-label="Email address to invite"]',
    ) as HTMLInputElement;
    await act(async () => typeInto(input, 'bob@example.com'));
    await act(async () =>
      (
        container.querySelector(
          '[data-testid="sharing-send-invite"]',
        ) as HTMLButtonElement
      ).click(),
    );
    expect(
      section('invites')?.querySelector('[role="alert"]')?.textContent,
    ).toBe('The invitation could not be sent (500).');
    expect(
      container.querySelector('[data-sharing-invite="bob@example.com"]'),
    ).toBeNull();
  });

  it('revokes an invite by its address', async () => {
    answers[`GET ${URL_A}`] = { status: 200, body: sharingOf() };
    const deleteUrl = `${URL_A}/invites/${encodeURIComponent(INVITE.email)}`;
    answers[`DELETE ${deleteUrl}`] = { status: 204 };
    await open();
    const revoke = container.querySelector(
      `[aria-label="Revoke the invite of ${INVITE.email}"]`,
    ) as HTMLButtonElement;
    await act(async () => revoke.click());
    expect(calls.some(c => c.method === 'DELETE' && c.url === deleteUrl)).toBe(
      true,
    );
    expect(
      container.querySelector(`[data-sharing-invite="${INVITE.email}"]`),
    ).toBeNull();
  });

  it('makes a 30-day link and revokes it', async () => {
    answers[`GET ${URL_A}`] = { status: 200, body: sharingOf({ links: [] }) };
    answers[`POST ${URL_A}/links`] = {
      status: 201,
      body: { ...LINK, id: 'l2', expiresAt: '2099-01-01T00:00:00Z' },
    };
    answers[`DELETE ${URL_A}/links/l2`] = { status: 204 };
    await open();
    expect(
      container
        .querySelector('[data-sharing-link-expiry]')
        ?.getAttribute('data-sharing-link-expiry'),
    ).toBe('30');
    await act(async () =>
      (
        container.querySelector(
          '[data-testid="sharing-create-link"]',
        ) as HTMLButtonElement
      ).click(),
    );
    expect(calls.find(c => c.method === 'POST')).toEqual({
      url: `${URL_A}/links`,
      method: 'POST',
      body: { expiresInDays: 30 },
    });
    expect(container.querySelector('[data-sharing-link="l2"]')).not.toBeNull();
    await act(async () =>
      (
        container.querySelector(
          '[data-sharing-link="l2"] [aria-label="Revoke this link"]',
        ) as HTMLButtonElement
      ).click(),
    );
    expect(calls.some(c => c.method === 'DELETE')).toBe(true);
    expect(container.querySelector('[data-sharing-link="l2"]')).toBeNull();
  });

  it('undoes a change the service refuses, and says why', async () => {
    answers[`GET ${URL_A}`] = { status: 200, body: sharingOf() };
    answers[`PUT ${URL_A}`] = {
      status: 403,
      body: {
        detail:
          'Acme does not allow sharing outside the organization: Jane Doe.',
      },
    };
    await open();
    const remove = Array.from(
      section('members')!.querySelectorAll('button'),
    ).find(button => button.textContent === 'Remove') as HTMLButtonElement;
    await act(async () => remove.click());
    expect(
      section('members')?.querySelector(
        '[data-sharing-principal="personal:in1"]',
      ),
    ).toBeNull();
    await act(afterAutoSave);
    expect(calls.filter(c => c.method === 'PUT')).toHaveLength(1);
    expect(
      container.querySelector('[data-sharing-save-refusal]')?.textContent,
    ).toContain('does not allow sharing outside the organization');
    // Back as it was, and the form is not locked.
    expect(
      section('members')?.querySelector(
        '[data-sharing-principal="personal:in1"]',
      ),
    ).not.toBeNull();
    expect(text()).not.toContain('Sharing access is restricted');
    // The undo is not sent.
    await act(afterAutoSave);
    expect(calls.filter(c => c.method === 'PUT')).toHaveLength(1);
  });

  it('takes the external users from the answer of a save', async () => {
    answers[`GET ${URL_A}`] = { status: 200, body: sharingOf() };
    answers[`PUT ${URL_A}`] = {
      status: 200,
      body: sharingOf({
        access: { view: { userUids: ['in1'] } },
        externalUserUids: [],
      }),
    };
    await open();
    const remove = Array.from(
      section('external')!.querySelectorAll('button'),
    ).find(button => button.textContent === 'Remove') as HTMLButtonElement;
    await act(async () => remove.click());
    await act(afterAutoSave);
    const put = calls.find(c => c.method === 'PUT');
    expect(put?.body.access.view.userUids).toEqual(['in1']);
    expect(section('external')?.textContent).toContain('No external users.');
  });

  it('refuses a transport with invites or links', () => {
    expect(() =>
      act(() =>
        root.render(
          <ShareAccessComponent
            isOpen
            displayMode="inline"
            transport={{ load: async () => ({}), save: async () => undefined }}
            resourceLabel="Deck"
            allowLinks
            onClose={() => undefined}
          />,
        ),
      ),
    ).toThrow('give requestUrl, not a transport');
  });
});
