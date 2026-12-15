/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * The artifacts of one kind in the reader's spaces, in any page: sign in
 * with a token, pick a space, open one of its artifacts or start a new one.
 * The kind (documents, spreadsheets, decks…) is the caller's: it says how
 * the artifacts of a space are listed (a hook of the cache), how one is
 * created, and what opens one (its editor, as children).
 *
 * @module components/session/SpaceArtifacts
 */

import type { FormEvent, JSX, ReactNode } from 'react';
import { useEffect, useState } from 'react';
import {
  Button,
  Flash,
  FormControl,
  Heading,
  Select,
  Spinner,
  Text,
  TextInput,
} from '@primer/react';
import { ArrowLeftIcon, PlusIcon } from '@primer/octicons-react';
import { Box, Card } from '@datalayer/primer-addons';
import { useCache } from '../../hooks/useCache';
import { useDatalayerSession } from './DatalayerSession';

type SpaceRow = { id: string; name?: string; handle?: string };

/** An artifact as a list shows it. */
export type SpaceArtifactRow = {
  id: string;
  name?: string;
  description?: string;
};

/** What a list of artifacts answers: the shape of a query of the cache. */
export type SpaceArtifactsQuery = {
  data?: unknown;
  isLoading: boolean;
  isError: boolean;
};

export type SpaceArtifactsProps = {
  /** The kind listed, in words: `{ singular: 'deck', plural: 'decks' }`. */
  kind: { singular: string; plural: string };
  /**
   * The artifacts of a space: a hook, called with the chosen space's id (the
   * empty string until there is one). One of the cache's: `useDecksBySpace`,
   * `useSpreadsheetsBySpace`, `useDocumentsBySpace`.
   */
  useArtifacts: (spaceId: string) => SpaceArtifactsQuery;
  /**
   * Create an artifact named `name` in the space, and answer its id. Rejects
   * with an `Error` whose message is shown. Absent, nothing is created here.
   */
  onCreate?: (spaceId: string, name: string) => Promise<string>;
  /** The space to show first, by id; the reader's first space when absent. */
  spaceId?: string;
  /** The artifact to open at once, by id. */
  artifactId?: string;
  /** An artifact was opened or closed: for a host that keeps it in its address. */
  onOpen?: (artifactId: string | undefined) => void;
  /** What opens an artifact: its editor. */
  children: (artifactId: string) => ReactNode;
};

/** The form a reader who is not signed in is shown: a token, which this component does not keep. */
export const TokenSignIn = (): JSX.Element => {
  const session = useDatalayerSession();
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    await session.signIn(token);
    setBusy(false);
  };
  return (
    <Box
      as="form"
      onSubmit={submit}
      display="grid"
      gap={3}
      maxWidth={480}
      data-datalayer-sign-in=""
    >
      <Heading as="h2" sx={{ fontSize: 3 }}>
        Sign in to Datalayer
      </Heading>
      <FormControl required>
        <FormControl.Label>Datalayer token</FormControl.Label>
        <TextInput
          block
          type="password"
          autoComplete="off"
          value={token}
          onChange={event => setToken(event.target.value)}
        />
        <FormControl.Caption>
          Made in your Datalayer settings, under Tokens.
        </FormControl.Caption>
      </FormControl>
      {session.error ? (
        <Flash variant="danger">Unable to sign in: {session.error}</Flash>
      ) : null}
      <Box>
        <Button
          type="submit"
          variant="primary"
          disabled={busy || !token.trim()}
        >
          {busy ? 'Signing in…' : 'Sign in'}
        </Button>
      </Box>
    </Box>
  );
};

type ListProps = Pick<
  SpaceArtifactsProps,
  'kind' | 'useArtifacts' | 'onCreate'
> & {
  spaceId: string | undefined;
  onSpace: (spaceId: string) => void;
  onOpen: (artifactId: string) => void;
};

