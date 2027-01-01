/*
 * Copyright (c) 2023-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * One authorized MCP client: who it is, how that was established, what it
 * may do, and the grant behind it.
 *
 * The list shows a name; the ids a client carries mean nothing printed bare.
 * A client registered by Client ID Metadata Document *is* the address of the
 * document it publishes about itself, so that address is shown as a link
 * with what Datalayer read there. A client registered dynamically was handed
 * an opaque id, which is said plainly to prove nothing about its maker.
 *
 * @module views/mcp/ConnectedAgentDetail
 */

import type { JSX, ReactNode } from 'react';
import { useState } from 'react';
import {
  Button,
  Heading,
  Label,
  Link,
  RelativeTime,
  Text,
} from '@primer/react';
import { Blankslate, SkeletonBox } from '@primer/react/experimental';
import { Box } from '@datalayer/primer-addons';
import { McpIcon } from '@primer/octicons-react';
import { McpErrorBlankslate } from '../../components/mcp';
import { clientHostnameOf } from '../../components/mcp/ClientBadge';
import { useConnectedAgents } from '../../hooks/useMcp';
import { useNavigate } from '../../hooks';
import { DisconnectClientDialog } from './ConnectedAgents';
import { type McpErrorStateFn, type McpRoutes } from './types';

export interface ConnectedAgentDetailProps {
  /** The grant's uid, from the address. */
  grantUid: string;
  /** The application's words for a failed request. */
  errorState: McpErrorStateFn;
  /** Where this application puts the surfaces this view links to. */
  routes: McpRoutes;
  /** An owner reading a member's grant: no Disconnect. */
  readOnly?: boolean;
}

/** One fact about the client: its name, its value, and what it means. */
const Fact = ({
  term,
  children,
  note,
}: {
  term: string;
  children: ReactNode;
  note?: ReactNode;
}): JSX.Element => (
  <Box
    display="grid"
    gridTemplateColumns={['1fr', '180px 1fr']}
    gap={[1, 3]}
    py={3}
    borderBottomWidth={1}
    borderBottomStyle="solid"
    borderBottomColor="border.muted"
    data-client-fact={term}
  >
    <Text as="dt" sx={{ fontSize: 1, fontWeight: 'semibold' }}>
      {term}
    </Text>
    <Box as="dd" m={0} minWidth={0} display="grid" gap={1}>
      <Box minWidth={0} sx={{ fontSize: 1, overflowWrap: 'anywhere' }}>
        {children}
      </Box>
      {note ? (
        <Text as="p" sx={{ m: 0, fontSize: 0, color: 'fg.muted' }}>
          {note}
        </Text>
      ) : null}
    </Box>
  </Box>
);

const Mono = ({ children }: { children: ReactNode }): JSX.Element => (
  <Text sx={{ fontFamily: 'mono', fontSize: 0 }}>{children}</Text>
);

