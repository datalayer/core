/*
 * Copyright (c) 2023-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * Which queries of a client are a Datalayer session's, and how they are
 * forgotten when the person changes.
 *
 * The keys of the cache hooks name what is read and not who reads it, so an
 * answer kept across a sign-out is the next person's to see. Forgetting is
 * done in two steps, because a query asked again at once would be asked with
 * the previous person's token, by components not rendered again yet:
 *
 * 1. `forgetSessionQueries`, as the person changes: no answer is left, and
 *    the requests in flight are dropped;
 * 2. `askSessionQueriesAgain`, once the page is rendered for the new person:
 *    what is still on screen is asked again, once.
 *
 * @module hooks/sessionQueries
 */

import type { Query, QueryClient } from '@tanstack/react-query';

/**
 * The first word of every key the cache hooks write
 * (`sessionQueries.unit.test.ts` holds the list to the sources). In a client
 * the host shares, these are the session's and every other key is the host's.
 */
export const SESSION_QUERY_FAMILIES: ReadonlySet<unknown> = new Set([
  'assignments',
  'auth',
  'boards',
  'cells',
  'contacts',
  'contents',
  'courses',
  'credits',
  'decks',
  'documents',
  'environments',
  'exercises',
  'growth',
  'iam',
  'inbounds',
  'invites',
  'items',
  'layout',
  'lessons',
  'library',
  'mcp',
  'me',
  'notebooks',
  'oauth2',
  'organizations',
  'outbounds',
  'prices',
  'ray',
  'schools',
  'secrets',
  'spaces',
  'spreadsheets',
  'stripe',
  'subscription',
  'teams',
  'tokens',
  'usage',
  'usages',
  'users',
]);

/** Whose queries are meant: every one of the client, or the session's only. */
export type SessionQueryScope = 'all' | 'session';

const within =
  (scope: SessionQueryScope) =>
  (query: Query): boolean =>
    scope === 'all' || SESSION_QUERY_FAMILIES.has(query.queryKey[0]);

/**
 * Drop every answer given to the person who leaves, and every request still
 * in flight. Asks nothing.
 */
export const forgetSessionQueries = (
  client: QueryClient,
  scope: SessionQueryScope,
): void => {
  const cache = client.getQueryCache();
  for (const query of cache.findAll({ predicate: within(scope) })) {
    if (query.getObserversCount() > 0) {
      // On screen: emptied in place. Removed, its component would wait for
      // an answer that never comes.
      query.reset();
    } else {
      cache.remove(query);
    }
  }
};

/** Ask again what is on screen and was emptied: one request for each. */
export const askSessionQueriesAgain = (
  client: QueryClient,
  scope: SessionQueryScope,
): void => {
  const belongs = within(scope);
  void client.refetchQueries({
    type: 'active',
    predicate: query =>
      belongs(query) &&
      query.state.status === 'pending' &&
      query.state.fetchStatus === 'idle',
  });
};
