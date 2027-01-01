/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/*
 * Copyright (c) 2023-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * Reading the policy as one of your agents rather than as yourself.
 *
 * "What applies" has no single answer once somebody has connected more than
 * one agent: a client admitted by one organization and not another, a scope
 * one grant carries and the next does not. Answering for the reader's own
 * token without saying so would answer a question nobody asked, and be
 * indistinguishable from the answer they wanted.
 *
 * The gateway takes an `agent` filter; the page offers it.
 */

import { describe, expect, it } from 'vitest';
import { policyFiltersOf, policyTitlesOf } from '../Policies';

describe('previewing the policy as an agent', () => {
  it('asks about nobody in particular when nobody is chosen', () => {
    // The reader's own token, which is the default and the honest one.
    expect(policyFiltersOf('')).toEqual({ agent: undefined });
  });

  it('asks about the agent that was chosen', () => {
    expect(
      policyFiltersOf('https://claude.ai/.well-known/mcp-client.json'),
    ).toEqual({
      agent: 'https://claude.ai/.well-known/mcp-client.json',
    });
  });

  it('treats a blank choice as nobody rather than as an agent named ""', () => {
    // An empty `agent` sent as a filter is a query for an agent whose client
    // id is the empty string, which matches nothing — a table that renders
    // empty and looks like a policy that grants nothing.
    expect(policyFiltersOf('   ')).toEqual({ agent: undefined });
  });
});

describe('the titles name whom the policy is read for', () => {
  const agents = [
    { clientId: 'https://claude.ai/client.json', clientName: 'Claude' },
    { clientId: 'cli-1' },
  ];

  it('speaks of your agents when nobody is chosen', () => {
    expect(policyTitlesOf('', agents)).toEqual({
      applies: 'What applies to your agents',
      tools: 'Tools your agents can call',
    });
  });

  it('names the chosen agent in both titles', () => {
    expect(policyTitlesOf('https://claude.ai/client.json', agents)).toEqual({
      applies: 'What applies to Claude',
      tools: 'Tools Claude can call',
    });
  });

  it('falls back on the client id for an agent without a name', () => {
    expect(policyTitlesOf('cli-1', agents).tools).toBe('Tools cli-1 can call');
    expect(policyTitlesOf('unknown', []).applies).toBe(
      'What applies to unknown',
    );
  });
});