export const ConnectedAgentDetail = ({
  grantUid,
  errorState,
  routes,
  readOnly = false,
}: ConnectedAgentDetailProps): JSX.Element => {
  const navigate = useNavigate();
  const agents = useConnectedAgents();
  const [disconnecting, setDisconnecting] = useState(false);

  const back = (
    <Link
      href={routes.clients}
      onClick={event => {
        event.preventDefault();
        navigate(routes.clients);
      }}
      sx={{ fontSize: 1 }}
    >
      All clients
    </Link>
  );

  if (agents.isError) {
    return (
      <McpErrorBlankslate
        state={errorState(agents.error, 'Authorized clients')}
        onRetry={() => agents.refetch()}
      />
    );
  }
  if (agents.isPending && !agents.data) {
    return (
      <Box
        display="grid"
        gap={3}
        role="status"
        aria-busy
        aria-label="Reading this client"
      >
        <SkeletonBox width="40%" height="28px" />
        {[70, 55, 80, 60].map(width => (
          <SkeletonBox key={width} width={`${width}%`} height="16px" />
        ))}
      </Box>
    );
  }
  const client = (agents.data ?? []).find(agent => agent.uid === grantUid);
  if (!client) {
    return (
      <Box display="grid" gap={3}>
        {back}
        <Blankslate border spacious>
          <Blankslate.Visual>
            <McpIcon size="medium" />
          </Blankslate.Visual>
          <Blankslate.Heading>No such client</Blankslate.Heading>
          <Blankslate.Description>
            This client is not authorized, or no longer: it was disconnected, or
            the address is not one of your grants.
          </Blankslate.Description>
        </Blankslate>
      </Box>
    );
  }

  const byDocument = client.registration === 'cimd';
  const hostname =
    client.clientHostname ||
    (byDocument ? clientHostnameOf(client.clientId) : '');
  const name = client.clientName || hostname || client.clientId;
  const details = new Map(
    client.scopeDetails.map(detail => [detail.name, detail]),
  );

  return (
    <Box display="grid" gap={3} minWidth={0} data-client-detail={client.uid}>
      {back}
      <Box
        display="flex"
        alignItems="center"
        justifyContent="space-between"
        gap={3}
        flexWrap="wrap"
      >
        <Box display="flex" alignItems="center" gap={2} flexWrap="wrap">
          <Heading as="h2" sx={{ fontSize: 3 }}>
            {name}
          </Heading>
          <Label variant={byDocument ? 'accent' : 'secondary'}>
            {byDocument ? 'Document' : 'Dynamic'}
          </Label>
          <Label variant="secondary">Delegated</Label>
        </Box>
        <Box display="flex" gap={2}>
          <Button
            size="small"
            onClick={() =>
              navigate(
                `${routes.runs}?agent=${encodeURIComponent(client.clientId)}`,
              )
            }
          >
            Runs
          </Button>
          <Button
            size="small"
            onClick={() =>
              navigate(
                `${routes.audit}?agent=${encodeURIComponent(client.clientId)}`,
              )
            }
          >
            Audit
          </Button>
          {!readOnly && (
            <Button
              size="small"
              variant="danger"
              onClick={() => setDisconnecting(true)}
            >
              Disconnect
            </Button>
          )}
        </Box>
      </Box>

      <Box as="dl" m={0}>
        <Fact
          term="Who it is"
          note={
            byDocument
              ? `It publishes a document about itself at this address. Datalayer read its name and the addresses it may return to there, and reads it again at each sign-in. The host, ${hostname}, is the part nobody else can claim.`
              : 'It registered itself the first time it connected and was handed this id. The id proves nothing about who made it: trust it as far as you trust the app you connected.'
          }
        >
          {byDocument ? (
            <Link href={client.clientId} target="_blank" rel="noreferrer">
              <Mono>{client.clientId}</Mono>
            </Link>
          ) : (
            <Mono>{client.clientId}</Mono>
          )}
        </Fact>
        <Fact
          term="Acts as"
          note="A delegated client acts with exactly your access, no more: what you can read and change, it can, within the scopes below."
        >
          You
        </Fact>
        <Fact
          term="Allowed to"
          note="The scopes you approved on the consent screen. To give fewer, disconnect it and connect it again."
        >
          {client.scopes.length === 0 ? (
            'No scope'
          ) : (
            <Box as="ul" m={0} pl={3} display="grid" gap={1}>
              {client.scopes.map(scope => {
                const detail = details.get(scope);
                return (
                  <li key={scope}>
                    <Text sx={{ fontWeight: 'semibold' }}>
                      {detail?.title || scope}
                    </Text>{' '}
                    <Mono>{scope}</Mono>
                    {detail?.description ? (
                      <Text
                        as="span"
                        sx={{
                          display: 'block',
                          color: 'fg.muted',
                          fontSize: 0,
                        }}
                      >
                        {detail.description}
                      </Text>
                    ) : null}
                  </li>
                );
              })}
            </Box>
          )}
        </Fact>
        <Fact
          term="For"
          note="The MCP server this grant opens, and nothing else."
        >
          <Mono>{client.resource || '—'}</Mono>
        </Fact>
        <Fact term="Connected">
          {client.createdAt ? (
            <RelativeTime datetime={client.createdAt} />
          ) : (
            '—'
          )}
        </Fact>
        <Fact term="Last used">
          {client.lastUsedAt ? (
            <RelativeTime datetime={client.lastUsedAt} />
          ) : (
            'Never'
          )}
        </Fact>
        <Fact
          term="Grant"
          note="What you gave this client. Disconnecting revokes it; the client keeps its registration and asks you again next time."
        >
          <Mono>{client.uid}</Mono>
        </Fact>
      </Box>

      {disconnecting && (
        <DisconnectClientDialog
          client={client}
          onDone={() => setDisconnecting(false)}
          onDisconnected={() => navigate(routes.clients)}
        />
      )}
    </Box>
  );
};

export default ConnectedAgentDetail;
