/*
 * Copyright (c) 2023-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { inSession, SessionChangedError } from '../inSession';
import { iamStore } from '../substates/IAMState';

const signIn = (uid?: string) =>
  iamStore.setState({ user: uid ? ({ uid } as any) : undefined, token: uid });

/** An answer given when the test says so. */
const later = <T>() => {
  let answer!: (value: T) => void;
  let refuse!: (reason: Error) => void;
  const promise = new Promise<T>((resolve, reject) => {
    answer = resolve;
    refuse = reject;
  });
  return { ask: () => promise, answer, refuse };
};

describe('what one person asked', () => {
  beforeEach(() => signIn('ada'));

  it('is answered to them', async () => {
    await expect(inSession(async () => 'yes')).resolves.toBe('yes');
  });

  it('is not answered to the next person', async () => {
    const request = later<string>();
    const asked = inSession(request.ask);
    signIn('grace');
    request.answer('ada’s');
    await expect(asked).rejects.toBeInstanceOf(SessionChangedError);
  });

  it('does not fail for the next person either', async () => {
    const request = later<string>();
    const asked = inSession(request.ask);
    signIn();
    request.refuse(new Error('401'));
    await expect(asked).rejects.toBeInstanceOf(SessionChangedError);
  });

  it('is not sent once they have left', async () => {
    const ask = vi.fn(async () => 'never');
    await expect(inSession(ask, 'grace')).rejects.toBeInstanceOf(
      SessionChangedError,
    );
    expect(ask).not.toHaveBeenCalled();
  });

  it('is kept when a visitor asked it, then signed in', async () => {
    signIn();
    const request = later<string>();
    const asked = inSession(request.ask);
    signIn('ada');
    request.answer('the featured');
    await expect(asked).resolves.toBe('the featured');
  });
});
