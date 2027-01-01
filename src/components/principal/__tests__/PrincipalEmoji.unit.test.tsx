/*
 * Copyright (c) 2023-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * An emoji a person cleared stays cleared: an empty one is what IAM answers,
 * and no older one (the caller's, or the one kept in memory) takes its place.
 */

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const iam = vi.hoisted(() => ({ user: undefined as unknown }));
const drawn = vi.hoisted(() => ({ emoji: undefined as string | undefined }));
const none = () => ({ data: undefined });
vi.mock('../../../hooks', () => ({
  useCache: () => ({
    useUser: () => ({ data: iam.user }),
    useOrganization: none,
    useOrganizationByHandle: none,
    useTeam: none,
    useUserPublicProfileByHandle: none,
    useOrganizationPublicProfileByHandle: none,
  }),
  useSelectedPrincipal: () => ({ selectedPrincipalKind: 'personal' }),
}));
vi.mock('../../../hooks/useSelectedPrincipal', () => ({
  useSelectedPrincipal: () => ({ selectedPrincipalKind: 'personal' }),
}));
vi.mock('../../../state', () => ({
  useIAMStore: () => ({ user: { uid: 'me' } }),
}));
vi.mock('../../../state/sessionEnd', () => ({
  registerSessionState: () => undefined,
  claimSessionState: () => undefined,
  forgetSessionState: () => undefined,
}));
vi.mock('../PrincipalAvatar', () => ({ PrincipalAvatar: () => null }));
vi.mock('../PrincipalDetailsOverlay', () => ({
  PrincipalDetailsOverlay: ({ emoji }: { emoji?: string }) => {
    drawn.emoji = emoji;
    return null;
  },
}));

import { usePrincipalCacheStore } from '../../../hooks/usePrincipalCacheStore';
import { Principal } from '../Principal';
import { PrincipalBadge } from '../PrincipalBadge';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const ADA = { kind: 'personal' as const, uid: 'ada', displayName: 'Ada' };
const answer = (emoji: string) => ({ uid: 'ada', displayName: 'Ada', emoji });
const kept = () =>
  usePrincipalCacheStore.getState().getPrincipal('personal', 'ada')?.emoji;

let root: Root;
beforeEach(() => {
  usePrincipalCacheStore.getState().reset();
  iam.user = undefined;
  drawn.emoji = undefined;
  root = createRoot(document.createElement('div'));
});
afterEach(() => act(() => root.unmount()));
const draw = (element: React.ReactElement) =>
  act(async () => root.render(element));

describe.each([
  ['Principal', Principal],
  ['PrincipalBadge', PrincipalBadge],
])('the emoji of a %s', (_, Component) => {
  it('is gone once the person cleared it', async () => {
    iam.user = answer('👀');
    await draw(<Component principal={{ ...ADA, emoji: '👀' }} />);
    expect(drawn.emoji).toBe('👀');
    iam.user = answer('');
    await draw(<Component principal={{ ...ADA, emoji: '👀' }} />);
    expect(drawn.emoji).toBe('');
    expect(kept()).toBe('');
  });

  it('is the one kept in memory until IAM answers', async () => {
    usePrincipalCacheStore.getState().upsertPrincipal({ ...ADA, emoji: '👀' });
    await draw(<Component principal={ADA} />);
    expect(drawn.emoji).toBe('👀');
  });
});

describe('the principals kept in memory', () => {
  const upsert = (entry: Record<string, unknown>) =>
    usePrincipalCacheStore.getState().upsertPrincipal({ ...ADA, ...entry });

  it('lose an emoji that is cleared, and keep one that is not said', () => {
    upsert({ emoji: '👀', email: 'ada@example.com' });
    upsert({});
    upsert({ emoji: undefined });
    expect(kept()).toBe('👀');
    // Only the emoji is cleared by an empty value.
    upsert({ emoji: '', email: '' });
    expect(kept()).toBe('');
    expect(
      usePrincipalCacheStore.getState().getPrincipal('personal', 'ada')?.email,
    ).toBe('ada@example.com');
  });
});
