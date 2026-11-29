/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/*
 * Copyright (c) 2023-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * Access › MCP: how to connect a client, and what your agents may reach.
 *
 * This is the *setup and access* page, not the dashboard. It answers "how
 * do I point my client at Datalayer" first — the endpoint, and one card per
 * client with the command that writes its configuration — and then, in five
 * summaries that link onward, "and what have they got": the agents
 * connected, the runs, the toolsets, the notebooks and sources shared with
 * an agent, and how the calls are behaving.
 *
 * What is happening *right now* is the dashboard's question, and the line
 * at the top of the page opens it rather than answering it twice.
 *
 * Each card degrades to an explanatory empty state: a card with nothing in
 * it says what would put something there.
 *
 * @module views/mcp/McpHome
 */

import type { ComponentType, JSX } from 'react';
import { useState } from 'react';
import { AiAgentIcon } from '@datalayer/icons-react';
import { Button, Heading, IconButton, Link, Text } from '@primer/react';
import { Box, Card } from '@datalayer/primer-addons';
import {
  CheckIcon,
  CopyIcon,
  KeyIcon,
  PulseIcon,
  RssIcon,
  ShieldCheckIcon,
  TelescopeIcon,
  ToolsIcon,
} from '@primer/octicons-react';
import {
  useConnectedAgents,
  useMcpActivity,
  useMcpMetrics,
  useTasks,
} from '../../hooks/useMcp';
import { useNavigate } from '../../hooks';
import { useCoreStore, useIAMStore } from '../../state';
import { plural, timeAgo } from './format';
import { type McpRoutes } from './types';

export interface McpHomeProps {
  /** Where this application puts the surfaces this view links to. */
  routes: McpRoutes;
  /** Where the per-client manuals live; each client appends its own name. */
  clientDocsBase?: string;
  showTitle?: boolean;
  /**
   * Whether to draw the summary cards beneath the setup.
   *
   * Off where they have a page of their own. This page answers "how do I
   * connect one", and six cards about what connected agents are *doing* sat
   * under that question answering a different one — a reader looking for a
   * command scrolled past them, and a reader looking for the numbers had to
   * know they were filed under Access.
   */
  showSummaries?: boolean;
  /**
   * Whether to draw the setup half — the endpoint and the per-client cards.
   *
   * Off where only the summaries are wanted, which is how the MCP overview
   * mounts this: the two halves answer different questions and now live on
   * different tabs, and one component drawing either keeps the wording and
   * the data of each in one place rather than two that drift.
   */
  showSetup?: boolean;
  /**
   * Open a documentation page beside this view rather than navigating to it.
   *
   * A client's "Configuration and authorization" opens the panel the
   * application has rather than navigating: reading how to configure Cursor
   * should not mean losing the endpoint, the other clients and the command
   * that were on screen — the page you are reading about is the page you
   * just left.
   *
   * Required, and a callback rather than the store itself: this view knows a
   * documentation *path* and nothing about how an application shows one. An
   * optional one would mean a second behaviour nobody chose, kept alive by
   * whichever caller forgot to pass it.
   */
  onOpenDocs: (path: string) => void;
}

/**
 * The clients the documentation carries a page for, in the order it lists
 * them, with the name `datalayer mcp setup` takes.
 */
/**
 * The command that writes a client's configuration.
 *
 * One function rather than the string written wherever it is shown. It is
 * shown in two places that must not disagree — the Access view and the
 * documentation page for each client — and a command a reader copies from
 * the documentation that differs by a word from the one the interface shows
 * is worse than either alone: it is two answers to "what do I run", and no
 * way to tell which is current.
 */
export const mcpSetupCommand = (client: string): string =>
  `datalayer mcp setup ${client}`;

export const MCP_CLIENTS: { name: string; setup: string }[] = [
  { name: 'Claude Code', setup: 'claude-code' },
  { name: 'Claude Desktop', setup: 'claude-desktop' },
  { name: 'Codex', setup: 'codex' },
  { name: 'Cursor', setup: 'cursor' },
  { name: 'VS Code', setup: 'vscode' },
  { name: 'Windsurf', setup: 'windsurf' },
  { name: 'Cline', setup: 'cline' },
];

/**
 * A line of text with the button that copies it.
 *
 * Exported so the documentation shows a command the same way this view
 * does: a reader who has seen one and then the other should not have to
 * work out whether they are the same affordance.
 */
