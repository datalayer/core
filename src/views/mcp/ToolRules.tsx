/*
 * Copyright (c) 2023-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * The tools an agent can call, and what happens before each runs: read as a
 * summary first, then searched or filtered, then opened.
 *
 * The gateway answers every tool, which is many: drawn as one cloud of labels
 * it was a wall nobody reads. Here the counts come first (how many, how many
 * ask you first, how many are denied), the three kinds of access are folded
 * groups, and inside each the tools sit under the scope that grants them.
 * Typing a name, or choosing *Asks first* or *Denied*, opens the groups that
 * still hold a match.
 *
 * @module views/mcp/ToolRules
 */

import type { JSX } from 'react';
import { useId, useMemo, useState } from 'react';
import { SegmentedControl, Text, TextInput } from '@primer/react';
import { Box, Card } from '@datalayer/primer-addons';
import {
  CheckCircleIcon,
  ChevronRightIcon,
  CircleSlashIcon,
  PersonIcon,
  SearchIcon,
} from '@primer/octicons-react';
import type { McpPolicyLayer, McpToolRule } from '../../models/McpPolicy';

/** What happens when an agent calls a tool. */
export type ToolOutcome = 'runs' | 'asks' | 'denied';

export const toolOutcomeOf = (tool: McpToolRule): ToolOutcome =>
  !tool.allowed ? 'denied' : tool.approval === 'explicit' ? 'asks' : 'runs';

export type ToolKind = 'read' | 'write' | 'execute';

export const TOOL_KINDS: {
  kind: ToolKind;
  title: string;
  description: string;
}[] = [
  {
    kind: 'read',
    title: 'Read',
    description:
      'Tools that only look: listing, reading a cell, reading a source.',
  },
  {
    kind: 'write',
    title: 'Change',
    description: 'Tools that write to a notebook, a document or a source.',
  },
  {
    kind: 'execute',
    title: 'Launch or spend',
    description:
      'Tools that execute code, launch a sandbox or reserve compute.',
  },
];

export type ToolFilter = 'all' | 'asks' | 'denied';

export interface ToolGroup {
  kind: ToolKind;
  title: string;
  description: string;
  /** Every tool of this kind, before the search and the filter. */
  total: number;
  asks: number;
  denied: number;
  /** The tools that match, by the scope that grants them, scopes sorted. */
  scopes: { scope: string; tools: McpToolRule[] }[];
  /** How many tools match. */
  shown: number;
}

/** The tools, by kind, then by scope, with the search and filter applied. */
export const toolGroupsOf = (
  tools: McpToolRule[],
  query: string,
  filter: ToolFilter,
): ToolGroup[] => {
  const needle = query.trim().toLowerCase();
  return TOOL_KINDS.map(({ kind, title, description }) => {
    const ofKind = tools.filter(tool => (tool.access ?? 'execute') === kind);
    const matching = ofKind.filter(
      tool =>
        (filter === 'all' || toolOutcomeOf(tool) === filter) &&
        (!needle ||
          tool.tool.toLowerCase().includes(needle) ||
          tool.scope.toLowerCase().includes(needle)),
    );
    const byScope = new Map<string, McpToolRule[]>();
    for (const tool of matching) {
      byScope.set(tool.scope, [...(byScope.get(tool.scope) ?? []), tool]);
    }
    return {
      kind,
      title,
      description,
      total: ofKind.length,
      asks: ofKind.filter(tool => toolOutcomeOf(tool) === 'asks').length,
      denied: ofKind.filter(tool => toolOutcomeOf(tool) === 'denied').length,
      scopes: [...byScope.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([scope, list]) => ({
          scope,
          tools: [...list].sort((left, right) =>
            left.tool.localeCompare(right.tool),
          ),
        })),
      shown: matching.length,
    };
  });
};

const OUTCOME_LOOK: Record<
  ToolOutcome,
  { icon: typeof CheckCircleIcon; color: string; words: string }
> = {
  runs: { icon: CheckCircleIcon, color: 'success.fg', words: 'Runs' },
  asks: { icon: PersonIcon, color: 'attention.fg', words: 'Asks you first' },
  denied: { icon: CircleSlashIcon, color: 'danger.fg', words: 'Denied' },
};

