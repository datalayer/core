/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * The names and faces the share panel draws, and the people, teams and
 * organizations it finds: one cache, filled by what IAM answers.
 *
 * Four reads, none of them per row: the principals the person can share with
 * (once per opening — the suggestions, and the names of their teams and
 * organizations), the search (once per settled text), the people named on
 * the resource (one bulk request) and the teams the first read did not name
 * (asked once each, never again).
 *
 * @module components/sharing/usePrincipalDirectory
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  formatPrincipalHandle,
  iamPrincipalTypesOf,
  normalizePrincipalKind,
  normalizeUserOrigin,
  pickFirstString,
  principalKey,
  type PrincipalCache,
  type PrincipalCacheEntry,
  type PrincipalKind,
  type PrincipalSearchItem,
  type ShareablePrincipal,
} from './sharingModel';

/** How long after the last key a text is searched. */
export const SEARCH_SETTLES_MS = 250;
/** A search is given up after this long. */
const SEARCH_TIMEOUT_MS = 8000;

const organizationHandleOf = (entry: any): string =>
  pickFirstString(
    entry?.organization_handle_s,
    entry?.organizationHandle,
    entry?.organization_handle,
  );

const personNameOf = (entry: any, handle: string): string =>
  `${pickFirstString(entry?.first_name_t, entry?.firstName)} ${pickFirstString(
    entry?.last_name_t,
    entry?.lastName,
  )}`.trim() ||
  pickFirstString(entry?.display_name_t, entry?.display_name, handle);

const avatarOf = (entry: any): string | undefined =>
  pickFirstString(entry?.avatar_url_s, entry?.avatarUrl, entry?.avatar_url) ||
  undefined;

const originOf = (entry: any): string | undefined =>
  normalizeUserOrigin(
    pickFirstString(entry?.origin, entry?.origin_s, entry?.origin_t),
  );

/** A person, a team or an organization of a search answer. */
export function searchItemOf(
  kind: 'personal' | 'team' | 'organization',
  entry: any,
): PrincipalSearchItem | null {
  const uid = pickFirstString(entry?.uid);
  if (!uid) {
    return null;
  }
  const handle = pickFirstString(entry?.handle_s, entry?.handle) || uid;
  if (kind === 'personal') {
    return {
      kind,
      uid,
      handle,
      displayName: personNameOf(entry, handle) || handle,
      avatarUrl: avatarOf(entry),
      origin: originOf(entry),
    };
  }
  const accountHandle =
    kind === 'team' ? organizationHandleOf(entry) || undefined : undefined;
  return {
    kind,
    uid,
    handle,
    displayName:
      pickFirstString(entry?.name_t, entry?.name) ||
      formatPrincipalHandle(kind, handle, accountHandle) ||
      handle,
    accountHandle,
  };
}

function shareableOf(entry: any): ShareablePrincipal | null {
  const uid = pickFirstString(entry?.uid);
  if (!uid) {
    return null;
  }
  return {
    kind: normalizePrincipalKind(pickFirstString(entry?.kind)),
    uid,
    handle: pickFirstString(entry?.handle, entry?.handle_s) || uid,
    name: pickFirstString(entry?.name) || null,
    email: pickFirstString(entry?.email) || null,
    avatarUrl: pickFirstString(entry?.avatar_url, entry?.avatarUrl) || null,
    organizationUid:
      pickFirstString(entry?.organization_uid, entry?.organizationUid) || null,
    organizationHandle:
      pickFirstString(entry?.organization_handle, entry?.organizationHandle) ||
      null,
  };
}

const dataOf = (payload: any): any =>
  payload?.data && typeof payload.data === 'object' ? payload.data : payload;

export type PrincipalDirectory = {
  cache: PrincipalCache;
  /** The principals the person can share with, as IAM lists them. */
  shareable: ShareablePrincipal[];
  /** What the search answered, and the text it answered. */
  results: PrincipalSearchItem[];
  resultsFor: string;
  isSearching: boolean;
  /** Why the last search failed; `null` when it did not. */
  searchError: string | null;
  /** The people whose name and face are being read. */
  reading: Record<string, true>;
  /** Names learnt elsewhere (the owners of a sharing answer). */
  remember: (
    kind: PrincipalKind,
    uid: string,
    patch: PrincipalCacheEntry,
  ) => void;
};

