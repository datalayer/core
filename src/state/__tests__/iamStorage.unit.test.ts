/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { getStoredUser, storeUser } from '../storage/IAMStorage';
import type { IUser } from '../../models';

describe('the person kept in the browser', () => {
  beforeEach(() => window.localStorage.clear());

  it('is kept without the date the second factor was set', () => {
    storeUser({
      uid: 'U1',
      handle: 'jane',
      joinDate: new Date('2026-01-02T00:00:00Z'),
      mfaEnrolledAt: '2026-03-04T05:06:07Z',
    } as unknown as IUser);
    const kept = Object.values({ ...window.localStorage }).join('\n');
    expect(kept).toContain('jane');
    expect(kept).not.toContain('mfaEnrolledAt');
    expect(kept).not.toContain('2026-03-04');
    expect(getStoredUser()?.handle).toBe('jane');
  });

  it('is forgotten when nobody is given', () => {
    storeUser({ uid: 'U1', handle: 'jane' } as unknown as IUser);
    storeUser();
    expect(Object.keys({ ...window.localStorage })).toHaveLength(0);
  });
});
