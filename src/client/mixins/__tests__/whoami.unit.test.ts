/*
 * Copyright (c) 2023-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import * as profile from '../../../api/iam/profile';
import { IAMMixin } from '../IAMMixin';

class Base {
  getToken = () => 'a-token';
  getIamUrl = () => 'https://iam.test';
  setToken = async () => undefined;
}
const Client = IAMMixin(Base as any) as any;

afterEach(() => vi.restoreAllMocks());

describe('whoami', () => {
  it.each([
    ['👀', '👀'],
    [undefined, ''],
  ])('carries the emoji of the profile (%s)', async (emoji_s, expected) => {
    vi.spyOn(profile, 'whoami').mockResolvedValue({
      profile: { uid: 'u1', handle_s: 'ada', emoji_s },
    } as any);
    expect((await new Client().whoami()).emoji).toBe(expected);
    expect((await new Client().login('a-token')).emoji).toBe(expected);
  });
});
