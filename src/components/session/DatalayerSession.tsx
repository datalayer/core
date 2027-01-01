/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * The session of a page that is not a Datalayer application: where the
 * services are (the configuration, with its defaults for what is not said),
 * who is reading (a token, checked by the IAM state) and the query client
 * the cache hooks read through. An application that already has all three
 * mounts the components that need them without it. The open-source editors
 * (documents, spreadsheets, decks) mount under it to use Datalayer as their
 * backend.
 *
 * @module components/session/DatalayerSession
 */

import type { JSX, ReactNode } from 'react';
import { useEffect, useMemo, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  askSessionQueriesAgain,
  forgetSessionQueries,
  type SessionQueryScope,
} from '../../hooks/sessionQueries';
import { coreStore, iamStore, useIAMStore } from '../../state';

/** The part of core's configuration a session may set: the addresses of the services. */
export type DatalayerSessionConfiguration = Parameters<
  ReturnType<typeof coreStore.getState>['setConfiguration']
>[0];

export type DatalayerSessionProps = {
  /**
   * Where the services are, for a deployment that is not core's default:
   * `{ iamUrl, spacerUrl }`. Merged into core's configuration.
   */
  configuration?: DatalayerSessionConfiguration;
  /** The reader's Datalayer token. Checked with IAM; refused, the session is signed out. */
  token?: string;
  /**
   * A query client of the host's, to share its cache; one of the session's
   * own when absent. When the person changes, the session's queries are
   * forgotten in it and the host's own are left alone.
   */
  queryClient?: QueryClient;
  children: ReactNode;
};

/** Whether somebody is signed in, and what the last sign-in said when it failed. */
export type DatalayerSessionState = {
  signedIn: boolean;
  handle?: string;
  error?: string;
};

/** The session, as the components under a `DatalayerSession` read it. */
export const useDatalayerSession = (): DatalayerSessionState & {
  signIn: (token: string) => Promise<void>;
  signOut: () => void;
} => {
  const { token, user } = useIAMStore();
  const [error, setError] = useState<string | undefined>();
  return {
    signedIn: Boolean(token),
    handle: (user as { handle?: string } | undefined)?.handle,
    error,
    signIn: async (next: string) => {
      setError(undefined);
      try {
        await iamStore.getState().login(next.trim());
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : String(failure));
      }
    },
    signOut: () => iamStore.getState().logout(),
  };
};

/** Who a client's answers were given to. */
type Reader = { uid?: string; token?: string };

/** By client: a client of the host's outlives the component that reads through it. */
const readers = new WeakMap<QueryClient, Reader>();

/**
 * Say who reads through a client now. When it is not who read before, what
 * the one before was answered is forgotten.
 */
const claimClient = (client: QueryClient, scope: SessionQueryScope): void => {
  const { user, token } = iamStore.getState();
  const before = readers.get(client);
  const now: Reader = { uid: user?.uid, token };
  readers.set(client, now);
  if (!before || before.uid === now.uid) {
    return;
  }
  // The same token, its person now known: nobody has changed.
  if (!before.uid && before.token && before.token === now.token) {
    return;
  }
  forgetSessionQueries(client, scope);
};

/** Keep a client to one person at a time. */
const useClientOfOneReader = (
  client: QueryClient,
  scope: SessionQueryScope,
): void => {
  const uid = useIAMStore(state => state.user?.uid);
  // Before the children read through it: the person may have changed while
  // no session was mounted over this client.
  useMemo(() => claimClient(client, scope), [client, scope]);
  // As the person changes, before anything is rendered for the next one.
  useEffect(() => {
    claimClient(client, scope);
    return iamStore.subscribe(() => claimClient(client, scope));
  }, [client, scope]);
  // And once the page is rendered for them, with their token.
  useEffect(() => {
    askSessionQueriesAgain(client, scope);
  }, [client, scope, uid]);
};

export const DatalayerSession = ({
  configuration,
  token,
  queryClient,
  children,
}: DatalayerSessionProps): JSX.Element => {
  const [own] = useState(() => new QueryClient());
  const client = queryClient ?? own;
  useClientOfOneReader(client, queryClient ? 'session' : 'all');
  useEffect(() => {
    if (configuration) {
      coreStore.getState().setConfiguration(configuration);
    }
  }, [configuration]);
  useEffect(() => {
    if (token && iamStore.getState().token !== token) {
      void iamStore
        .getState()
        .login(token)
        .catch(() => undefined);
    }
  }, [token]);
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
};

export default DatalayerSession;
