/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * Reading the sharing of a resource: rows in the shape of the list while it
 * is read, the list once the service has answered, whatever re-rendered
 * meanwhile; a load that failed is said where the list would be, with a way
 * to try again; and somebody who may open the resource but not share it
 * sees the same panel, read-only, with one sentence — never an error.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';

vi.mock('../../../state', () => ({
  useIAMStore: () => ({ token: 'a-token', user: { uid: 'u1', roles: [] } }),
  // No IAM address: the principals to share with are not looked up here.
  useCoreStore: () => ({ configuration: {} }),
}));
vi.mock('../../principal/PrincipalAvatar', () => ({
  PrincipalAvatar: () => null,
}));

import { ShareAccessComponent } from '../ShareAccessComponent';
import {
  canManageSharing,
  inheritedLabelOf,
  SHARING_NOT_MANAGED,
  sharingInheritedOf,
} from '../sharingModel';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const URL_A = 'https://spacer.test/api/spacer/v1/spaces/A/sharing';
const URL_B = 'https://spacer.test/api/spacer/v1/spaces/B/sharing';

type Pending = { url: string; answer: (status: number, body: any) => void };

let container: HTMLDivElement;
let root: Root;
let pending: Pending[];

const share = (props: Record<string, unknown>) => (
  <ShareAccessComponent
    isOpen
    displayMode="inline"
    resourceLabel="Space"
    onClose={() => undefined}
    {...props}
  />
);

const sharingOf = (teamUid: string) => ({
  success: true,
  sharing: {
    access: { view: { teamUids: [teamUid] } },
    owners: [{ kind: 'user', uid: 'u1' }],
  },
});

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  pending = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(
      (url: string) =>
        new Promise(resolve => {
          pending.push({
            url: String(url),
            answer: (status, body) =>
              resolve({
                ok: status >= 200 && status < 300,
                status,
                json: async () => body,
              }),
          });
        }),
    ),
  );
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const text = () => container.textContent ?? '';
const find = (selector: string) => container.querySelector(selector);
const reading = () => find('[data-sharing-skeleton]') !== null;

