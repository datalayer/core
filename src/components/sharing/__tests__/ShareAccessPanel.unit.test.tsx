/*
 * Copyright (c) 2023-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * The share panel of somebody who manages the sharing: one list of who has
 * access, one field to add (a person found by name, or an email invited —
 * said before anything is sent), the general access with its link, and what
 * the panel does when the service refuses a change. Every request is
 * answered here: no invitation leaves the test.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';

vi.mock('../../../state', () => ({
  useIAMStore: () => ({
    token: 'a-token',
    user: { uid: 'u1', handle: 'ada', displayName: 'Ada Lovelace', roles: [] },
  }),
  useCoreStore: () => ({ configuration: { iamUrl: 'https://iam.test' } }),
}));
vi.mock('../../principal/PrincipalAvatar', () => ({
  PrincipalAvatar: () => null,
}));

import { ShareAccessComponent, SAVE_SETTLES_MS } from '../ShareAccessComponent';
import {
  expiryLabelOf,
  isInvitableEmail,
  outsideRefusalOf,
  sharingBeyondAccountsOf,
  type SharingExposure,
} from '../sharingModel';
import { SEARCH_SETTLES_MS } from '../usePrincipalDirectory';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const URL_A = 'https://spacer.test/api/spacer/v1/decks/D1/sharing';
const SEARCH = 'https://iam.test/api/iam/v1/principals/search';

const ORG = {
  kind: 'organization',
  uid: 'o1',
  name: 'Acme',
  externalAllowed: true,
};

const LINK = {
  uid: 'l1',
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
    access: { view: { userUids: ['in1', 'out1'], teamUids: ['t1'] } },
    owners: [{ kind: 'user', uid: 'u1', handle: 'ada', name: 'Ada Lovelace' }],
    boundary: ORG,
    externalUserUids: ['out1'],
    inherited: [{ kind: 'space', uid: 's1', name: 'Finance' }],
    invites: [INVITE],
    links: [],
    ...overrides,
  },
});

const GRACE = {
  success: true,
  data: {
    users: [
      {
        uid: 'u9',
        handle_s: 'grace',
        first_name_t: 'Grace',
        last_name_t: 'Hopper',
      },
    ],
    teams: [],
    organizations: [],
  },
};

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
const find = (selector: string) =>
  container.querySelector(selector) as HTMLElement | null;
const wait = (ms: number) =>
  act(() => new Promise<void>(resolve => setTimeout(resolve, ms)));
const afterSave = () => wait(SAVE_SETTLES_MS + 60);
const afterSearch = () => wait(SEARCH_SETTLES_MS + 60);
const sent = (method: string, url = URL_A) =>
  calls.filter(call => call.method === method && call.url === url);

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

async function type(value: string) {
  const input = find('[data-testid="sharing-add-input"]') as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await afterSearch();
}

async function choose(select: HTMLElement | null, value: string) {
  await act(async () => {
    (select as HTMLSelectElement).value = value;
    select!.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

const click = (element: Element | null) =>
  act(async () => (element as HTMLElement).click());

const press = (key: string) =>
  act(async () => {
    find('[data-testid="sharing-add-input"]')!.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true }),
    );
  });

describe('the sharing answer beyond accounts', () => {
  it('reads the boundary, the external users, the invites and the links', () => {
    const beyond = sharingBeyondAccountsOf(
      sharingOf({ links: [LINK] }).sharing,
      { invites: true, links: true },
    );
    expect(beyond.boundary).toEqual(ORG);
    expect(beyond.externalUserUids).toEqual(['out1']);
    expect(beyond.invites).toEqual([INVITE]);
    expect(beyond.links[0].expiresAt).toBeNull();
  });

  it('fails on an answer without what the panel offers', () => {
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
    expect(expiryLabelOf(null, now)).toBe('Until it is turned off');
    expect(expiryLabelOf('2026-12-01T00:00:00Z', now)).toBe('Expired');
    expect(expiryLabelOf('2027-01-21T00:00:00Z', now)).toMatch(/^Until /);
    expect(isInvitableEmail(' jane@example.com ')).toBe(true);
    expect(isInvitableEmail('jane@example')).toBe(false);
    expect(isInvitableEmail('jane doe@example.com')).toBe(false);
    expect(isInvitableEmail('jane@@example.com')).toBe(false);
    expect(isInvitableEmail('@example.com')).toBe(false);
    expect(isInvitableEmail('jane@.com')).toBe(false);
    expect(isInvitableEmail('jane@example.')).toBe(false);
    expect(isInvitableEmail('jane@a.b.c')).toBe(true);
    // A long hostile value is read at once.
    const began = Date.now();
    expect(isInvitableEmail(`a@${'.'.repeat(200000)}`)).toBe(true);
    expect(isInvitableEmail(`${'a'.repeat(200000)}@`)).toBe(false);
    expect(Date.now() - began).toBeLessThan(500);
  });
});

describe('who has access', () => {
  it('is one list: the owner, the space, people and teams, the invited', async () => {
    answers[`GET ${URL_A}`] = { status: 200, body: sharingOf() };
    const exposures: SharingExposure[] = [];
    await open({
      inheritedLink: () => ({ href: '/acme/finance' }),
      onExposureChange: (exposure: SharingExposure) => exposures.push(exposure),
    });
    const rows = Array.from(
      find('[data-sharing-list]')!.children,
      row => row.textContent ?? '',
    );
    expect(rows).toHaveLength(6);
    expect(rows[0]).toContain('Ada Lovelace');
    expect(rows[0]).toContain('(you)');
    expect(rows[0]).toContain('Owner');
    expect(rows[1]).toContain('Everyone in Finance');
    expect(
      find('[data-sharing-inherited-row="s1"] a')?.getAttribute('href'),
    ).toBe('/acme/finance');
    expect(find('[data-sharing-row="personal:out1"]')?.textContent).toContain(
      'Outside Acme',
    );
    expect(find('[data-sharing-row="team:t1"]')?.textContent).toContain('Team');
    expect(
      find('[data-sharing-invite="jane@example.com"]')?.textContent,
    ).toMatch(/Invited, not signed up yet.*Can view/);
    // Roles are said in plain words, and no identifier is drawn.
    expect(
      find('[data-sharing-row="personal:in1"] select')?.textContent,
    ).toContain('Can viewCan editCan run');
    expect(text()).not.toMatch(/\bin1\b|\bout1\b|\bt1\b/);
    // The Share button is told how far it is shared, with no request of its own.
    expect(exposures[exposures.length - 1]).toEqual({
      canManage: true,
      shares: 4,
      link: false,
      public: false,
      inherited: true,
    });
    expect(sent('GET')).toHaveLength(1);
    // The people are named by one request, whatever their number.
    expect(calls.filter(call => call.url.endsWith('/users/bulk'))).toHaveLength(
      1,
    );
  });

  it('says how to start when nobody is named', async () => {
    answers[`GET ${URL_A}`] = {
      status: 200,
      body: sharingOf({ access: {}, invites: [], inherited: [] }),
    };
    await open();
    expect(find('[data-sharing-empty]')?.textContent).toContain(
      'Only you so far',
    );
  });

  it('changes a role at once, saves behind it and says Saved', async () => {
    answers[`GET ${URL_A}`] = { status: 200, body: sharingOf() };
    answers[`PUT ${URL_A}`] = { status: 200, body: { success: true } };
    await open();
    await choose(find('[data-sharing-row="personal:in1"] select'), 'update');
    expect(
      find('[data-sharing-row="personal:in1"] select')?.getAttribute(
        'data-sharing-role',
      ),
    ).toBe('update');
    expect(sent('PUT')).toHaveLength(0);
    await afterSave();
    expect(sent('PUT')).toHaveLength(1);
    expect(sent('PUT')[0].body.access.update.userUids).toEqual(['in1']);
    expect(sent('PUT')[0].body.access.view.userUids).toEqual(['out1']);
    expect(find('[data-sharing-status]')?.textContent).toBe('Saved');
  });

  it('undoes a change the service refuses, and says why', async () => {
    answers[`GET ${URL_A}`] = { status: 200, body: sharingOf() };
    answers[`PUT ${URL_A}`] = {
      status: 403,
      body: { detail: 'Acme does not allow sharing outside the organization.' },
    };
    await open();
    await click(
      find('[data-sharing-row="personal:in1"] [data-sharing-remove]'),
    );
    expect(find('[data-sharing-row="personal:in1"]')).toBeNull();
    await afterSave();
    expect(find('[data-sharing-row="personal:in1"]')).not.toBeNull();
    expect(find('[data-sharing-save-refusal]')?.textContent).toContain(
      'Acme does not allow sharing outside the organization.',
    );
    // Back where it was: nothing more is sent.
    await afterSave();
    expect(sent('PUT')).toHaveLength(1);
  });

  it('asks before somebody removes their own access', async () => {
    answers[`GET ${URL_A}`] = {
      status: 200,
      body: sharingOf({
        access: { update: { userUids: ['u1'] } },
        owners: [{ kind: 'user', uid: 'u0' }],
      }),
    };
    answers[`PUT ${URL_A}`] = { status: 200, body: { success: true } };
    await open();
    await click(find('[data-sharing-row="personal:u1"] [data-sharing-remove]'));
    const confirm = find('[data-sharing-confirm="remove-self"]')!;
    expect(confirm.textContent).toContain('Remove your own access?');
    await afterSave();
    expect(sent('PUT')).toHaveLength(0);
    await click(confirm.querySelectorAll('button')[1]);
    await afterSave();
    expect(sent('PUT')[0].body.access.update.userUids).toEqual([]);
  });
});

describe('adding someone', () => {
  it('finds a person by name, takes a role, and adds on Enter', async () => {
    answers[`GET ${URL_A}`] = { status: 200, body: sharingOf() };
    answers[`POST ${SEARCH}`] = { status: 200, body: GRACE };
    answers[`PUT ${URL_A}`] = { status: 200, body: { success: true } };
    await open();
    await type('gra');
    expect(sent('POST', SEARCH)[0].body).toEqual({
      query: 'gra',
      principalTypes: ['user', 'team', 'organization'],
    });
    const suggestion = find('[data-sharing-suggestion="personal:u9"]')!;
    expect(suggestion.textContent).toContain('Grace Hopper');
    expect(suggestion.textContent).toContain('@grace');
    await press('Enter');
    expect(find('[data-sharing-picked="personal:u9"]')).not.toBeNull();
    await choose(find('[data-testid="sharing-add-level"]'), 'update');
    await press('Enter');
    // There at once, named, with the role chosen.
    const row = find('[data-sharing-row="personal:u9"]')!;
    expect(row.textContent).toContain('Grace Hopper');
    expect(row.querySelector('select')?.getAttribute('data-sharing-role')).toBe(
      'update',
    );
    await afterSave();
    expect(sent('PUT')[0].body.access.update.userUids).toEqual(['u9']);
    // Somebody the search named is not asked for again.
    expect(
      calls
        .filter(call => call.url.endsWith('/users/bulk'))
        .flatMap(call => call.body.userIds),
    ).not.toContain('u9');
  });

  it('says an unknown address will be invited, and sends only on Send invite', async () => {
    answers[`GET ${URL_A}`] = { status: 200, body: sharingOf() };
    answers[`POST ${SEARCH}`] = {
      status: 200,
      body: {
        success: true,
        data: { users: [], teams: [], organizations: [] },
      },
    };
    answers[`POST ${URL_A}/invites`] = {
      status: 201,
      body: {
        invite: { ...INVITE, email: 'new@example.com', level: 'update' },
      },
    };
    await open();
    await choose(find('[data-testid="sharing-add-level"]'), 'update');
    await type('new@example.com');
    const suggestion = find(
      '[data-sharing-suggestion="email:new@example.com"]',
    )!;
    expect(suggestion.textContent).toContain('Invite new@example.com');
    await click(suggestion);
    expect(find('[data-sharing-invite-notice]')?.textContent).toContain(
      'new@example.com has no account',
    );
    expect(find('[data-testid="sharing-add"]')?.textContent).toBe(
      'Send invite',
    );
    // Nothing is sent before the person says so.
    expect(sent('POST', `${URL_A}/invites`)).toHaveLength(0);
    await click(find('[data-testid="sharing-add"]'));
    expect(sent('POST', `${URL_A}/invites`)[0].body).toEqual({
      email: 'new@example.com',
      level: 'update',
    });
    expect(
      find('[data-sharing-invite="new@example.com"]')?.textContent,
    ).toContain('Can edit');
    expect(find('[data-sharing-status]')?.textContent).toBe('Saved');
  });

  it('reads the sharing again when the address has an account', async () => {
    answers[`GET ${URL_A}`] = { status: 200, body: sharingOf() };
    answers[`POST ${SEARCH}`] = {
      status: 200,
      body: { success: true, data: { users: [] } },
    };
    answers[`POST ${URL_A}/invites`] = {
      status: 200,
      body: { granted: true, userUid: 'u7', level: 'view' },
    };
    await open();
    await type('known@example.com');
    await click(find('[data-sharing-suggestion="email:known@example.com"]'));
    answers[`GET ${URL_A}`] = {
      status: 200,
      body: sharingOf({ access: { view: { userUids: ['in1', 'u7'] } } }),
    };
    await click(find('[data-testid="sharing-add"]'));
    expect(sent('GET')).toHaveLength(2);
    expect(find('[data-sharing-row="personal:u7"]')).not.toBeNull();
    expect(find('[data-sharing-invite="known@example.com"]')).toBeNull();
  });

  it('says a refused invitation where it was asked', async () => {
    answers[`GET ${URL_A}`] = { status: 200, body: sharingOf() };
    answers[`POST ${SEARCH}`] = {
      status: 200,
      body: { success: true, data: { users: [] } },
    };
    answers[`POST ${URL_A}/invites`] = {
      status: 429,
      body: { detail: 'Too many invitations today.' },
    };
    await open();
    await type('new@example.com');
    await click(find('[data-sharing-suggestion="email:new@example.com"]'));
    await click(find('[data-testid="sharing-add"]'));
    expect(find('[data-sharing-invite-error]')?.textContent).toContain(
      'Too many invitations today.',
    );
    expect(find('[data-sharing-invite="new@example.com"]')).toBeNull();
  });

  it('cancels an invitation, and puts it back when the service refuses', async () => {
    answers[`GET ${URL_A}`] = { status: 200, body: sharingOf() };
    await open();
    const cancel = () =>
      find('[data-sharing-invite="jane@example.com"] [data-sharing-remove]');
    answers[`DELETE ${URL_A}/invites/jane%40example.com`] = {
      status: 500,
      body: { detail: 'Try later.' },
    };
    await click(cancel());
    expect(find('[data-sharing-invite="jane@example.com"]')).not.toBeNull();
    expect(find('[data-sharing-invite-error]')?.textContent).toContain(
      'Try later.',
    );
    answers[`DELETE ${URL_A}/invites/jane%40example.com`] = { status: 204 };
    await click(cancel());
    expect(find('[data-sharing-invite="jane@example.com"]')).toBeNull();
  });

  it('offers no invitation where the organization keeps to itself', async () => {
    answers[`GET ${URL_A}`] = {
      status: 200,
      body: sharingOf({ boundary: { ...ORG, externalAllowed: false } }),
    };
    answers[`POST ${SEARCH}`] = {
      status: 200,
      body: { success: true, data: { users: [] } },
    };
    await open();
    expect(find('[data-sharing-refusal]')?.textContent).toContain(
      'Acme does not allow sharing outside the organization',
    );
    await type('new@example.com');
    expect(find('[data-sharing-suggestion]')).toBeNull();
    // Who is there can still be removed.
    expect(
      find('[data-sharing-row="personal:out1"] [data-sharing-remove]'),
    ).not.toBeNull();
  });
});

describe('general access', () => {
  it('is restricted, then open to anyone with a 30-day link, copied with a confirmation', async () => {
    answers[`GET ${URL_A}`] = { status: 200, body: sharingOf() };
    answers[`POST ${URL_A}/links`] = { status: 201, body: LINK };
    const copied: string[] = [];
    vi.stubGlobal('navigator', {
      onLine: true,
      clipboard: {
        writeText: async (value: string) => void copied.push(value),
      },
    });
    await open({ resourceUrl: 'https://datalayer.test/acme/finance/decks/D1' });
    expect(
      find('[data-sharing-general-access]')?.getAttribute(
        'data-sharing-general-access',
      ),
    ).toBe('restricted');
    // Restricted: the link is the deck's own, for who has access.
    await click(find('[data-testid="sharing-copy-link"]'));
    expect(copied).toEqual(['https://datalayer.test/acme/finance/decks/D1']);
    await choose(find('[data-testid="sharing-general"]'), 'link');
    expect(sent('POST', `${URL_A}/links`)[0].body).toEqual({
      expiresInDays: 30,
    });
    expect(
      find('[data-sharing-general-access]')?.getAttribute(
        'data-sharing-general-access',
      ),
    ).toBe('link');
    expect(find('[data-sharing-link="l1"]')?.textContent).toContain(LINK.url);
    await click(find('[data-testid="sharing-copy-link"]'));
    expect(copied[1]).toBe(LINK.url);
    expect(find('[data-testid="sharing-copy-link"]')?.textContent).toBe(
      'Copied',
    );
  });

  it('asks before the link is turned off', async () => {
    answers[`GET ${URL_A}`] = {
      status: 200,
      body: sharingOf({ links: [LINK] }),
    };
    answers[`DELETE ${URL_A}/links/l1`] = { status: 204 };
    await open();
    await choose(find('[data-testid="sharing-general"]'), 'restricted');
    const confirm = find('[data-sharing-confirm="links-off"]')!;
    expect(confirm.textContent).toContain('Turn link sharing off?');
    expect(sent('DELETE', `${URL_A}/links/l1`)).toHaveLength(0);
    // Cancel is the first answer: the link stays.
    await click(confirm.querySelectorAll('button')[0]);
    expect(find('[data-sharing-link="l1"]')).not.toBeNull();
    await choose(find('[data-testid="sharing-general"]'), 'restricted');
    await click(
      find('[data-sharing-confirm="links-off"]')!.querySelectorAll('button')[1],
    );
    expect(sent('DELETE', `${URL_A}/links/l1`)).toHaveLength(1);
    expect(find('[data-sharing-link="l1"]')).toBeNull();
    expect(
      find('[data-sharing-general-access]')?.getAttribute(
        'data-sharing-general-access',
      ),
    ).toBe('restricted');
  });

  it('stays restricted, and says why, when the link is refused', async () => {
    answers[`GET ${URL_A}`] = { status: 200, body: sharingOf() };
    answers[`POST ${URL_A}/links`] = {
      status: 403,
      body: { detail: 'Links are turned off for Acme.' },
    };
    await open();
    await choose(find('[data-testid="sharing-general"]'), 'link');
    expect(find('[data-sharing-link-error]')?.textContent).toContain(
      'Links are turned off for Acme.',
    );
    expect(
      (find('[data-testid="sharing-general"]') as HTMLSelectElement).value,
    ).toBe('restricted');
  });

  it('is not offered where there is neither link nor address', async () => {
    answers[`GET ${URL_A}`] = {
      status: 200,
      body: sharingOf({ boundary: null, externalUserUids: undefined }),
    };
    await open({ allowInvites: false, allowLinks: false });
    expect(text()).not.toContain('General access');
    expect(
      find('[data-testid="sharing-add-input"]')?.getAttribute('placeholder'),
    ).toBe('Add by name or handle');
  });

  it('refuses a transport with invites or links', () => {
    const transport = {
      load: async () => ({ success: true, sharing: {} }),
      save: async () => undefined,
    };
    expect(() =>
      act(() =>
        root.render(
          <ShareAccessComponent
            isOpen
            transport={transport}
            resourceLabel="Agent"
            allowInvites
            onClose={() => undefined}
          />,
        ),
      ),
    ).toThrow('give requestUrl, not a transport');
  });
});

describe('offline', () => {
  it('says so, and changes nothing until back online', async () => {
    answers[`GET ${URL_A}`] = { status: 200, body: sharingOf() };
    await open();
    await act(async () => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(find('[data-sharing-offline]')?.textContent).toContain(
      'You are offline',
    );
    expect(
      (find('[data-sharing-row="personal:in1"] select') as HTMLSelectElement)
        .disabled,
    ).toBe(true);
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });
    expect(find('[data-sharing-offline]')).toBeNull();
  });
});