const Outcome = ({
  outcome,
  count,
}: {
  outcome: ToolOutcome;
  count?: number;
}): JSX.Element => {
  const look = OUTCOME_LOOK[outcome];
  const Icon = look.icon;
  return (
    <Box
      as="span"
      display="inline-flex"
      alignItems="center"
      gap={1}
      color={look.color}
      sx={{ fontSize: 0, whiteSpace: 'nowrap' }}
    >
      <Icon size={12} aria-hidden />
      <Text sx={{ color: 'fg.muted' }}>
        {count === undefined
          ? look.words
          : `${count} ${look.words.toLowerCase()}`}
      </Text>
    </Box>
  );
};

/** One kind of access, folded: its counts on the header, its tools inside. */
const KindGroup = ({
  group,
  open,
  onToggle,
  layerLabel,
}: {
  group: ToolGroup;
  open: boolean;
  onToggle: () => void;
  layerLabel: (layer: McpPolicyLayer) => string;
}): JSX.Element => {
  const bodyId = useId();
  return (
    // A themed surface, its corner and hairline the theme's, as every card
    // on the page; the header button inside it folds the group.
    <Card
      border
      shadow="none"
      p={0}
      overflow="hidden"
      data-tool-kind={group.kind}
    >
      <Box
        as="button"
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={bodyId}
        disabled={group.shown === 0}
        display="grid"
        gridTemplateColumns="auto 1fr auto"
        alignItems="center"
        gap={3}
        width="100%"
        px={3}
        py={2}
        bg={open ? 'canvas.subtle' : 'canvas.default'}
        sx={{
          border: 0,
          textAlign: 'left',
          cursor: group.shown === 0 ? 'default' : 'pointer',
          color: 'fg.default',
          font: 'inherit',
          '&:hover:not(:disabled)': { bg: 'canvas.subtle' },
          '&:focus-visible': {
            outline: '2px solid',
            outlineColor: 'accent.fg',
            outlineOffset: '-2px',
          },
        }}
      >
        <Box
          as="span"
          color="fg.muted"
          display="inline-flex"
          sx={{
            transition: 'transform 120ms ease',
            transform: open ? 'rotate(90deg)' : 'none',
            opacity: group.shown === 0 ? 0.3 : 1,
          }}
        >
          <ChevronRightIcon aria-hidden />
        </Box>
        <Box as="span" minWidth={0}>
          <Text sx={{ fontSize: 1, fontWeight: 'semibold', display: 'block' }}>
            {group.title}{' '}
            <Text sx={{ color: 'fg.muted', fontWeight: 'normal' }}>
              {group.shown === group.total
                ? group.total
                : `${group.shown} of ${group.total}`}
            </Text>
          </Text>
          <Text sx={{ fontSize: 0, color: 'fg.muted' }}>
            {group.description}
          </Text>
        </Box>
        <Box
          as="span"
          display="flex"
          gap={3}
          flexWrap="wrap"
          justifyContent="end"
        >
          {group.asks > 0 && <Outcome outcome="asks" count={group.asks} />}
          {group.denied > 0 && (
            <Outcome outcome="denied" count={group.denied} />
          )}
        </Box>
      </Box>
      {open && group.shown > 0 && (
        <Box
          id={bodyId}
          px={3}
          py={3}
          display="grid"
          gap={3}
          borderTopWidth={1}
          borderTopStyle="solid"
          borderTopColor="border.muted"
        >
          {group.scopes.map(({ scope, tools }) => (
            <Box key={scope} display="grid" gap={1}>
              <Text
                sx={{
                  fontSize: 0,
                  color: 'fg.muted',
                  fontFamily: 'mono',
                  textTransform: 'none',
                }}
              >
                {scope}
              </Text>
              <Box
                as="ul"
                m={0}
                p={0}
                display="grid"
                gridTemplateColumns="repeat(auto-fill, minmax(220px, 1fr))"
                gap={1}
                sx={{ listStyle: 'none' }}
              >
                {tools.map(tool => {
                  const outcome = toolOutcomeOf(tool);
                  const look = OUTCOME_LOOK[outcome];
                  const Icon = look.icon;
                  return (
                    <Box
                      as="li"
                      key={tool.tool}
                      display="flex"
                      alignItems="center"
                      gap={2}
                      minWidth={0}
                      title={`${look.words} · ${layerLabel(tool.decidedBy)}`}
                      data-tool={tool.tool}
                      data-tool-outcome={outcome}
                    >
                      <Box as="span" color={look.color} display="inline-flex">
                        <Icon size={12} aria-label={look.words} />
                      </Box>
                      <Text
                        sx={{
                          fontFamily: 'mono',
                          fontSize: 0,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          color:
                            outcome === 'denied' ? 'fg.muted' : 'fg.default',
                          textDecoration:
                            outcome === 'denied' ? 'line-through' : 'none',
                        }}
                      >
                        {tool.tool}
                      </Text>
                    </Box>
                  );
                })}
              </Box>
            </Box>
          ))}
        </Box>
      )}
    </Card>
  );
};