export function usePrincipalDirectory({
  isOpen,
  iamUrl,
  token,
  kinds,
  query,
  userUids,
  teamUids,
}: {
  isOpen: boolean;
  iamUrl?: string;
  token?: string;
  kinds: readonly PrincipalKind[];
  /** What is typed; searched once it settles. */
  query: string;
  /** The people and the teams named on the resource. */
  userUids: readonly string[];
  teamUids: readonly string[];
}): PrincipalDirectory {
  const [cache, setCache] = useState<PrincipalCache>({});
  const [shareable, setShareable] = useState<ShareablePrincipal[]>([]);
  const [results, setResults] = useState<PrincipalSearchItem[]>([]);
  const [resultsFor, setResultsFor] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [reading, setReading] = useState<Record<string, true>>({});
  const [settled, setSettled] = useState('');
  // Whether the suggestions answered (or failed): the teams wait for them.
  const [suggested, setSuggested] = useState(false);
  const cacheRef = useRef(cache);
  cacheRef.current = cache;

  // What was asked already, found or not: never asked twice per opening.
  const askedUsers = useRef<Set<string>>(new Set());
  const askedTeams = useRef<Set<string>>(new Set());
  const searchSerial = useRef(0);

  const enabled = Boolean(isOpen && iamUrl && token);
  const kindsKey = useMemo(() => kinds.join('|'), [kinds]);
  const headers = useMemo(
    () => ({
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    }),
    [token],
  );

  const remember = useCallback(
    (kind: PrincipalKind, uid: string, patch: PrincipalCacheEntry) => {
      if (!uid) {
        return;
      }
      const key = principalKey(kind, uid);
      setCache(previous => {
        const existing = previous[key] || {};
        const merged: PrincipalCacheEntry = { ...existing };
        let changed = false;
        (Object.keys(patch) as Array<keyof PrincipalCacheEntry>).forEach(
          field => {
            const value = patch[field];
            const trimmed = typeof value === 'string' ? value.trim() : '';
            if (trimmed && existing[field] !== trimmed) {
              merged[field] = trimmed;
              changed = true;
            }
          },
        );
        return changed ? { ...previous, [key]: merged } : previous;
      });
    },
    [],
  );

  // Closed: nothing is kept for the next resource.
  useEffect(() => {
    if (isOpen) {
      return;
    }
    setCache({});
    setShareable([]);
    setResults([]);
    setResultsFor('');
    setIsSearching(false);
    setSearchError(null);
    setReading({});
    setSettled('');
    setSuggested(false);
    askedUsers.current = new Set();
    askedTeams.current = new Set();
  }, [isOpen]);

  // The principals the person can share with: the suggestions.
  useEffect(() => {
    if (!enabled) {
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(
          `${iamUrl}/api/iam/v1/principals/shareable`,
          { method: 'GET', headers },
        );
        const payload = await response.json();
        if (cancelled || !response.ok || payload?.success === false) {
          return;
        }
        const listed = (
          Array.isArray(payload?.principals) ? payload.principals : []
        )
          .map(shareableOf)
          .filter(Boolean) as ShareablePrincipal[];
        setShareable(listed);
        listed.forEach(principal => {
          remember(principal.kind, principal.uid, {
            displayName:
              principal.name ||
              formatPrincipalHandle(
                principal.kind,
                principal.handle,
                principal.organizationHandle || undefined,
              ) ||
              principal.handle,
            handle: principal.handle,
            avatarUrl: principal.avatarUrl || undefined,
            accountHandle: principal.organizationHandle || undefined,
            origin: principal.kind === 'personal' ? 'Datalayer' : undefined,
          });
        });
      } catch {
        // No suggestions: the search still finds people.
      } finally {
        if (!cancelled) {
          setSuggested(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled, iamUrl, headers, remember]);

  // The text, once the typing settles.
  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setSettled('');
      return;
    }
    const timer = setTimeout(() => setSettled(trimmed), SEARCH_SETTLES_MS);
    return () => clearTimeout(timer);
  }, [query]);

  // The search.
  useEffect(() => {
    if (!enabled || settled.length < 2) {
      setResults([]);
      setResultsFor(settled);
      setIsSearching(false);
      setSearchError(null);
      return;
    }
    const serial = ++searchSerial.current;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), SEARCH_TIMEOUT_MS);
    const searched = kindsKey.split('|').filter(Boolean) as PrincipalKind[];
    setIsSearching(true);
    void (async () => {
      try {
        const response = await fetch(`${iamUrl}/api/iam/v1/principals/search`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            query: settled,
            principalTypes: iamPrincipalTypesOf(searched),
          }),
          signal: controller.signal,
        });
        const payload = await response.json();
        if (serial !== searchSerial.current) {
          return;
        }
        if (!response.ok || !payload?.success) {
          throw new Error(
            pickFirstString(payload?.detail, payload?.message) ||
              'The search did not answer.',
          );
        }
        const data = dataOf(payload);
        const list = (kind: 'personal' | 'team' | 'organization', raw: any) =>
          (Array.isArray(raw) ? raw : [])
            .map((entry: any) => searchItemOf(kind, entry))
            .filter(Boolean) as PrincipalSearchItem[];
        const found = [
          ...list('personal', data?.users),
          ...list('team', data?.teams),
          ...list('organization', data?.organizations),
        ].filter(result => searched.includes(result.kind));
        found.forEach(result => {
          remember(result.kind, result.uid, {
            displayName: result.displayName || result.handle,
            handle: result.handle,
            avatarUrl: result.avatarUrl,
            accountHandle: result.accountHandle,
            origin: result.kind === 'personal' ? result.origin : undefined,
          });
        });
        setResults(found);
        setSearchError(null);
      } catch (error) {
        if (serial !== searchSerial.current) {
          return;
        }
        setResults([]);
        setSearchError(
          controller.signal.aborted
            ? 'The search took too long. Try again.'
            : error instanceof Error
              ? error.message
              : 'The search did not answer.',
        );
      } finally {
        clearTimeout(timeout);
        if (serial === searchSerial.current) {
          setResultsFor(settled);
          setIsSearching(false);
        }
      }
    })();
    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [enabled, iamUrl, headers, settled, kindsKey, remember]);

  // The people named on the resource: one request for all of them.
  const userUidsKey = userUids.join('|');
  useEffect(() => {
    if (!enabled) {
      return;
    }
    const unknown = userUidsKey.split('|').filter(
      uid =>
        uid &&
        !askedUsers.current.has(uid) &&
        // Somebody just found by the search is known already.
        !cacheRef.current[principalKey('personal', uid)]?.displayName,
    );
    if (unknown.length === 0) {
      return;
    }
    unknown.forEach(uid => askedUsers.current.add(uid));
    setReading(previous => ({
      ...previous,
      ...Object.fromEntries(unknown.map(uid => [uid, true as const])),
    }));
    void (async () => {
      try {
        const response = await fetch(`${iamUrl}/api/iam/v1/users/bulk`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ userIds: unknown }),
        });
        const payload = await response.json();
        if (response.ok && payload?.success) {
          const users = dataOf(payload)?.users;
          (Array.isArray(users) ? users : []).forEach((entry: any) => {
            const item = searchItemOf('personal', entry);
            if (item) {
              remember('personal', item.uid, {
                displayName: item.displayName,
                handle: item.handle,
                avatarUrl: item.avatarUrl,
                origin: item.origin,
              });
            }
          });
        }
      } catch {
        // The rows keep their plain name.
      } finally {
        setReading(previous => {
          const next = { ...previous };
          unknown.forEach(uid => delete next[uid]);
          return next;
        });
      }
    })();
  }, [enabled, iamUrl, headers, userUidsKey, remember]);

  // The teams the suggestions did not name: IAM reads a team one at a time.
  const teamUidsKey = teamUids.join('|');
  useEffect(() => {
    if (!enabled || !suggested) {
      return;
    }
    const unknown = teamUidsKey
      .split('|')
      .filter(
        uid =>
          uid &&
          !askedTeams.current.has(uid) &&
          !cacheRef.current[principalKey('team', uid)]?.displayName,
      );
    if (unknown.length === 0) {
      return;
    }
    unknown.forEach(uid => askedTeams.current.add(uid));
    unknown.forEach(uid => {
      void (async () => {
        try {
          const response = await fetch(
            `${iamUrl}/api/iam/v1/teams/${encodeURIComponent(uid)}`,
            { method: 'GET', headers },
          );
          const payload = await response.json();
          if (!response.ok || !payload?.success) {
            return;
          }
          const data = dataOf(payload);
          const team = data?.team || data;
          const handle = pickFirstString(team?.handle_s, team?.handle);
          remember('team', uid, {
            displayName: pickFirstString(team?.name_t, team?.name) || handle,
            handle,
            accountHandle: organizationHandleOf(team),
          });
        } catch {
          // The row keeps its plain name.
        }
      })();
    });
  }, [enabled, suggested, iamUrl, headers, teamUidsKey, remember]);

  return {
    cache,
    shareable,
    results,
    resultsFor,
    isSearching,
    searchError,
    reading,
    remember,
  };
}
