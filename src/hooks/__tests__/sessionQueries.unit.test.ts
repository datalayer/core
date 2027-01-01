/*
 * Copyright (c) 2023-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * The families a session forgets in a client it shares are every family the
 * cache hooks write: one missing is one person's data left to the next.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SESSION_QUERY_FAMILIES } from '../sessionQueries';
import { queryKeys } from '../useCache';

const SOURCES = resolve(__dirname, '../..');

/** The first word of every key written in full in the sources. */
const written = new Set<string>();
for (const file of readdirSync(SOURCES, { recursive: true }) as string[]) {
  if (!/\.tsx?$/.test(file) || file.includes('__tests__')) {
    continue;
  }
  const source = readFileSync(join(SOURCES, file), 'utf8');
  for (const [, word] of source.matchAll(
    /(?:queryKey:|setQueryData(?:<[^>]*>)?\()\s*\[\s*'([^']+)'/g,
  )) {
    written.add(word);
  }
}

/** The first word of every key `queryKeys` makes. */
const made = new Set<unknown>();
const walk = (keys: object): void => {
  for (const make of Object.values(keys)) {
    if (typeof make === 'function') {
      made.add(make('a', 'b', 'c')[0]);
    } else {
      walk(make);
    }
  }
};
walk(queryKeys);

describe('the families of a session', () => {
  it('are found by this test', () => {
    expect(written).toContain('spaces');
    expect(made.size).toBeGreaterThan(20);
  });

  it('are all named', () => {
    const missing = [...written, ...made].filter(
      family => !SESSION_QUERY_FAMILIES.has(family),
    );
    expect(missing).toEqual([]);
  });
});