export interface ToolRulesProps {
  /** The block's title: it names whom the tools are read for. */
  title?: string;
  tools: McpToolRule[];
  /** How a layer is named, in the page's words. */
  layerLabel: (layer: McpPolicyLayer) => string;
}

export const ToolRules = ({
  title = 'Tools your agents can call',
  tools,
  layerLabel,
}: ToolRulesProps): JSX.Element => {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<ToolFilter>('all');
  // Folded by default; a search or a filter opens what still matches.
  const [opened, setOpened] = useState<Partial<Record<ToolKind, boolean>>>({});
  const groups = useMemo(
    () => toolGroupsOf(tools, query, filter),
    [tools, query, filter],
  );
  const narrowed = query.trim() !== '' || filter !== 'all';
  const asks = tools.filter(tool => toolOutcomeOf(tool) === 'asks').length;
  const denied = tools.filter(tool => toolOutcomeOf(tool) === 'denied').length;
  const shown = groups.reduce((sum, group) => sum + group.shown, 0);
  const filters: { id: ToolFilter; label: string }[] = [
    { id: 'all', label: `All ${tools.length}` },
    { id: 'asks', label: `Asks first ${asks}` },
    { id: 'denied', label: `Denied ${denied}` },
  ];

  return (
    <Box display="grid" gap={3} data-tool-rules="">
      <Box>
        <Text as="h3" sx={{ fontSize: 2, fontWeight: 'semibold', m: 0 }}>
          {title}
        </Text>
        <Text as="p" sx={{ fontSize: 1, color: 'fg.muted', m: 0 }}>
          {tools.length} tools: {asks === 0 ? 'none asks' : `${asks} ask`} you
          first, {denied === 0 ? 'none is' : `${denied} are`} denied, the rest
          run. Open a kind to see its tools, or search one by name.
        </Text>
      </Box>

      <Box display="flex" gap={2} flexWrap="wrap" alignItems="center">
        <TextInput
          leadingVisual={SearchIcon}
          placeholder="Search a tool or a scope"
          aria-label="Search the tools"
          value={query}
          onChange={event => setQuery(event.target.value)}
          sx={{ minWidth: '16rem', flex: '1 1 16rem', maxWidth: '28rem' }}
        />
        <SegmentedControl aria-label="Show the tools that" size="small">
          {filters.map(each => (
            <SegmentedControl.Button
              key={each.id}
              selected={filter === each.id}
              onClick={() => setFilter(each.id)}
            >
              {each.label}
            </SegmentedControl.Button>
          ))}
        </SegmentedControl>
        <Box display="flex" gap={3} ml="auto" flexWrap="wrap" aria-hidden>
          <Outcome outcome="runs" />
          <Outcome outcome="asks" />
          <Outcome outcome="denied" />
        </Box>
      </Box>

      {narrowed && shown === 0 ? (
        <Text sx={{ fontSize: 1, color: 'fg.muted' }}>
          No tool matches. Clear the search or choose All.
        </Text>
      ) : null}

      <Box display="grid" gap={2}>
        {groups.map(group => (
          <KindGroup
            key={group.kind}
            group={group}
            open={opened[group.kind] ?? (narrowed && group.shown > 0)}
            onToggle={() =>
              setOpened(state => ({
                ...state,
                [group.kind]: !(
                  state[group.kind] ??
                  (narrowed && group.shown > 0)
                ),
              }))
            }
            layerLabel={layerLabel}
          />
        ))}
      </Box>
    </Box>
  );
};

export default ToolRules;
