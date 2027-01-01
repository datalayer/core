/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * The session of a page that is not a Datalayer application, and the
 * artifacts of the reader's spaces listed in it. The cache and the stores
 * are stood in for: no service is called.
 */

import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const core = vi.hoisted(() => ({
  spaces: [] as unknown[],
  artifacts: [] as unknown[],
  asked: [] as string[],
  iam: { token: undefined as string | undefined, user: undefined as unknown },
  login: vi.fn(),
  logout: vi.fn(),
  setConfiguration: vi.fn(),
}));

vi.mock('../../../hooks/useCache', () => ({
  useCache: () => ({
    useUserSpaces: () => ({
      data: core.spaces,
      isLoading: false,
      isError: false,
    }),
  }),
}));

vi.mock('../../../state', () => ({
  useIAMStore: (select?: (state: unknown) => unknown) =>
    select ? select(core.iam) : core.iam,
  iamStore: {
    getState: () => ({ ...core.iam, login: core.login, logout: core.logout }),
    subscribe: () => () => undefined,
  },
  coreStore: {
    getState: () => ({ setConfiguration: core.setConfiguration }),
  },
}));

import { DatalayerSession, SpaceArtifacts } from '..';

const roots: Root[] = [];
const mount = (element: ReturnType<typeof createElement>): HTMLElement => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push(root);
  act(() => root.render(element));
  return host;
};
const type = (field: HTMLInputElement, value: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
const submit = (form: HTMLFormElement) =>
  act(async () => {
    form.dispatchEvent(
      new Event('submit', { bubbles: true, cancelable: true }),
    );
  });

const useArtifacts = (spaceId: string) => {
  core.asked.push(`decks of ${spaceId}`);
  return { data: core.artifacts, isLoading: false, isError: false };
};
const decks = (props: Record<string, unknown> = {}) =>
  createElement(SpaceArtifacts, {
    kind: { singular: 'deck', plural: 'decks' },
    useArtifacts,
    children: (id: string) =>
      createElement('p', { 'data-editor': id }, `Editing ${id}`),
    ...props,
  });

beforeEach(() => {
  core.spaces = [
    { id: 's1', name: 'Library' },
    { id: 's2', handle: 'team' },
  ];
  core.artifacts = [{ id: 'd1', name: 'Mine', description: 'About' }];
  core.asked = [];
  core.iam = { token: 'a-token', user: { handle: 'ada' } };
  for (const mock of [core.login, core.logout, core.setConfiguration]) {
    mock.mockReset();
  }
});
afterEach(() => {
  roots.splice(0).forEach(root => act(() => root.unmount()));
  document.body.innerHTML = '';
});

describe('the session', () => {
  it('sets the configuration and signs in with the token it was given', () => {
    core.iam = { token: undefined, user: undefined };
    core.login.mockResolvedValue(undefined);
    const configuration = { spacerUrl: 'https://spacer.example.test' };
    const host = mount(
      createElement(DatalayerSession, {
        configuration,
        token: 't',
        children: createElement('p', null, 'in'),
      }),
    );
    expect(core.setConfiguration).toHaveBeenCalledWith(configuration);
    expect(core.login).toHaveBeenCalledWith('t');
    expect(host.textContent).toBe('in');
  });

  it('does not sign in again with the token already in force', () => {
    mount(
      createElement(DatalayerSession, {
        token: 'a-token',
        children: createElement('p', null, 'in'),
      }),
    );
    expect(core.login).not.toHaveBeenCalled();
    expect(core.setConfiguration).not.toHaveBeenCalled();
  });
});

describe('the artifacts of the spaces', () => {
  it('asks for a token when nobody is signed in, and signs in', async () => {
    core.iam = { token: undefined, user: undefined };
    core.login.mockResolvedValue(undefined);
    const host = mount(decks());
    const field = host.querySelector(
      'input[type="password"]',
    ) as HTMLInputElement;
    expect(
      host.querySelector(`label[for="${field.id}"]`)?.textContent,
    ).toContain('Datalayer token');
    type(field, ' secret ');
    await submit(host.querySelector('form') as HTMLFormElement);
    expect(core.login).toHaveBeenCalledWith('secret');
    // Nothing is listed until somebody is signed in.
    expect(core.asked).toEqual([]);
  });

  it('says why a sign-in failed', async () => {
    core.iam = { token: undefined, user: undefined };
    core.login.mockRejectedValue(new Error('Invalid Token.'));
    const host = mount(decks());
    type(host.querySelector('input[type="password"]') as HTMLInputElement, 'x');
    await submit(host.querySelector('form') as HTMLFormElement);
    expect(host.textContent).toContain('Unable to sign in: Invalid Token.');
  });

  it('lists the spaces and the artifacts of the first, and opens one', () => {
    const opened: (string | undefined)[] = [];
    const host = mount(decks({ onOpen: (id?: string) => opened.push(id) }));
    expect(core.asked).toContain('decks of s1');
    expect(
      Array.from(host.querySelectorAll('option')).map(
        option => option.textContent,
      ),
    ).toEqual(['Library', 'team']);
    expect(host.textContent).toContain('Signed in as ada');
    expect(host.querySelector('ul')?.getAttribute('aria-label')).toBe(
      'The decks of this space',
    );
    // No creation unless the caller says how.
    expect(host.textContent).not.toContain('New deck');
    act(() =>
      (
        host.querySelector('[data-space-artifact="d1"]') as HTMLButtonElement
      ).click(),
    );
    expect(opened).toEqual(['d1']);
    expect(host.querySelector('[data-editor="d1"]')).not.toBeNull();
    act(() =>
      Array.from(host.querySelectorAll<HTMLButtonElement>('button'))
        .find(button => button.textContent?.trim() === 'All decks')!
        .click(),
    );
    expect(opened).toEqual(['d1', undefined]);
    expect(host.querySelector('[data-space-artifacts="decks"]')).not.toBeNull();
  });

  it('creates one in the chosen space, and opens it', async () => {
    const onCreate = vi.fn().mockResolvedValue('d2');
    const host = mount(decks({ spaceId: 's2', onCreate }));
    const name = host.querySelector(
      'input[placeholder="Its name"]',
    ) as HTMLInputElement;
    type(name, ' Pitch ');
    await submit(name.closest('form') as HTMLFormElement);
    expect(onCreate).toHaveBeenCalledWith('s2', 'Pitch');
    expect(host.querySelector('[data-editor="d2"]')).not.toBeNull();
  });

  it('says why one could not be created, and says when a space is empty', async () => {
    core.artifacts = [];
    const onCreate = vi.fn().mockRejectedValue(new Error('Quota reached.'));
    const host = mount(decks({ onCreate }));
    expect(host.textContent).toContain('This space has no deck yet.');
    const name = host.querySelector(
      'input[placeholder="Its name"]',
    ) as HTMLInputElement;
    type(name, 'Pitch');
    await submit(name.closest('form') as HTMLFormElement);
    expect(host.textContent).toContain(
      'Unable to create the deck: Quota reached.',
    );
  });

  it('signs out through the session', () => {
    const host = mount(decks());
    act(() =>
      Array.from(host.querySelectorAll<HTMLButtonElement>('button'))
        .find(button => button.textContent?.trim() === 'Sign out')!
        .click(),
    );
    expect(core.logout).toHaveBeenCalledTimes(1);
  });
});