/** The spaces of the reader and the artifacts of the one chosen. */
const SpaceArtifactsList = ({
  kind,
  useArtifacts,
  onCreate,
  spaceId,
  onSpace,
  onOpen,
}: ListProps): JSX.Element => {
  const session = useDatalayerSession();
  const { useUserSpaces } = useCache();
  const spacesQuery = useUserSpaces();
  const spaces = (spacesQuery.data ?? []) as SpaceRow[];
  const chosen = spaceId ?? spaces[0]?.id ?? '';
  const artifactsQuery = useArtifacts(chosen);
  const artifacts = (artifactsQuery.data ?? []) as SpaceArtifactRow[];
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);
  const [failure, setFailure] = useState<string | undefined>();
  const start = async (event: FormEvent) => {
    event.preventDefault();
    if (!onCreate) {
      return;
    }
    setFailure(undefined);
    setCreating(true);
    try {
      const created = await onCreate(chosen, name.trim());
      setName('');
      onOpen(created);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
    } finally {
      setCreating(false);
    }
  };
  return (
    <Box display="grid" gap={3} data-space-artifacts={kind.plural}>
      <Box
        display="flex"
        alignItems="flex-end"
        justifyContent="space-between"
        gap={3}
        sx={{ flexWrap: 'wrap' }}
      >
        <FormControl>
          <FormControl.Label>Space</FormControl.Label>
          <Select
            value={chosen}
            onChange={event => onSpace(event.target.value)}
            disabled={spaces.length === 0}
          >
            {spaces.map(space => (
              <Select.Option key={space.id} value={space.id}>
                {space.name || space.handle || space.id}
              </Select.Option>
            ))}
          </Select>
        </FormControl>
        <Box display="flex" alignItems="center" gap={2}>
          {session.handle ? (
            <Text sx={{ fontSize: 1, color: 'fg.muted' }}>
              Signed in as {session.handle}
            </Text>
          ) : null}
          <Button size="small" onClick={session.signOut}>
            Sign out
          </Button>
        </Box>
      </Box>
      {spacesQuery.isError ? (
        <Flash variant="danger">Unable to list your spaces.</Flash>
      ) : null}
      {spacesQuery.isLoading || artifactsQuery.isLoading ? (
        <Box display="flex" justifyContent="center" py={4} aria-busy="true">
          <Spinner srText="Loading" />
        </Box>
      ) : null}
      {!spacesQuery.isLoading && spaces.length === 0 ? (
        <Text sx={{ color: 'fg.muted' }}>
          You have no space yet: create one in Datalayer first.
        </Text>
      ) : null}
      {artifactsQuery.isError ? (
        <Flash variant="danger">
          Unable to list the {kind.plural} of this space.
        </Flash>
      ) : null}
      {chosen && !artifactsQuery.isLoading && artifacts.length === 0 ? (
        <Text sx={{ color: 'fg.muted' }}>
          This space has no {kind.singular} yet.
        </Text>
      ) : null}
      <Box
        as="ul"
        aria-label={`The ${kind.plural} of this space`}
        m={0}
        p={0}
        display="grid"
        gap={3}
        sx={{
          listStyle: 'none',
          gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))',
        }}
      >
        {artifacts.map(artifact => (
          <Box as="li" key={artifact.id} minWidth={0}>
            <Card
              as="button"
              type="button"
              onClick={() => onOpen(artifact.id)}
              data-space-artifact={artifact.id}
              interactive
              border
              shadow="none"
              p={3}
              gap={1}
              width="100%"
              sx={{
                font: 'inherit',
                color: 'fg.default',
                textAlign: 'left',
                cursor: 'pointer',
              }}
            >
              <Text sx={{ fontSize: 2, fontWeight: 'semibold' }}>
                {artifact.name || `Untitled ${kind.singular}`}
              </Text>
              {artifact.description ? (
                <Text sx={{ fontSize: 1, color: 'fg.muted' }}>
                  {artifact.description}
                </Text>
              ) : null}
            </Card>
          </Box>
        ))}
      </Box>
      {chosen && onCreate ? (
        <Box
          as="form"
          onSubmit={start}
          display="flex"
          alignItems="flex-end"
          gap={2}
          sx={{ flexWrap: 'wrap' }}
        >
          <FormControl>
            <FormControl.Label>New {kind.singular}</FormControl.Label>
            <TextInput
              value={name}
              placeholder="Its name"
              onChange={event => setName(event.target.value)}
            />
          </FormControl>
          <Button
            type="submit"
            leadingVisual={PlusIcon}
            disabled={!name.trim() || creating}
          >
            {creating ? 'Creating…' : 'Create'}
          </Button>
        </Box>
      ) : null}
      {failure ? (
        <Flash variant="danger">
          Unable to create the {kind.singular}: {failure}
        </Flash>
      ) : null}
    </Box>
  );
};

/**
 * The reader's artifacts of one kind: the sign-in when nobody is signed in,
 * the spaces and their artifacts, and the editor of the one opened.
 */
export const SpaceArtifacts = ({
  kind,
  useArtifacts,
  onCreate,
  spaceId,
  artifactId,
  onOpen,
  children,
}: SpaceArtifactsProps): JSX.Element => {
  const session = useDatalayerSession();
  const [space, setSpace] = useState(spaceId);
  const [open, setOpen] = useState(artifactId);
  useEffect(() => setOpen(artifactId), [artifactId]);
  const show = (next: string | undefined) => {
    setOpen(next);
    onOpen?.(next);
  };
  if (!session.signedIn) {
    return <TokenSignIn />;
  }
  if (open) {
    return (
      <Box display="grid" gap={2}>
        <Box>
          <Button
            size="small"
            variant="invisible"
            leadingVisual={ArrowLeftIcon}
            onClick={() => show(undefined)}
          >
            All {kind.plural}
          </Button>
        </Box>
        {children(open)}
      </Box>
    );
  }
  return (
    <SpaceArtifactsList
      kind={kind}
      useArtifacts={useArtifacts}
      onCreate={onCreate}
      spaceId={space}
      onSpace={setSpace}
      onOpen={show}
    />
  );
};

export default SpaceArtifacts;