export const Copyable = ({
  text,
  compact = false,
}: {
  text: string;
  /** As wide as the text, with the button right after it. */
  compact?: boolean;
}): JSX.Element => {
  const [copied, setCopied] = useState(false);
  return (
    <Box
      display={compact ? 'inline-flex' : 'flex'}
      justifySelf={compact ? 'start' : undefined}
      maxWidth="100%"
      alignItems="center"
      gap={2}
      p={2}
      bg="canvas.inset"
      borderRadius={2}
      minWidth={0}
    >
      <Text
        sx={{
          fontFamily: 'mono',
          fontSize: 0,
          flex: compact ? undefined : 1,
          minWidth: 0,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        {text}
      </Text>
      <IconButton
        size="small"
        variant="invisible"
        aria-label={copied ? 'Copied' : `Copy ${text}`}
        icon={copied ? CheckIcon : CopyIcon}
        onClick={() => {
          navigator.clipboard?.writeText(text);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1500);
        }}
      />
    </Box>
  );
};

/** One of the five summaries: a heading, what it holds, and the way in. */
const Summary = ({
  icon: Icon,
  title,
  children,
  action,
  to,
  onOpen,
}: {
  icon: ComponentType<{ size?: number }>;
  title: string;
  children: React.ReactNode;
  action?: { label: string; onClick: () => void };
  /** The tab this summary stands for: the title opens it. */
  to?: string;
  onOpen?: (to: string) => void;
}): JSX.Element => (
  <Card
    border
    shadow="none"
    p={3}
    display="grid"
    gap={2}
    alignContent="start"
    minWidth={0}
  >
    <Box display="flex" alignItems="center" gap={2}>
      <Icon size={16} />
      {to ? (
        <Link
          href={to}
          onClick={event => {
            // A modified click asks for a new tab; `href` is real, so let it.
            if (event.metaKey || event.ctrlKey || event.shiftKey) {
              return;
            }
            event.preventDefault();
            onOpen?.(to);
          }}
          sx={{ fontSize: 1, fontWeight: 'semibold' }}
        >
          {title}
        </Link>
      ) : (
        <Text sx={{ fontSize: 1, fontWeight: 'semibold' }}>{title}</Text>
      )}
    </Box>
    <Box fontSize={0} color="fg.muted" display="grid" gap={1}>
      {children}
    </Box>
    {action && (
      <Box>
        <Link
          as="button"
          sx={{ fontSize: 0, cursor: 'pointer' }}
          onClick={action.onClick}
        >
          {action.label}
        </Link>
      </Box>
    )}
  </Card>
);

export const McpHome = ({
  routes,
  clientDocsBase = '/docs/mcp-clients',
  showTitle = true,
  showSummaries = true,
  showSetup = true,
  onOpenDocs,
}: McpHomeProps): JSX.Element => {
  const navigate = useNavigate();
  const endpoint = useCoreStore(
    state => state.configuration.datalayerMcpServerUrl,
  );
  // Whether there is a token, never what it is: this page shows an address
  // and a status, and a credential belongs on neither.
  const signedIn = Boolean(useIAMStore(state => state.token));

  const agents = useConnectedAgents();
  const tasks = useTasks({ limit: 5 });
  const activity = useMcpActivity();
  const metrics = useMcpMetrics();

  const connected = agents.data ?? [];
  const runs = tasks.data?.items ?? [];
  const live = activity.data?.clients.length ?? 0;

  return (
    <Box display="grid" gap={4} minWidth={0}>
      {showTitle && (
        <Box>
          <Heading as="h2" sx={{ fontSize: 3, mb: 1 }}>
            MCP
          </Heading>
          <Text as="p" sx={{ color: 'fg.muted', fontSize: 1, m: 0 }}>
            Connect your agents to your notebooks, data and sandboxes through
            the Model Context Protocol.
          </Text>
        </Box>
      )}

      {showSetup && (
        <>
          {/* What is going on now is one line and one link; the dashboard answers it. */}
          <Card
            border
            shadow="none"
            variant="subtle"
            flexDirection="row"
            display="flex"
            alignItems="center"
            gap={3}
            flexWrap="wrap"
            p={3}
          >
            <Text sx={{ fontSize: 1 }}>
              {live > 0
                ? `${plural(live, 'client')} connected right now.`
                : 'No client is connected right now.'}
            </Text>
            <Button
              size="small"
              leadingVisual={PulseIcon}
              onClick={() => navigate(routes.dashboard)}
            >
              What is going on
            </Button>
          </Card>

          {/* The endpoint, and whether this browser is signed in to it. */}
          <Box display="grid" gap={2}>
            <Heading as="h3" sx={{ fontSize: 2 }}>
              The endpoint
            </Heading>
            <Copyable
              compact
              text={endpoint || 'https://mcp.datalayer.run/mcp'}
            />
            <Box display="flex" alignItems="center" gap={2}>
              <KeyIcon size={14} />
              <Text sx={{ fontSize: 0, color: 'fg.muted' }}>
                {signedIn
                  ? 'You are signed in, so a client you set up from here authorizes through OAuth without a shared token.'
                  : 'Sign in to authorize a client through OAuth; without it a client can only use a personal access token.'}
              </Text>
            </Box>
          </Box>

          {/* One card per client: the command that writes its configuration, and
            its manual for the format and the file it writes. */}
          <Box display="grid" gap={2}>
            <Heading as="h3" sx={{ fontSize: 2 }}>
              Set up a client
            </Heading>
            <Box
              display="grid"
              gap={3}
              gridTemplateColumns={['1fr', 'repeat(2, 1fr)', 'repeat(3, 1fr)']}
            >
              {MCP_CLIENTS.map(client => (
                <Card
                  key={client.setup}
                  border
                  shadow="none"
                  p={3}
                  display="grid"
                  gap={2}
                  minWidth={0}
                >
                  <Text sx={{ fontSize: 1, fontWeight: 'semibold' }}>
                    {client.name}
                  </Text>
                  <Copyable text={mcpSetupCommand(client.setup)} />
                  <Link
                    href={`${clientDocsBase}/${client.setup}`}
                    sx={{ fontSize: 0, cursor: 'pointer', textAlign: 'left' }}
                    onClick={event => {
                      // A modified click is the reader asking for a new tab or
                      // window, and `href` is real so it still leads to the
                      // full page — for that, for the status bar and for the
                      // context menu.
                      if (event.metaKey || event.ctrlKey || event.shiftKey) {
                        return;
                      }
                      event.preventDefault();
                      onOpenDocs(`${clientDocsBase}/${client.setup}`);
                    }}
                  >
                    Configuration and authorization
                  </Link>
                </Card>
              ))}
            </Box>
          </Box>
        </>
      )}

      {/* The cards in the order of the tabs they open (the user, 29 November 2026). */}
      {showSummaries && (
        <Box
          display="grid"
          gap={3}
          gridTemplateColumns={['1fr', 'repeat(2, 1fr)', 'repeat(3, 1fr)']}
        >
          <Summary
            icon={AiAgentIcon}
            title="Clients"
            to={routes.clients}
            onOpen={navigate}
            action={{
              label: 'Authorized clients',
              onClick: () => navigate(routes.clients),
            }}
          >
            {connected.length === 0 ? (
              <Text>
                No client has been authorized yet. Set up a client above and
                approve the scopes it asks for.
              </Text>
            ) : (
              <>
                <Text>{plural(connected.length, 'client')} authorized.</Text>
                {connected.slice(0, 3).map(agent => (
                  <Text key={agent.uid}>
                    {agent.clientName || agent.clientId} —{' '}
                    {agent.lastUsedAt
                      ? `used ${timeAgo(agent.lastUsedAt)}`
                      : 'never used'}
                  </Text>
                ))}
              </>
            )}
          </Summary>

          <Summary
            icon={ToolsIcon}
            title="Tools"
            to={routes.tools}
            onOpen={navigate}
            action={
              routes.tools
                ? {
                    label: 'What each agent may execute',
                    onClick: () => navigate(routes.tools as string),
                  }
                : undefined
            }
          >
            <Text>
              The toolsets each of your agents may execute, with their tools,
              their approval policy and their health.
            </Text>
          </Summary>

          <Summary
            icon={RssIcon}
            title="Reach"
            to={routes.reach}
            onOpen={navigate}
            action={
              routes.reach
                ? {
                    label: 'What each agent reaches',
                    onClick: () => navigate(routes.reach as string),
                  }
                : undefined
            }
          >
            <Text>
              The notebooks and sources each of your agents can actually reach,
              and whether it may read, edit or run them.
            </Text>
          </Summary>

          <Summary
            icon={PulseIcon}
            title="Runs"
            to={routes.runs}
            onOpen={navigate}
            action={{ label: 'All runs', onClick: () => navigate(routes.runs) }}
          >
            {runs.length === 0 ? (
              <Text>
                Nothing has run yet. A tool call that outlives its request
                becomes a run you can watch and cancel.
              </Text>
            ) : (
              runs.map(task => (
                <Text key={task.uid}>
                  {task.tool} — {task.status} {timeAgo(task.lastUpdatedAt)}
                </Text>
              ))
            )}
          </Summary>

          <Summary
            icon={ShieldCheckIcon}
            title="Policies"
            to={routes.policies}
            onOpen={navigate}
            action={{
              label: 'What applies',
              onClick: () => navigate(routes.policies),
            }}
          >
            <Text>
              What your agents are allowed to do, and which layer decided each
              rule.
            </Text>
          </Summary>

          <Summary
            icon={TelescopeIcon}
            title="Observability"
            to={routes.observability}
            onOpen={navigate}
            action={{
              label: 'Observability',
              onClick: () => navigate(routes.observability),
            }}
          >
            <Text>
              {metrics.data?.slis.samples.calls
                ? `${plural(metrics.data.slis.samples.calls, 'call')} measured.`
                : 'No call measured yet.'}
            </Text>
            <Text>
              {metrics.data?.slis.p95CallDurationMs
                ? `p95 ${Math.round(metrics.data.slis.p95CallDurationMs)}ms`
                : 'Latency not measured yet.'}
            </Text>
            <Text>
              {metrics.data?.slis.availability === null ||
              metrics.data?.slis.availability === undefined
                ? 'Error rate not measured yet.'
                : `${((1 - metrics.data.slis.availability) * 100).toFixed(1)}% of calls failed.`}
            </Text>
          </Summary>
        </Box>
      )}
    </Box>
  );
};

export default McpHome;
