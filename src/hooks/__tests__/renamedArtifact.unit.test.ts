/*
 * Copyright (c) 2023-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * After a rename, every list that names the artifact shows its new name:
 * what is on screen is asked again at once, what is not when it is next
 * opened, and the content is left alone.
 */

import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { queryKeys, refreshRenamedArtifact } from '../useCache';

let client: QueryClient;
let name: string;

/** Open a page that reads a key, as the application does; count what it asks. */
const open = (queryKey: readonly unknown[]) => {
  const ask = vi.fn(async () => name);
  const observer = new QueryObserver(client, {
    queryKey,
    queryFn: ask,
    staleTime: 300_000,
    refetchOnMount: false,
  });
  const close = observer.subscribe(() => undefined);
  return { ask, close, shown: () => observer.getCurrentResult().data };
};
const answered = (page: ReturnType<typeof open>, value: string) =>
  vi.waitFor(() => expect(page.shown()).toBe(value));

const NAMING = [
  queryKeys.boards.detail('b1'),
  queryKeys.boards.bySpace('s1'),
  queryKeys.items.byOwner('ada'),
  ['spaces', 's1', 'items'],
  queryKeys.spaces.items('s1'),
];

beforeEach(() => {
  client = new QueryClient();
  name = 'Before';
});

describe('a renamed board', () => {
  it.each(NAMING.map(key => [key.join(' / '), key] as const))(
    'is shown with its new name by %s',
    async (_, key) => {
      const page = open(key);
      await answered(page, 'Before');
      name = 'After';
      refreshRenamedArtifact(client, queryKeys.boards.all());
      await answered(page, 'After');
      expect(page.ask).toHaveBeenCalledTimes(2);
    },
  );

  it.each(NAMING.map(key => [key.join(' / '), key] as const))(
    'asks nothing for %s while it is closed, and shows the new name on opening it',
    async (_, key) => {
      const before = open(key);
      await answered(before, 'Before');
      before.close();
      name = 'After';
      refreshRenamedArtifact(client, queryKeys.boards.all());
      expect(before.ask).toHaveBeenCalledTimes(1);
      const after = open(key);
      await answered(after, 'After');
    },
  );

  it('leaves its content, and what does not name it, alone', async () => {
    const pages = [
      queryKeys.boards.model('b1'),
      queryKeys.spaces.detail('s1'),
      queryKeys.notebooks.bySpace('s1'),
    ].map(open);
    await Promise.all(pages.map(page => answered(page, 'Before')));
    refreshRenamedArtifact(client, queryKeys.boards.all());
    expect(client.isFetching()).toBe(0);
    pages.forEach(page => expect(page.ask).toHaveBeenCalledTimes(1));
  });
});
