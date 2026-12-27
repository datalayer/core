/*
 * Copyright (c) 2023-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * Changing access in a sharing view: the level of someone already listed
 * moves them from one level to another. The panel's own tests cover the role
 * menus on screen.
 */

import { describe, expect, it } from 'vitest';
import { buildAclEntries, withPrincipalLevel } from '../sharingModel';

const empty = () => ({
  userUids: [] as string[],
  teamUids: [] as string[],
  organizationUids: [] as string[],
  agentUids: [] as string[],
});

const KINDS = ['personal', 'team', 'organization'] as const;

describe('a granted principal', () => {
  it('holds the chosen level alone', () => {
    const state = {
      read: { ...empty(), userUids: ['U1'] },
      write: { ...empty(), userUids: ['U1'] },
      execute: { ...empty(), teamUids: ['T1'] },
    };
    const next = withPrincipalLevel(state, 'execute', 'personal', 'U1');
    expect(buildAclEntries(next, KINDS)).toEqual(
      expect.arrayContaining([
        { kind: 'personal', uid: 'U1', levels: ['execute'] },
        { kind: 'team', uid: 'T1', levels: ['execute'] },
      ]),
    );
    expect(next.read.userUids).toEqual([]);
    expect(next.write.userUids).toEqual([]);
  });

  it('leaves the others as they were', () => {
    const state = {
      read: { ...empty(), userUids: ['U1', 'U2'] },
      write: empty(),
    };
    const next = withPrincipalLevel(state, 'write', 'personal', 'U1');
    expect(next.read.userUids).toEqual(['U2']);
    expect(next.write.userUids).toEqual(['U1']);
  });
});
