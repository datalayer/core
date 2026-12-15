/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/*
 * Copyright (c) 2023-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * What the Jupyter MCP Server lets a person's agents do — and who decided.
 *
 * Policy is layered and each layer only narrows: the platform's defaults,
 * then the organization's rules for an organization-scope token, then the
 * person's own. Agent Server answers the **effective** policy for a token
 * with, per rule, the layer that decided it (computed with the functions the
 * gateway decides every call with), which is what turns "why was
 * my agent refused" from a support question into a line on this page.
 *
 * Read-only, always: this table is the answer, not the form. Beneath it,
 * when the application says where they are, two cards lead to the forms
 * the reader can write: their own policy and their organizations'. The
 * tools are drawn by `ToolRules`: counts, a search, folded groups.
 *
 * @module views/mcp/Policies
 */

import type { JSX, MouseEvent } from 'react';
import { useMemo, useState } from 'react';
import {
  Button,
  Heading,
  Label,
  Link,
  RelativeTime,
  Select,
  Text,
} from '@primer/react';
import { PolicySkeleton } from './PolicySkeleton';
import { Blankslate } from '@primer/react/experimental';
import { Box, Card } from '@datalayer/primer-addons';
import {
  OrganizationIcon,
  PersonIcon,
  ShieldCheckIcon,
} from '@primer/octicons-react';
import { McpErrorBlankslate, ScopeList } from '../../components/mcp';
import { ToolRules } from './ToolRules';
import { useConnectedAgents, useEffectivePolicy } from '../../hooks/useMcp';
import { useNavigate } from '../../hooks';
import type {
  McpEffectivePolicy,
  McpPolicyLayer,
  McpPolicyRule,
} from '../../models/McpPolicy';
import { type McpErrorStateFn, type McpRoutes } from './types';

export interface PoliciesProps {
  /** The application's words for a failed request. */
  errorState: McpErrorStateFn;
  /** Where this application puts the surfaces this view links to. */
  routes: McpRoutes;
  /** The organization whose name a row can carry, when the token has one. */
  organizationName?: string;
  showTitle?: boolean;
  /** Where the reader narrows the rules for their own agents. */
  personalHref?: string;
  /** Where the reader sets the rules of the organizations they belong to. */
  organizationsHref?: string;
  /**
   * Whose policy is read, held by the page: given, the view draws no picker
   * of its own and the page shows `PolicyPreviewPicker` where it likes (the
   * tabs' row, on /mcp/policies).
   */
  previewAs?: PolicyPreviewAgent;
}

/**
 * The agent a preview is taken as, or nothing for the reader's own token.
 *
 * Empty is the reader's own, which is the default and the honest one: the
 * table answers "what applies to me" until somebody asks otherwise.
 */
export type PolicyPreviewAgent = string;

/**
 * The filter for a preview choice.
 *
 * A blank choice is *nobody*, not an agent whose client id is the empty
 * string: sent as a filter that matches nothing, and a table that renders
 * empty looks like a policy that grants nothing rather than a query that
 * asked for no one.
 */
export const policyFiltersOf = (previewAs: PolicyPreviewAgent) => ({
  agent: previewAs.trim() || undefined,
});

/** How each layer is named on a row, in the reader's terms. */
export const layerLabel = (
  layer: McpPolicyLayer,
  organizationName?: string,
): string => {
  switch (layer) {
    case 'platform':
      return 'Datalayer default';
    case 'organization':
      return organizationName
        ? `required by ${organizationName} (organization)`
        : 'required by your organization';
    case 'team':
      return 'required by your team';
    default:
      return 'you asked';
  }
};

const LAYER_VARIANT: Record<
  McpPolicyLayer,
  'secondary' | 'accent' | 'attention'
> = {
  platform: 'secondary',
  organization: 'accent',
  team: 'accent',
  personal: 'attention',
};

/**
 * The rules this page names, in the order it names them, with the words a
 * reader uses rather than the field names of the policy document.
 */
