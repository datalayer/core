/*
 * Copyright (c) 2023-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * One person at a time in the session's cache: what was answered to one is
 * not the next one's to read, whether the client is the session's or the
 * host's, and an answer still on its way at the switch is not written
 * either. The cache hooks and the IAM state are the real ones; only the
 * transport is stood in for.
 */

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  asked: [] as { url: string; token?: string }[],
  answer: undefined as
    | ((request: { url: string; token?: string }) => Promise<unknown>)
    | undefined,
}));
vi.mock('../../../api/DatalayerApi', async original => ({
  ...(await original<typeof import('../../../api/DatalayerApi')>()),
  requestDatalayerAPI: (request: { url: string; token?: string }) => {
    api.asked.push(request);
    return api.answer
      ? api.answer(request)
      : Promise.reject(new Error('Nothing is asked here.'));
  },
}));

import { useCache } from '../../../hooks/useCache';
import { iamStore } from '../../../state';
import { DatalayerSession } from '../DatalayerSession';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const SPACES = '/api/spacer/v1/spaces/users/me';
const person = (uid: string) => ({ uid, handle: uid }) as any;
const spacesOf = (token?: string) => ({
  success: true,
  spaces: [{ uid: `space-of-${token}`, handle_s: 'h', name_t: `of ${token}` }],
});
const settle = () =>
  act(() => new Promise<void>(resolve => setTimeout(resolve, 20)));
const signIn = (uid: string) =>
  act(async () => iamStore.setState({ user: person(uid), token: uid }));
const signOut = () =>
  act(async () => iamStore.setState({ user: undefined, token: undefined }));

let host: HTMLDivElement;
let root: Root;
/** Every list of spaces drawn, in order. */
let drawn: string[];

const Spaces = () => {
  const { data } = useCache().useUserSpaces();
  const names = ((data ?? []) as { name: string }[]).map(space => space.name);
  drawn.push(names.join());
  return <p>{names.join()}</p>;
};
const open = (props: { queryClient?: QueryClient } = {}) =>
  act(async () =>
    root.render(
      <DatalayerSession {...props}>
        <Spaces />
      </DatalayerSession>,
    ),
  );
const askedSpaces = () =>
  api.asked.filter(({ url }) => url.includes(SPACES)).map(({ token }) => token);

beforeEach(async () => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  drawn = [];
  api.answer = async ({ token }) => spacesOf(token);
  await signOut();
  api.asked = [];
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('the cache of a session', () => {
  it('asks once on load, and nothing more', async () => {
    await signIn('ada');
    await open();
    await settle();
    expect(host.textContent).toBe('of ada');
    expect(askedSpaces()).toEqual(['ada']);
  });

  it('asks once when the person of the token becomes known', async () => {
    await act(async () => iamStore.setState({ user: undefined, token: 'ada' }));
    const queryClient = new QueryClient();
    queryClient.setQueryData(['items', 'public'], ['kept']);
    await open({ queryClient });
    await signIn('ada');
    await settle();
    expect(askedSpaces()).toEqual(['ada']);
    expect(queryClient.getQueryData(['items', 'public'])).toEqual(['kept']);
  });

  it('never draws one person’s spaces for the next, and asks with the next one’s token', async () => {
    await signIn('ada');
    await open();
    await settle();
    drawn = [];
    await signIn('grace');
    await settle();
    expect(host.textContent).toBe('of grace');
    expect(drawn).not.toContain('of ada');
    expect(askedSpaces()).toEqual(['ada', 'grace']);
  });

  it('keeps nothing once the person has signed out', async () => {
    await signIn('ada');
    await open();
    await settle();
    await signOut();
    await settle();
    expect(host.textContent).toBe('');
    // Nobody is there to ask for.
    expect(askedSpaces()).toEqual(['ada']);
    await signIn('grace');
    await settle();
    expect(host.textContent).toBe('of grace');
  });

  it('forgets the session’s queries in a client of the host’s, and only those', async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(['host', 'settings'], 'the host’s');
    await signIn('ada');
    await open({ queryClient });
    await settle();
    expect(
      queryClient.getQueryData(['spaces', 'detail', 'space-of-ada']),
    ).toBeDefined();
    await signOut();
    expect(
      queryClient.getQueryData(['spaces', 'detail', 'space-of-ada']),
    ).toBeUndefined();
    expect(queryClient.getQueryData(['host', 'settings'])).toBe('the host’s');
  });

  it('forgets them too when the person changed while no session was mounted', async () => {
    const queryClient = new QueryClient();
    await signIn('ada');
    await open({ queryClient });
    await settle();
    await act(async () => root.render(<p />));
    await signIn('grace');
    drawn = [];
    await open({ queryClient });
    await settle();
    expect(host.textContent).toBe('of grace');
    expect(drawn).not.toContain('of ada');
  });

  it('writes nothing of a request answered after the switch', async () => {
    const waiting: (() => void)[] = [];
    api.answer = ({ token }) =>
      token === 'ada'
        ? new Promise(resolve => waiting.push(() => resolve(spacesOf(token))))
        : Promise.resolve(spacesOf(token));
    const queryClient = new QueryClient();
    await signIn('ada');
    await open({ queryClient });
    await signIn('grace');
    await settle();
    await act(async () => waiting.forEach(answer => answer()));
    await settle();
    expect(host.textContent).toBe('of grace');
    // Not in the entries the answer seeds beside its own, either.
    expect(
      queryClient.getQueryData(['spaces', 'detail', 'space-of-ada']),
    ).toBeUndefined();
  });
});
