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
import { useEffect, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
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
  /** A query client of the host's, to share its cache; one of the session's own when absent. */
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

export const DatalayerSession = ({
  configuration,
  token,
  queryClient,
  children,
}: DatalayerSessionProps): JSX.Element => {
  const [client] = useState(() => queryClient ?? new QueryClient());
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
  return (
    <QueryClientProvider client={queryClient ?? client}>
      {children}
    </QueryClientProvider>
  );
};

export default DatalayerSession;
