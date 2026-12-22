/*
 * Copyright (c) 2023-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * The tools of the policy page: by kind, then by scope, searched and
 * filtered, so a long list reads as counts first.
 */

import { describe, expect, it } from 'vitest';
import { toolGroupsOf, toolOutcomeOf } from '../ToolRules';
import type { McpToolRule } from '../../../models/McpPolicy';

const tool = (
  name: string,
  scope: string,
  access: McpToolRule['access'],
  extra: Partial<McpToolRule> = {},
): McpToolRule => ({
  tool: name,
  scope,
  access,
  allowed: true,
  approval: 'never',
  decidedBy: 'platform',
  ...extra,
});

const TOOLS: McpToolRule[] = [
  tool('read_cell', 'notebooks:read', 'read'),
  tool('list_notebooks', 'notebooks:read', 'read'),
  tool('list_sources', 'sources:read', 'read'),
  tool('write_cell', 'notebooks:write', 'write', { approval: 'explicit' }),
  tool('execute_cell', 'code:execute', 'execute', { allowed: false }),
  tool('launch_sandbox', 'sandboxes:manage', undefined),
];

describe('the tools your agents can call', () => {
  it('says what happens: runs, asks you first, or denied', () => {
    expect(TOOLS.map(toolOutcomeOf)).toEqual([
      'runs',
      'runs',
      'runs',
      'asks',
      'denied',
      'runs',
    ]);
  });

  it('groups by kind, then by scope, sorted, with the counts of each kind', () => {
    const [read, write, execute] = toolGroupsOf(TOOLS, '', 'all');
    expect(
      read.scopes.map(each => [each.scope, each.tools.map(one => one.tool)]),
    ).toEqual([
      ['notebooks:read', ['list_notebooks', 'read_cell']],
      ['sources:read', ['list_sources']],
    ]);
    expect([write.total, write.asks, write.denied]).toEqual([1, 1, 0]);
    // A tool without an access kind can launch or spend: it is counted there.
    expect([execute.total, execute.denied]).toEqual([2, 1]);
  });

  it('searches names and scopes, and filters by what happens, keeping the totals', () => {
    const searched = toolGroupsOf(TOOLS, 'NOTEBOOK', 'all');
    expect(searched.map(each => each.shown)).toEqual([2, 1, 0]);
    expect(searched[0].total).toBe(3);
    expect(toolGroupsOf(TOOLS, '', 'denied').map(each => each.shown)).toEqual([
      0, 0, 1,
    ]);
    expect(toolGroupsOf(TOOLS, '', 'asks').map(each => each.shown)).toEqual([
      0, 1, 0,
    ]);
  });
});

describe('the groups are themed surfaces', () => {
  it('draws each group as primer-addons’ CollapsibleCard (a themed Card), never a hand-made fold', async () => {
    const { readFileSync } = await import('fs');
    const { join } = await import('path');
    const source = readFileSync(join(__dirname, '..', 'ToolRules.tsx'), 'utf8');
    expect(source).toMatch(
      /import \{[^}]*\bCollapsibleCard\b[^}]*\} from '@datalayer\/primer-addons'/,
    );
    expect(source).toMatch(
      /<CollapsibleCard\b[\s\S]*?data-tool-kind=\{group\.kind\}/,
    );
    expect(source).not.toMatch(/aria-expanded/);
    expect(source).not.toMatch(/borderWidth=\{1\}/);
  });
});