const ROW_ORDER: { name: string; label: string; description: string }[] = [
  {
    name: 'approval_policy',
    label: 'Default approval',
    description: 'What happens before a tool your agent calls actually runs.',
  },
  {
    name: 'allowed_clients',
    label: 'Clients admitted',
    description: 'Which MCP clients may hold a grant at all.',
  },
  {
    name: 'require_org_sso',
    label: 'Sign-in required',
    description:
      'Whether an agent must be authorized through your organization.',
  },
  {
    name: 'require_dpop',
    label: 'Token binding',
    description:
      'Whether a token must be bound to the key of the client holding it.',
  },
  {
    name: 'max_scopes',
    label: 'Scopes at most',
    description: 'The ceiling on what any agent of yours may be granted.',
  },
  {
    name: 'allowed_environments',
    label: 'Compute: environments',
    description: 'The environments an agent may launch a sandbox in.',
  },
  {
    name: 'allowed_providers',
    label: 'Compute: providers',
    description: 'Where those sandboxes may run.',
  },
  { name: 'max_gpu', label: 'Compute: GPU at most', description: '' },
  {
    name: 'max_reservation_minutes',
    label: 'Compute: reservation at most',
    description: '',
  },
  { name: 'credits_per_day', label: 'Spend: credits a day', description: '' },
  { name: 'calls_per_minute', label: 'Rate: calls a minute', description: '' },
  { name: 'session_max_hours', label: 'Session at most', description: '' },
  {
    name: 'scopes',
    label: 'Scopes',
    description: 'What your token carries: the ceiling over every other rule.',
  },
];

/** A rule's value in the words of the page, whatever shape it arrived in. */
export const ruleValueLabel = (value: unknown): string => {
  if (value === null || value === undefined) {
    return 'No limit';
  }
  if (typeof value === 'boolean') {
    return value ? 'Required' : 'Not required';
  }
  if (Array.isArray(value)) {
    return value.length === 0 ? 'Nothing admitted' : value.join(', ');
  }
  if (typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>)
      .map(([key, item]) => `${key}: ${String(item)}`)
      .join(' · ');
  }
  return String(value);
};

/**
 * The titles of the two blocks, naming whom the policy is read for: the
 * reader's agents by default, the chosen agent once *Preview as* names one,
 * so the table never answers for somebody the title does not name.
 */
export const policyTitlesOf = (
  previewAs: PolicyPreviewAgent,
  agents: { clientId: string; clientName?: string | null }[] = [],
): { applies: string; tools: string } => {
  const chosen = previewAs.trim();
  if (!chosen) {
    return {
      applies: 'What applies to your agents',
      tools: 'Tools your agents can call',
    };
  }
  const name =
    agents.find(agent => agent.clientId === chosen)?.clientName || chosen;
  return {
    applies: `What applies to ${name}`,
    tools: `Tools ${name} can call`,
  };
};

export interface PolicyPreviewPickerProps {
  value: PolicyPreviewAgent;
  onChange: (next: PolicyPreviewAgent) => void;
}

/**
 * *Preview as*: the reader's own token or one of their connected agents.
 * Nothing with a single agent or none: one answer needs no question.
 */
export const PolicyPreviewPicker = ({
  value,
  onChange,
}: PolicyPreviewPickerProps): JSX.Element | null => {
  const agents = useConnectedAgents();
  if ((agents.data?.length ?? 0) < 2) {
    return null;
  }
  return (
    <Box
      display="flex"
      alignItems="center"
      gap={2}
      flexWrap="wrap"
      data-policy-preview-as=""
    >
      <Text sx={{ fontSize: 1, color: 'fg.muted' }}>Preview as</Text>
      <Box minWidth="18rem">
        {/* The whole box's width: no gap at the right of the tabs' line. */}
        <Select
          block
          value={value}
          onChange={event => onChange(event.target.value)}
          aria-label="Preview the policy as"
        >
          <Select.Option value="">You — your own token</Select.Option>
          {(agents.data ?? []).map(agent => (
            <Select.Option key={agent.uid} value={agent.clientId}>
              {agent.clientName || agent.clientId}
            </Select.Option>
          ))}
        </Select>
      </Box>
    </Box>
  );
};