describe('ShareAccessComponent, reading the sharing', () => {
  it('leaves the skeleton when the answer arrives after a re-render', async () => {
    await act(async () => root.render(share({ requestUrl: URL_A })));
    expect(reading()).toBe(true);
    // The space's name arrives while the sharing is still being read.
    await act(async () =>
      root.render(share({ requestUrl: URL_A, resourceName: 'A space' })),
    );
    expect(pending.filter(p => p.url === URL_A)).toHaveLength(1);
    await act(async () => pending[0].answer(200, sharingOf('t1')));
    expect(reading()).toBe(false);
    expect(text()).not.toContain('could not be read');
    expect(find('[data-sharing-row="team:t1"]')).not.toBeNull();
  });

  it('reads again when the resource changes before the first answer', async () => {
    await act(async () => root.render(share({ requestUrl: URL_A })));
    await act(async () => root.render(share({ requestUrl: URL_B })));
    expect(pending.map(p => p.url)).toEqual([URL_A, URL_B]);
    // The dropped answer changes nothing; the second one ends the loading.
    await act(async () => pending[0].answer(200, sharingOf('t1')));
    expect(reading()).toBe(true);
    await act(async () => pending[1].answer(200, sharingOf('t2')));
    expect(reading()).toBe(false);
  });

  it('reads again after the address was withdrawn mid-flight', async () => {
    await act(async () => root.render(share({ requestUrl: URL_A })));
    await act(async () => root.render(share({})));
    await act(async () => root.render(share({ requestUrl: URL_A })));
    expect(pending).toHaveLength(2);
    await act(async () => pending[1].answer(200, sharingOf('t1')));
    expect(reading()).toBe(false);
  });

  it('has the field to add from the first frame, so the focus lands in it', async () => {
    await act(async () => root.render(share({ requestUrl: URL_A })));
    const input = find('[data-testid="sharing-add-input"]') as HTMLInputElement;
    expect(input.disabled).toBe(false);
    expect(input.getAttribute('role')).toBe('combobox');
    // Nothing is added before the sharing is read.
    expect(
      (find('[data-testid="sharing-add"]') as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('says a failed load where the list would be, and reads again on demand', async () => {
    await act(async () => root.render(share({ requestUrl: URL_A })));
    await act(async () =>
      pending[0].answer(500, { success: false, message: 'Solr is down.' }),
    );
    expect(reading()).toBe(false);
    const alert = find('[role="alert"]');
    expect(alert?.textContent).toContain('Who has access could not be read');
    expect(alert?.textContent).toContain('Solr is down.');
    await act(async () =>
      (find('[data-testid="sharing-retry"]') as HTMLElement).click(),
    );
    expect(pending).toHaveLength(2);
    await act(async () => pending[1].answer(200, sharingOf('t1')));
    expect(find('[role="alert"]')).toBeNull();
    expect(find('[data-sharing-row="team:t1"]')).not.toBeNull();
  });

  it('shows what the space gives, read-only, with the way to its sharing', async () => {
    await act(async () =>
      root.render(
        share({
          requestUrl: URL_A,
          inheritedLink: () => ({ href: '/acme/research' }),
        }),
      ),
    );
    await act(async () =>
      pending[0].answer(200, {
        success: true,
        sharing: {
          ...sharingOf('t1').sharing,
          canManage: true,
          inherited: [{ kind: 'space', uid: 's1', name: 'Research' }],
        },
      }),
    );
    const row = find('[data-sharing-inherited-row="s1"]');
    expect(row?.textContent).toContain('Everyone in Research');
    expect(row?.querySelector('select, button')).toBeNull();
    expect(row?.querySelector('a')?.getAttribute('href')).toBe(
      '/acme/research',
    );
    expect(find('[data-sharing-not-managed]')).toBeNull();
  });

  it('is read-only, in one sentence, for somebody who may open it but not share it', async () => {
    const restricted: [boolean, string | undefined][] = [];
    await act(async () =>
      root.render(
        share({
          requestUrl: URL_A,
          resourceLabel: 'Notebook',
          viewerLevel: 'update',
          resourceUrl: 'https://datalayer.test/acme/research/notebooks/n1',
          onSharingAccessRestrictedChange: (is: boolean, why?: string) =>
            restricted.push([is, why]),
        }),
      ),
    );
    await act(async () =>
      pending[0].answer(200, {
        success: false,
        message: 'Not authorized to manage notebook sharing.',
        sharing: {
          canManage: false,
          inherited: [{ kind: 'space', uid: 's1', name: 'Research' }],
        },
      }),
    );
    expect(reading()).toBe(false);
    expect(find('[data-sharing-not-managed]')?.textContent).toBe(
      `You can open this notebook, not change who has access. ${SHARING_NOT_MANAGED}`,
    );
    // The same panel, not an error: nothing alarms, nothing can be changed.
    expect(find('[role="alert"]')).toBeNull();
    expect(find('[data-testid="sharing-add-input"]')).toBeNull();
    expect(find('select')).toBeNull();
    // What they may know is said: their role, and what the space gives.
    expect(find('[data-sharing-self]')?.textContent).toContain('Can edit');
    expect(find('[data-sharing-inherited-row="s1"]')?.textContent).toContain(
      'Everyone in Research',
    );
    // No dead end: the link to it can be copied.
    expect(find('[data-sharing-own-link]')?.textContent).toContain('Copy link');
    expect(restricted[restricted.length - 1]).toEqual([
      true,
      SHARING_NOT_MANAGED,
    ]);
  });

  it('is read-only too when the service refuses the reading', async () => {
    await act(async () => root.render(share({ requestUrl: URL_A })));
    await act(async () =>
      pending[0].answer(403, {
        success: false,
        message: 'You are not authorized to read the sharing of this space.',
      }),
    );
    expect(reading()).toBe(false);
    expect(find('[role="alert"]')).toBeNull();
    expect(find('[data-sharing-not-managed]')?.textContent).toContain(
      'You are not authorized to read the sharing',
    );
  });

  it('reads nothing while it is closed, and is titled by what it shares', async () => {
    // jsdom has none, and the dialog watches its own size.
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    await act(async () =>
      root.render(
        <ShareAccessComponent
          isOpen={false}
          requestUrl={URL_A}
          resourceLabel="Document"
          onClose={() => undefined}
        />,
      ),
    );
    expect(pending).toHaveLength(0);
    await act(async () =>
      root.render(
        <ShareAccessComponent
          isOpen
          requestUrl={URL_A}
          resourceLabel="Document"
          resourceName="Q4 plan"
          resourceLocation="Finance"
          onClose={() => undefined}
        />,
      ),
    );
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain('Share “Q4 plan”');
    expect(dialog?.textContent).toContain('Document · in the space Finance');
    expect(document.activeElement?.getAttribute('data-testid')).toBe(
      'sharing-add-input',
    );
    expect(pending).toHaveLength(1);
  });
});

describe('a sharing answer', () => {
  it('manages unless it says it does not', () => {
    expect(canManageSharing({ access: {} })).toBe(true);
    expect(canManageSharing({ canManage: true })).toBe(true);
    expect(canManageSharing({ canManage: false })).toBe(false);
    expect(canManageSharing(null)).toBe(true);
  });

  it('inherits from its space, or from nothing', () => {
    expect(sharingInheritedOf({})).toEqual([]);
    expect(
      sharingInheritedOf({
        inherited: [{ kind: 'space', uid: 's1', name: 'A' }],
      }),
    ).toEqual([{ kind: 'space', uid: 's1', name: 'A' }]);
    expect(() =>
      sharingInheritedOf({ inherited: [{ kind: 'team' }] }),
    ).toThrow();
    expect(inheritedLabelOf({ kind: 'space', uid: 's1', name: 'A' })).toBe(
      'Everyone in A',
    );
    expect(inheritedLabelOf({ kind: 'space', uid: 's1', name: '' })).toBe(
      'Everyone in its space',
    );
  });
});
