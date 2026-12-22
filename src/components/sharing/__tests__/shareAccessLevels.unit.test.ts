/*
 * Copyright (c) 2023-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * Changing access in a sharing view: the level offered to the next principal,
 * and the level of a principal already granted.
 *
 * The Access button once sat in a Box inside its ActionMenu. An ActionMenu
 * finds its anchor among its own children only, so the button showed
 * "Access: Viewer" and opened nothing.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildAclEntries, withPrincipalLevel } from '../ShareAccessComponent';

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

describe('the sharing view', () => {
  const source = readFileSync(
    join(__dirname, '..', 'ShareAccessComponent.tsx'),
    'utf8',
  );

  it('puts every anchor directly under its ActionMenu', () => {
    const menus = source.split('<ActionMenu>').slice(1);
    expect(menus.length).toBeGreaterThanOrEqual(2);
    for (const menu of menus) {
      expect(menu.trimStart().startsWith('<ActionMenu.Anchor>')).toBe(true);
    }
  });

  it('lets each granted principal change its level where it is listed', () => {
    expect(source).toContain('changePrincipalLevel(');
    expect(source).toContain('data-acl-level=');
  });
});