export const Policies = ({
  errorState,
  routes,
  organizationName,
  showTitle = true,
  personalHref,
  organizationsHref,
  previewAs: heldPreviewAs,
}: PoliciesProps): JSX.Element => {
  const navigate = useNavigate();
  // Whose policy is being read. Empty is the reader's own.
  //
  // The layers differ per agent — a client admitted by one organization and
  // not another, a scope one grant carries and the next does not — so "what
  // applies" has no single answer once somebody has connected more than one
  // agent. Without this the page answered for the reader's own token and
  // said nothing about which, which is the answer to a question nobody
  // asked.
  const [ownPreviewAs, setPreviewAs] = useState<PolicyPreviewAgent>('');
  const held = heldPreviewAs !== undefined;
  const previewAs = held ? heldPreviewAs : ownPreviewAs;
  const policy = useEffectivePolicy(policyFiltersOf(previewAs).agent);
  const connectedAgents = useConnectedAgents();
  const titles = policyTitlesOf(previewAs, connectedAgents.data ?? []);

  const rows = useMemo(() => {
    const effective: McpEffectivePolicy | undefined = policy.data;
    if (!effective) {
      return [];
    }
    const byName = new Map(effective.rules.map(rule => [rule.name, rule]));
    const known = ROW_ORDER.filter(row => byName.has(row.name)).map(row => ({
      ...row,
      rule: byName.get(row.name) as McpPolicyRule,
    }));
    // A rule the gateway answers that this page has no wording for is still
    // shown: hiding it would make the page a partial answer to "what applies".
    const rest = effective.rules
      .filter(rule => !ROW_ORDER.some(row => row.name === rule.name))
      .map(rule => ({
        name: rule.name,
        label: rule.name,
        description: '',
        rule,
      }));
    return [...known, ...rest];
  }, [policy.data]);

  const tools = policy.data?.tools ?? [];

  if (policy.isError) {
    return (
      <McpErrorBlankslate
        state={errorState(policy.error, 'Policies')}
        onRetry={() => policy.refetch()}
      />
    );
  }

  return (
    <Box display="grid" gap={4} minWidth={0}>
      {showTitle && (
        <Box>
          <Heading as="h2" sx={{ fontSize: 3, mb: 1 }}>
            Policies
          </Heading>
          <Text as="p" sx={{ color: 'fg.muted', fontSize: 1, m: 0 }}>
            {previewAs
              ? 'What applies to this agent, and which layer decided it.'
              : 'What applies to your agents, and which layer decided it.'}
          </Text>
        </Box>
      )}

      {/* Whose policy this is.
 
          Shown only when there is more than one answer: with a single
          connected agent the reader's own token and that agent see the same
          layers, and a picker offering one option is a control that asks a
          question it already knows the answer to. */}
      {!held && (
        <PolicyPreviewPicker value={previewAs} onChange={setPreviewAs} />
      )}
      {previewAs && (
        <Text as="p" sx={{ m: 0, fontSize: 0, color: 'fg.muted' }}>
          A grant carries its own scopes and its own admitted clients, so this
          can differ from what applies to you.
        </Text>
      )}

      {policy.isPending && !policy.data ? (
        <PolicySkeleton rows={5} what="Loading the policies" />
      ) : rows.length === 0 && tools.length === 0 ? (
        <Blankslate border spacious>
          <Blankslate.Visual>
            <ShieldCheckIcon size="medium" />
          </Blankslate.Visual>
          <Blankslate.Heading>The defaults apply</Blankslate.Heading>
          <Blankslate.Description>
            <Text sx={{ textAlign: 'center' }}>
              No agent is connected yet, so nothing narrows the Datalayer
              defaults. Connect a client and this page fills with what its calls
              are allowed to do.
            </Text>
          </Blankslate.Description>
          <Link
            as="button"
            sx={{ cursor: 'pointer' }}
            onClick={() => navigate(routes.configuration)}
          >
            Set up a client
          </Link>
        </Blankslate>
      ) : (
        <>
          {/* What applies: one card per rule, the value first and who
              decided it beneath (the user, 7 December 2026: a three-column
              table beside its title read as a wall). */}
          <Box
            as="section"
            aria-labelledby="effective-policy"
            display="grid"
            gap={3}
            data-policies-rules=""
          >
            <Box>
              <Heading as="h3" id="effective-policy" sx={{ fontSize: 2, m: 0 }}>
                {titles.applies}
              </Heading>
              <Text
                as="p"
                id="effective-policy-subtitle"
                sx={{ m: 0, mt: 1, fontSize: 1, color: 'fg.muted' }}
              >
                Each layer only narrows the one above it, so the strictest rule
                wins. Read for the{' '}
                {policy.data?.scope === 'organization'
                  ? 'organization'
                  : 'personal'}{' '}
                scope
                {policy.data?.evaluatedAt ? (
                  <>
                    , <RelativeTime datetime={policy.data.evaluatedAt} />
                  </>
                ) : null}
                .
              </Text>
            </Box>
            <Box
              as="ul"
              aria-describedby="effective-policy-subtitle"
              m={0}
              p={0}
              display="grid"
              gridTemplateColumns="repeat(auto-fit, minmax(280px, 1fr))"
              gap={3}
              sx={{ listStyle: 'none' }}
            >
              {rows.map(row => (
                <Box
                  as="li"
                  key={row.name}
                  display="flex"
                  data-policy-rule={row.name}
                >
                  <Card
                    border
                    shadow="none"
                    p={3}
                    display="flex"
                    flexDirection="column"
                    gap={2}
                    width="100%"
                  >
                    <Box>
                      <Text
                        as="p"
                        sx={{
                          m: 0,
                          fontSize: 0,
                          fontWeight: 'semibold',
                          color: 'fg.muted',
                          textTransform: 'uppercase',
                          letterSpacing: '0.04em',
                        }}
                      >
                        {row.label}
                      </Text>
                      {row.description && (
                        <Text
                          as="p"
                          sx={{ m: 0, mt: 1, fontSize: 0, color: 'fg.muted' }}
                        >
                          {row.description}
                        </Text>
                      )}
                    </Box>
                    <Box flex="1 1 auto">
                      {Array.isArray(row.rule.value) &&
                      row.rule.value.length > 0 ? (
                        <ScopeList
                          scopes={(row.rule.value as unknown[]).map(String)}
                          max={(row.rule.value as unknown[]).length}
                        />
                      ) : (
                        <Text sx={{ fontSize: 2, fontWeight: 'semibold' }}>
                          {ruleValueLabel(row.rule.value)}
                        </Text>
                      )}
                    </Box>
                    <Box
                      pt={2}
                      borderTopWidth={1}
                      borderTopStyle="solid"
                      borderTopColor="border.muted"
                      display="grid"
                      gap={1}
                    >
                      <Box
                        display="flex"
                        alignItems="center"
                        gap={2}
                        flexWrap="wrap"
                      >
                        <Text sx={{ fontSize: 0, color: 'fg.muted' }}>
                          Decided by
                        </Text>
                        <Label
                          size="small"
                          variant={LAYER_VARIANT[row.rule.decidedBy]}
                        >
                          {layerLabel(row.rule.decidedBy, organizationName)}
                        </Label>
                      </Box>
                      {row.rule.reason && (
                        <Text sx={{ fontSize: 0, color: 'fg.muted' }}>
                          {row.rule.reason}
                        </Text>
                      )}
                    </Box>
                  </Card>
                </Box>
              ))}
            </Box>
          </Box>

          <ToolRules
            title={titles.tools}
            tools={tools}
            layerLabel={layer => layerLabel(layer, organizationName)}
          />
        </>
      )}

      {/* Where to change what this page reads: the two layers the reader
          can write, each a card with its one action. */}
      {(personalHref || organizationsHref) && (
        <Box
          display="grid"
          gridTemplateColumns={['1fr', '1fr 1fr']}
          gap={3}
          data-policies-actions=""
        >
          {personalHref && (
            <Card border shadow="none" p={3} display="grid" gap={2}>
              <Box display="flex" alignItems="center" gap={2}>
                <PersonIcon />
                <Text sx={{ fontSize: 1, fontWeight: 'semibold' }}>
                  Your policy
                </Text>
              </Box>
              <Text sx={{ fontSize: 1, color: 'fg.muted' }}>
                Narrow what your own agents may do: which tools ask you first, a
                daily credits cap, a denylist, the environments they use.
              </Text>
              <Box>
                <Button
                  as="a"
                  href={personalHref}
                  onClick={(event: MouseEvent) => {
                    event.preventDefault();
                    navigate(personalHref);
                  }}
                >
                  Edit your policy
                </Button>
              </Box>
            </Card>
          )}
          {organizationsHref && (
            <Card border shadow="none" p={3} display="grid" gap={2}>
              <Box display="flex" alignItems="center" gap={2}>
                <OrganizationIcon />
                <Text sx={{ fontSize: 1, fontWeight: 'semibold' }}>
                  Your organizations
                </Text>
              </Box>
              <Text sx={{ fontSize: 1, color: 'fg.muted' }}>
                The rules members&rsquo; agents follow inside your
                organizations. There, they apply instead of yours.
              </Text>
              <Box>
                <Button
                  as="a"
                  href={organizationsHref}
                  onClick={(event: MouseEvent) => {
                    event.preventDefault();
                    navigate(organizationsHref);
                  }}
                >
                  Open organization policies
                </Button>
              </Box>
            </Card>
          )}
        </Box>
      )}
    </Box>
  );
};

export default Policies;
