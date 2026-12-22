/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

import type { JSX } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDownIcon,
  ChevronUpIcon,
  GlobeIcon,
  KeyIcon,
  LockIcon,
  PersonIcon,
  OrganizationIcon,
  PeopleIcon,
} from '@primer/octicons-react';
import { Box, Card } from '@datalayer/primer-addons';
import {
  ActionList,
  ActionMenu,
  Button,
  Dialog,
  FormControl,
  Label,
  Radio,
  RadioGroup,
  Spinner,
  Text,
  TextInput,
} from '@primer/react';
import { useToast } from '../../hooks';
import { useCoreStore, useIAMStore } from '../../state';
import { PrincipalAvatar } from '../principal/PrincipalAvatar';
import { PrincipalBadge } from '../principal/PrincipalBadge';

// ---------------------------------------------------------------------------
// Public types (do not break callers).
// ---------------------------------------------------------------------------

export type ItemAccessLevel = 'view' | 'update' | 'execute';
/**
 * Who a resource can be shared with. `agent` is a service agent: sharing with
 * one grants that agent alone — the grant is matched on the agent's own uid,
 * never on the people who can act through it — so it is a principal in its own
 * right rather than a shorthand for its organization.
 */
type PrincipalKind = 'personal' | 'team' | 'organization' | 'agent';

/**
 * The kinds the dialog searches, in IAM's words (`/principals/search` takes
 * `user`, `team`, `organization`). The dialog's `personal` is IAM's `user`:
 * sent as `personal`, IAM drops it and answers no user at all, only teams
 * and organizations. An agent is not searched there.
 */
export function iamPrincipalTypesOf(kinds: readonly PrincipalKind[]): string[] {
  const types = kinds
    .map(kind => (kind === 'personal' ? 'user' : kind))
    .filter(
      type => type === 'user' || type === 'team' || type === 'organization',
    );
  return Array.from(new Set(types));
}

/**
 * One level the dialog offers, and what it is called. A resource whose
 * service grants other levels than view, update and execute names its own —
 * a benchmark's Reviewer and Runner, for one.
 */
export type AccessLevelOption = {
  level: string;
  label: string;
};

type SharingLevelPayload = {
  userUids?: string[];
  teamUids?: string[];
  organizationUids?: string[];
  agentUids?: string[];
};

type SharingPayload = {
  access?: Partial<Record<string, SharingLevelPayload>>;
  /**
   * Anyone may access it, signed-out visitors included. Read and sent only
   * when the component is given `allowPublic`; it sits beside the shares,
   * which are kept as they are while it is public, and are what is left when
   * it is made private again.
   */
  public?: boolean;
};

/**
 * Whether a sharing document says the resource is public: `public: true`
 * and nothing else (a missing or non-boolean value is not public).
 */
export function isPublicSharing(
  sharing: { public?: unknown } | null | undefined,
): boolean {
  return sharing?.public === true;
}

/**
 * The sharing document sent on a save: the shares by level and, only when
 * the resource can be made public, `public`. A resource that cannot (a
 * notebook) is sent exactly what it was sent before.
 */
export function sharingPayloadOf(
  snapshot: Record<
    string,
    {
      userUids: string[];
      teamUids: string[];
      organizationUids: string[];
      agentUids: string[];
    }
  >,
  publicAccess: boolean | undefined,
): SharingPayload {
  const body: SharingPayload = {
    access: Object.fromEntries(
      Object.entries(snapshot).map(([level, principals]) => [
        level,
        {
          userUids: principals.userUids,
          teamUids: principals.teamUids,
          organizationUids: principals.organizationUids,
          agentUids: principals.agentUids,
        },
      ]),
    ),
  };
  if (publicAccess !== undefined) {
    body.public = publicAccess;
  }
  return body;
}

export type ShareAccessTransport = {
  load: () => Promise<Record<string, any>>;
  save: (sharing: SharingPayload) => Promise<void>;
};

export type ShareAccessComponentProps = {
  isOpen: boolean;
  requestUrl?: string;
  transport?: ShareAccessTransport;
  resourceLabel: string;
  resourceName?: string;
  resourceDescription?: string;
  expanded?: boolean;
  onSharingAccessRestrictedChange?: (
    restricted: boolean,
    message?: string,
  ) => void;
  defaultAccessLevel?: string;
  /** The levels offered, lowest first; view, update and execute when not named. */
  levels?: readonly AccessLevelOption[];
  principalKinds?: readonly PrincipalKind[];
  displayMode?: 'dialog' | 'inline';
  /**
   * Offer *Public*: anyone may access it, signed-out visitors included. Off
   * by default, so a notebook, a document or a space is never offered it
   * (their services keep no such flag). When on, `public` is read from the
   * loaded sharing and sent with every save, beside the shares.
   */
  allowPublic?: boolean;
  /** What *Public* means for this resource, said under the choice. */
  publicDescription?: string;
  onClose: () => void;
};

// ---------------------------------------------------------------------------
// Internal types.
// ---------------------------------------------------------------------------

type AccessByLevel = Record<
  string,
  {
    userUids: string[];
    teamUids: string[];
    organizationUids: string[];
    agentUids: string[];
  }
>;

type ACLPrincipalEntry = {
  kind: PrincipalKind;
  uid: string;
  levels: string[];
};

type OwnerPrincipal = {
  kind: PrincipalKind;
  uid: string;
  handle: string;
  displayName: string;
  avatarUrl?: string;
  origin?: string;
  accountHandle?: string;
};

type ShareablePrincipal = {
  kind: PrincipalKind;
  uid: string;
  handle: string;
  name?: string | null;
  email?: string | null;
  avatarUrl?: string | null;
  organizationUid?: string | null;
  organizationHandle?: string | null;
};

type PrincipalSearchItem = {
  kind: PrincipalKind;
  uid: string;
  handle: string;
  displayName: string;
  avatarUrl?: string;
  origin?: string;
  accountHandle?: string;
};

type PrincipalCacheEntry = {
  displayName?: string;
  avatarUrl?: string;
  origin?: string;
  handle?: string;
  accountHandle?: string;
};

type PrincipalCache = Record<string, PrincipalCacheEntry>;

// ---------------------------------------------------------------------------
// Constants.
// ---------------------------------------------------------------------------

const DEFAULT_ACCESS_LEVELS: readonly AccessLevelOption[] = [
  { level: 'view', label: 'Viewer' },
  { level: 'update', label: 'Editor' },
  { level: 'execute', label: 'Executor' },
];
const DEFAULT_PRINCIPAL_KINDS: readonly PrincipalKind[] = [
  'personal',
  'team',
  'organization',
  'agent',
];

// ---------------------------------------------------------------------------
// String / payload helpers.
// ---------------------------------------------------------------------------

function pickFirstString(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
  }
  return '';
}

function normalizePrincipalKind(kindRaw?: string): PrincipalKind {
  const kind = (kindRaw || '').trim().toLowerCase();
  if (kind === 'team') {
    return 'team';
  }
  if (kind === 'organization' || kind === 'org') {
    return 'organization';
  }
  if (kind === 'agent') {
    return 'agent';
  }
  return 'personal';
}

function toTitleCase(value: string): string {
  if (!value) {
    return value;
  }
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function normalizeUserOrigin(originRaw?: string): string | undefined {
  const value = (originRaw || '').trim();
  if (!value) {
    return undefined;
  }
  const lower = value.toLowerCase();
  if (lower === 'datalayer') {
    return 'Datalayer';
  }
  const extPrefix = 'urn:dla:iam:ext::';
  if (lower.startsWith(extPrefix)) {
    const suffix = value.slice(extPrefix.length);
    const provider = suffix.split(':')[0]?.trim();
    if (!provider) {
      return 'External';
    }
    return toTitleCase(provider.toLowerCase());
  }
  return toTitleCase(lower);
}

function ensurePrincipalDisplayName(
  kind: PrincipalKind,
  ...candidates: Array<string | undefined>
): string {
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim();
    }
  }
  if (kind === 'organization') {
    return 'Organization';
  }
  if (kind === 'team') {
    return 'Team';
  }
  if (kind === 'agent') {
    return 'Agent';
  }
  return 'Principal';
}

function formatPrincipalHandle(
  kind: PrincipalKind,
  handle?: string,
  accountHandle?: string,
): string {
  const normalizedHandle = String(handle || '').trim();
  const normalizedAccountHandle = String(accountHandle || '').trim();
  if (!normalizedHandle) {
    return '';
  }
  if (kind === 'team') {
    if (normalizedHandle.includes('/')) {
      return `@${normalizedHandle}`;
    }
    if (normalizedAccountHandle) {
      return `@${normalizedAccountHandle}/${normalizedHandle}`;
    }
    return `@${normalizedHandle}`;
  }
  return `@${normalizedHandle}`;
}

function isSharingAuthorizationMessage(message?: string): boolean {
  const normalized = (message || '').trim().toLowerCase();
  return normalized.includes('not authorized');
}

function principalKey(kind: PrincipalKind, uid: string): string {
  return `${kind}:${uid.toLowerCase()}`;
}

// ---------------------------------------------------------------------------
// Owner extraction (preserves all current fallbacks).
// ---------------------------------------------------------------------------

export function extractOwnerPrincipals(payload: any): OwnerPrincipal[] {
  const ownersFromSharing = Array.isArray(payload?.sharing?.owners)
    ? payload.sharing.owners
    : [];
  const ownersFromSpaceField = [
    ...(Array.isArray(payload?.space?.shared_owner_user_uids_ss)
      ? payload.space.shared_owner_user_uids_ss
      : []),
    ...(Array.isArray(payload?.space?.shared_ower_user_uids_ss)
      ? payload.space.shared_ower_user_uids_ss
      : []),
  ];

  const ownerPayload =
    payload?.owner ||
    payload?.data?.owner ||
    payload?.item?.owner ||
    payload?.space?.owner ||
    payload?.notebook?.owner ||
    payload?.lexical?.owner ||
    payload?.document?.owner ||
    payload?.cell?.owner ||
    payload?.resource?.owner ||
    payload?.sharing?.owner ||
    {};

  const ownerUid = pickFirstString(
    ownerPayload?.uid,
    ownerPayload?.owner_uid,
    ownerPayload?.ownerUid,
    ownerPayload?.id,
    payload?.owner_uid,
    payload?.ownerUid,
    // Runtimes names a sandbox's owner inside its `sharing` document rather
    // than beside it. Without this the dialog draws no owner at all, which
    // reads as a resource nobody owns.
    payload?.sharing?.owner_uid,
    payload?.sharing?.ownerUid,
  );
  const ownerHandle = pickFirstString(
    ownerPayload?.handle_s,
    ownerPayload?.handle,
    ownerPayload?.owner_handle,
    ownerPayload?.ownerHandle,
    payload?.owner_handle,
    payload?.ownerHandle,
  );
  const kindFromOwnerPayload = normalizePrincipalKind(
    pickFirstString(
      ownerPayload?.kind,
      ownerPayload?.type,
      ownerPayload?.principal_kind,
      ownerPayload?.principalKind,
      payload?.owner_kind,
      payload?.ownerKind,
      payload?.owner_type,
      payload?.ownerType,
    ),
  );
  const accountHandle = pickFirstString(
    ownerPayload?.organization_handle_s,
    ownerPayload?.organizationHandle,
    ownerPayload?.organization_handle,
    payload?.space?.organization_handle_s,
    payload?.space?.organizationHandle,
    payload?.space?.organization_handle,
  );
  const firstName = pickFirstString(
    ownerPayload?.first_name_t,
    ownerPayload?.firstName,
  );
  const lastName = pickFirstString(
    ownerPayload?.last_name_t,
    ownerPayload?.lastName,
  );
  const fullName = `${firstName} ${lastName}`.trim();
  const displayName =
    fullName ||
    pickFirstString(
      ownerPayload?.display_name_t,
      ownerPayload?.display_name,
      ownerPayload?.name_t,
      ownerPayload?.name,
      ownerHandle,
      ownerUid,
    );
  const origin = normalizeUserOrigin(
    pickFirstString(
      ownerPayload?.origin,
      ownerPayload?.origin_s,
      ownerPayload?.origin_t,
    ),
  );

  const fallbackOwner =
    ownerUid || ownerHandle
      ? {
          kind: kindFromOwnerPayload,
          uid: ownerUid || ownerHandle,
          handle: ownerHandle || accountHandle || ownerUid,
          displayName,
          avatarUrl:
            pickFirstString(
              ownerPayload?.avatar_url_s,
              ownerPayload?.avatarUrl,
              ownerPayload?.avatar_url,
              payload?.owner_avatar_url,
              payload?.owner_avatar_url_s,
              payload?.ownerAvatarUrl,
            ) || undefined,
          origin,
          accountHandle: accountHandle || undefined,
        }
      : null;

  const ownersFromSharingMapped = ownersFromSharing
    .map((entry: any): OwnerPrincipal | null => {
      if (typeof entry === 'string') {
        const uid = entry.trim();
        return uid
          ? { kind: 'personal', uid, handle: uid, displayName: uid }
          : null;
      }
      const uid = pickFirstString(entry?.uid, entry?.owner_uid, entry?.id);
      if (!uid) {
        return null;
      }
      const handle = pickFirstString(entry?.handle_s, entry?.handle, uid);
      const ownerKind = normalizePrincipalKind(
        pickFirstString(entry?.kind, entry?.type, entry?.principal_kind),
      );
      const ownerOrigin = normalizeUserOrigin(
        pickFirstString(entry?.origin, entry?.origin_s, entry?.origin_t),
      );
      const ownerDisplayName =
        pickFirstString(
          entry?.display_name_t,
          entry?.display_name,
          entry?.name_t,
          entry?.name,
          handle,
          uid,
        ) || uid;
      const ownerAvatarUrl =
        pickFirstString(
          entry?.avatar_url_s,
          entry?.avatarUrl,
          entry?.avatar_url,
        ) || undefined;
      return {
        kind: ownerKind,
        uid,
        handle,
        displayName: ownerDisplayName,
        avatarUrl: ownerAvatarUrl,
        origin: ownerOrigin,
        accountHandle:
          pickFirstString(
            entry?.organization_handle_s,
            entry?.organization_handle,
            entry?.organizationHandle,
          ) || undefined,
      };
    })
    .filter(Boolean) as OwnerPrincipal[];

  const ownersFromSpaceMapped = ownersFromSpaceField
    .map((uid: unknown): OwnerPrincipal | null => {
      if (typeof uid !== 'string' || !uid.trim()) {
        return null;
      }
      const normalizedUid = uid.trim();
      return {
        kind: 'personal',
        uid: normalizedUid,
        handle: normalizedUid,
        displayName: normalizedUid,
      };
    })
    .filter(Boolean) as OwnerPrincipal[];

  const allOwners = [
    ...ownersFromSharingMapped,
    ...ownersFromSpaceMapped,
    ...(fallbackOwner ? [fallbackOwner] : []),
  ];

  const deduped = new Map<string, OwnerPrincipal>();
  allOwners.forEach(owner => {
    const key = principalKey(owner.kind, owner.uid);
    if (!deduped.has(key)) {
      deduped.set(key, owner);
    }
  });
  return Array.from(deduped.values());
}

// ---------------------------------------------------------------------------
// AccessByLevel helpers.
// ---------------------------------------------------------------------------

function emptyAccessByLevel(
  levels: readonly AccessLevelOption[],
): AccessByLevel {
  return Object.fromEntries(
    levels.map(({ level }) => [
      level,
      { userUids: [], teamUids: [], organizationUids: [], agentUids: [] },
    ]),
  );
}

function bucketFor(
  kind: PrincipalKind,
): 'userUids' | 'teamUids' | 'organizationUids' | 'agentUids' {
  return kind === 'personal'
    ? 'userUids'
    : kind === 'team'
      ? 'teamUids'
      : kind === 'agent'
        ? 'agentUids'
        : 'organizationUids';
}

function hasPrincipal(
  state: AccessByLevel,
  level: string,
  kind: PrincipalKind,
  uid: string,
): boolean {
  const lower = uid.toLowerCase();
  return state[level][bucketFor(kind)].some(
    value => value.toLowerCase() === lower,
  );
}

function withPrincipalAdded(
  state: AccessByLevel,
  level: string,
  kind: PrincipalKind,
  uid: string,
): AccessByLevel {
  if (hasPrincipal(state, level, kind, uid)) {
    return state;
  }
  const bucket = bucketFor(kind);
  return {
    ...state,
    [level]: {
      ...state[level],
      [bucket]: [...state[level][bucket], uid],
    },
  };
}

function withPrincipalRemoved(
  state: AccessByLevel,
  kind: PrincipalKind,
  uid: string,
): AccessByLevel {
  const lower = uid.toLowerCase();
  const bucket = bucketFor(kind);
  return Object.fromEntries(
    Object.entries(state).map(([level, principals]) => [
      level,
      {
        ...principals,
        [bucket]: principals[bucket].filter(
          value => value.toLowerCase() !== lower,
        ),
      },
    ]),
  );
}

/** A principal at this level alone: whatever level it held, it holds this one now. */
export function withPrincipalLevel(
  state: AccessByLevel,
  level: string,
  kind: PrincipalKind,
  uid: string,
): AccessByLevel {
  return withPrincipalAdded(
    withPrincipalRemoved(state, kind, uid),
    level,
    kind,
    uid,
  );
}

export function buildAclEntries(
  state: AccessByLevel,
  principalKinds: readonly PrincipalKind[],
): ACLPrincipalEntry[] {
  const allowed = new Set(principalKinds);
  const byPrincipal = new Map<string, ACLPrincipalEntry>();
  const upsert = (kind: PrincipalKind, uid: string, level: string) => {
    if (!allowed.has(kind)) {
      return;
    }
    const key = principalKey(kind, uid);
    const existing = byPrincipal.get(key);
    if (!existing) {
      byPrincipal.set(key, { kind, uid, levels: [level] });
      return;
    }
    if (!existing.levels.includes(level)) {
      existing.levels.push(level);
    }
  };
  for (const level of Object.keys(state)) {
    state[level].userUids.forEach(uid => upsert('personal', uid, level));
    state[level].teamUids.forEach(uid => upsert('team', uid, level));
    state[level].organizationUids.forEach(uid =>
      upsert('organization', uid, level),
    );
    state[level].agentUids.forEach(uid => upsert('agent', uid, level));
  }
  return Array.from(byPrincipal.values()).sort((a, b) => {
    if (a.kind !== b.kind) {
      return a.kind.localeCompare(b.kind);
    }
    return a.uid.localeCompare(b.uid);
  });
}

export function hydrateAccessFromSharing(
  sharing: SharingPayload,
  levels: readonly AccessLevelOption[],
): AccessByLevel {
  const access = sharing.access || {};
  return Object.fromEntries(
    levels.map(({ level }) => {
      const given = access[level] || {};
      return [
        level,
        {
          userUids: [...(given.userUids || [])],
          teamUids: [...(given.teamUids || [])],
          organizationUids: [...(given.organizationUids || [])],
          agentUids: [...(given.agentUids || [])],
        },
      ];
    }),
  );
}

// ---------------------------------------------------------------------------
// Avatar shimmer (used while a user row is being hydrated).
// ---------------------------------------------------------------------------

function AvatarShimmer({ size = 20 }: { size?: number }): JSX.Element {
  return (
    <Box
      width={size}
      height={size}
      borderRadius="50%"
      backgroundImage="linear-gradient(90deg, var(--bgColor-muted, #d0d7de) 25%, var(--bgColor-default, #ffffff) 50%, var(--bgColor-muted, #d0d7de) 75%)"
      backgroundSize="220% 100%"
      animation="avatarShimmerAcl 1.2s ease-in-out infinite"
      sx={{
        '@keyframes avatarShimmerAcl': {
          '0%': { backgroundPosition: '100% 0' },
          '100%': { backgroundPosition: '-100% 0' },
        },
      }}
    />
  );
}

// ---------------------------------------------------------------------------
// Row components.
// ---------------------------------------------------------------------------

/**
 * An agent's avatar. A service agent has no picture, handle or banner of its
 * own — it is a credential, not a person — so it is drawn as a key rather than
 * pushed through the personal/team/organization avatar system.
 */
function AgentAvatar({ size = 20 }: { size?: number }): JSX.Element {
  return (
    <Box
      display="inline-flex"
      alignItems="center"
      justifyContent="center"
      width={size}
      height={size}
      borderRadius={2}
      bg="canvas.subtle"
      color="fg.muted"
      flexShrink={0}
      aria-label="Agent"
    >
      <KeyIcon size={Math.max(12, Math.round(size * 0.6))} />
    </Box>
  );
}

/** An agent as it appears in a row of principals: key, name, and the label
 * that says what it is, so an agent is never mistaken for a person. */
function AgentPrincipalChip({
  displayName,
  size = 20,
}: {
  displayName: string;
  size?: number;
}): JSX.Element {
  return (
    <Box
      display="inline-flex"
      alignItems="center"
      gap={1}
      minWidth={0}
      flexWrap="wrap"
    >
      <AgentAvatar size={size} />
      <Text sx={{ minWidth: 0 }}>{displayName}</Text>
      <Label size="small">Agent</Label>
    </Box>
  );
}

type OwnerPrincipalRowProps = {
  ownerPrincipal: OwnerPrincipal;
  cache: PrincipalCache;
  showAvatarSkeleton?: boolean;
  isPlatformAdmin: boolean;
};

function OwnerPrincipalRow({
  ownerPrincipal,
  cache,
  showAvatarSkeleton = false,
  isPlatformAdmin,
}: OwnerPrincipalRowProps): JSX.Element {
  const entry =
    cache[principalKey(ownerPrincipal.kind, ownerPrincipal.uid)] || {};
  const cachedHandle = entry.handle;
  const safeCachedHandle =
    cachedHandle && cachedHandle !== ownerPrincipal.uid ? cachedHandle : '';
  const safeOwnerHandle =
    ownerPrincipal.handle && ownerPrincipal.handle !== ownerPrincipal.uid
      ? ownerPrincipal.handle
      : '';
  const resolvedHandle =
    safeCachedHandle || safeOwnerHandle || ownerPrincipal.accountHandle;
  const resolvedAccountHandle =
    entry.accountHandle || ownerPrincipal.accountHandle;
  const resolvedDisplayName = ensurePrincipalDisplayName(
    ownerPrincipal.kind,
    ownerPrincipal.displayName,
    entry.displayName,
    formatPrincipalHandle(
      ownerPrincipal.kind,
      resolvedHandle,
      resolvedAccountHandle,
    ),
    resolvedHandle,
    ownerPrincipal.handle,
    ownerPrincipal.accountHandle,
    ownerPrincipal.uid,
  );
  const resolvedAvatarUrl = ownerPrincipal.avatarUrl || entry.avatarUrl;
  const resolvedOrigin =
    ownerPrincipal.origin ||
    entry.origin ||
    (ownerPrincipal.kind === 'personal' ? 'Datalayer' : undefined);

  return (
    <Box display="inline-flex" alignItems="center" gap={1} flexWrap="wrap">
      {showAvatarSkeleton ? (
        <>
          <AvatarShimmer size={20} />
          <Text sx={{ fontWeight: 'semibold' }}>{resolvedDisplayName}</Text>
        </>
      ) : (
        <PrincipalBadge
          principal={{
            kind: ownerPrincipal.kind as 'personal' | 'team' | 'organization',
            uid: ownerPrincipal.uid,
            displayName: resolvedDisplayName,
            handle: resolvedHandle,
            accountHandle: resolvedAccountHandle,
            avatarUrl: resolvedAvatarUrl,
            origin: resolvedOrigin,
          }}
          showPrincipalLabel={false}
          showApplyingToText={false}
          showOriginLabel={ownerPrincipal.kind === 'personal'}
          isAdmin={isPlatformAdmin}
          sx={{ px: 0, py: 0, border: 'none', bg: 'transparent' }}
        />
      )}
    </Box>
  );
}

type AccessPrincipalRowProps = {
  entry: ACLPrincipalEntry;
  cache: PrincipalCache;
  showAvatarSkeleton?: boolean;
  isPlatformAdmin: boolean;
};

function AccessPrincipalRow({
  entry,
  cache,
  showAvatarSkeleton = false,
  isPlatformAdmin,
}: AccessPrincipalRowProps): JSX.Element {
  const cached = cache[principalKey(entry.kind, entry.uid)] || {};
  const cachedHandle = cached.handle;
  const safeCachedHandle =
    cachedHandle && cachedHandle !== entry.uid ? cachedHandle : '';
  const resolvedHandle = safeCachedHandle || cached.accountHandle;
  const resolvedDisplayName = ensurePrincipalDisplayName(
    entry.kind,
    cached.displayName,
    formatPrincipalHandle(entry.kind, resolvedHandle, cached.accountHandle),
    resolvedHandle,
    entry.uid,
  );

  return (
    <Box display="inline-flex" alignItems="center" gap={1} flexWrap="wrap">
      {showAvatarSkeleton ? (
        <>
          <AvatarShimmer size={20} />
          <Text>{resolvedDisplayName}</Text>
        </>
      ) : entry.kind === 'agent' ? (
        <AgentPrincipalChip displayName={resolvedDisplayName} />
      ) : (
        <PrincipalBadge
          principal={{
            kind: entry.kind,
            uid: entry.uid,
            displayName: resolvedDisplayName,
            handle: resolvedHandle,
            accountHandle: cached.accountHandle,
            avatarUrl: cached.avatarUrl,
            origin: cached.origin || 'Datalayer',
          }}
          showPrincipalLabel={false}
          showApplyingToText={false}
          showOriginLabel={entry.kind === 'personal'}
          isAdmin={isPlatformAdmin}
          sx={{ px: 0, py: 0, border: 'none', bg: 'transparent' }}
        />
      )}
    </Box>
  );
}

// ---------------------------------------------------------------------------
// Main component.
// ---------------------------------------------------------------------------

export function ShareAccessComponent({
  isOpen,
  requestUrl,
  transport,
  resourceLabel,
  resourceName,
  resourceDescription: _resourceDescription,
  expanded = false,
  onSharingAccessRestrictedChange,
  defaultAccessLevel = 'view',
  levels = DEFAULT_ACCESS_LEVELS,
  principalKinds = DEFAULT_PRINCIPAL_KINDS,
  displayMode = 'dialog',
  allowPublic = false,
  publicDescription,
  onClose,
}: ShareAccessComponentProps): JSX.Element | null {
  void _resourceDescription;
  const { token, user } = useIAMStore();
  const { configuration } = useCoreStore();
  const { enqueueToast } = useToast();
  const isPlatformAdmin = Boolean(
    Array.isArray(user?.roles) && user.roles.includes('platform_admin'),
  );

  // ----- State -----
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isExpanded, setIsExpanded] = useState(expanded);
  const [selectedAccessLevel, setSelectedAccessLevel] =
    useState<string>(defaultAccessLevel);
  const levelLabels = useMemo<Record<string, string>>(
    () => Object.fromEntries(levels.map(({ level, label }) => [level, label])),
    [levels],
  );

  const [access, setAccess] = useState<AccessByLevel>(() =>
    emptyAccessByLevel(levels),
  );
  // Public, beside the shares: only ever true when `allowPublic`.
  const [isPublic, setIsPublic] = useState(false);
  const allowPublicRef = useRef(allowPublic);
  allowPublicRef.current = allowPublic;
  const [ownerPrincipals, setOwnerPrincipals] = useState<OwnerPrincipal[]>([]);
  const [shareablePrincipals, setShareablePrincipals] = useState<
    ShareablePrincipal[]
  >([]);
  const [isLoadingShareable, setIsLoadingShareable] = useState(false);

  const [principalCache, setPrincipalCache] = useState<PrincipalCache>({});
  const [hydratingUserUids, setHydratingUserUids] = useState<
    Record<string, true>
  >({});

  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<PrincipalSearchItem[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [isSearchOverlayOpen, setIsSearchOverlayOpen] = useState(false);

  const [sharingAccessMessage, setSharingAccessMessage] = useState<
    string | null
  >(null);
  const [isSharingAccessConfirmed, setIsSharingAccessConfirmed] =
    useState(false);
  // Why the sharing could not be read, said where the sharing would be: a
  // toast is gone in a few seconds and leaves the form disabled, unexplained.
  const [sharingLoadError, setSharingLoadError] = useState<string | null>(null);

  // ----- Refs -----
  // What the sharing was last asked from (the transport, or the URL): a load
  // is started once per source, and started again when the source changes or
  // when the load in flight was dropped before it answered.
  const loadedSourceRef = useRef<ShareAccessTransport | string | null>(null);
  const levelsRef = useRef(levels);
  levelsRef.current = levels;
  const resourceLabelRef = useRef(resourceLabel);
  resourceLabelRef.current = resourceLabel;
  const hasHydratedSharingRef = useRef(false);
  const lastSavedSharingRef = useRef<string | null>(null);
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeSearchRequestRef = useRef(0);
  const searchContainerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const userHydrationMissesRef = useRef<Set<string>>(new Set());
  const enqueueToastRef = useRef(enqueueToast);

  useEffect(() => {
    enqueueToastRef.current = enqueueToast;
  }, [enqueueToast]);

  // ----- Notify caller about restricted access state -----
  useEffect(() => {
    if (!onSharingAccessRestrictedChange) {
      return;
    }
    const restricted =
      !isSharingAccessConfirmed || Boolean(sharingAccessMessage);
    onSharingAccessRestrictedChange(
      restricted,
      sharingAccessMessage || undefined,
    );
  }, [
    isSharingAccessConfirmed,
    sharingAccessMessage,
    onSharingAccessRestrictedChange,
  ]);

  // ----- Derived -----
  const canRequest = Boolean(token && (requestUrl || transport));
  const canSearchPrincipals = Boolean(configuration?.iamUrl && token);
  const iamUrl = configuration?.iamUrl;

  const principalKindsSet = useMemo(
    () => new Set(principalKinds),
    [principalKinds],
  );
  const principalKindsKey = useMemo(
    () => [...principalKinds].sort().join('|'),
    [principalKinds],
  );

  const aclEntries = useMemo(
    () => buildAclEntries(access, principalKinds),
    [access, principalKinds],
  );

  const normalizedSearch = searchQuery.trim();
  const normalizedDebouncedSearch = debouncedSearchQuery.trim();
  const canShowSearchResults =
    isSearchOverlayOpen && normalizedSearch.length > 0;

  // ----- Cache mutators (single consolidated record) -----
  const mergePrincipalCacheEntry = useCallback(
    (kind: PrincipalKind, uid: string, patch: PrincipalCacheEntry) => {
      if (!uid) {
        return;
      }
      const key = principalKey(kind, uid);
      setPrincipalCache(prev => {
        const existing = prev[key] || {};
        const merged: PrincipalCacheEntry = { ...existing };
        let changed = false;
        (Object.keys(patch) as Array<keyof PrincipalCacheEntry>).forEach(
          field => {
            const value = patch[field];
            if (typeof value === 'string') {
              const trimmed = value.trim();
              if (trimmed && existing[field] !== trimmed) {
                merged[field] = trimmed;
                changed = true;
              }
            }
          },
        );
        return changed ? { ...prev, [key]: merged } : prev;
      });
    },
    [],
  );

  // ----- Reset on close / load on open -----
  useEffect(() => {
    if (isOpen) {
      setSelectedAccessLevel(defaultAccessLevel);
    }
  }, [isOpen, defaultAccessLevel]);

  useEffect(() => {
    if (!isOpen) {
      loadedSourceRef.current = null;
      setSharingLoadError(null);
      hasHydratedSharingRef.current = false;
      lastSavedSharingRef.current = null;
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      setSearchQuery('');
      setIsSearchOverlayOpen(false);
      setSearchResults([]);
      setIsSearching(false);
      setSharingAccessMessage(null);
      setIsSharingAccessConfirmed(false);
      setPrincipalCache({});
      setOwnerPrincipals([]);
      setShareablePrincipals([]);
      setIsPublic(false);
      setHydratingUserUids({});
      userHydrationMissesRef.current = new Set();
      return;
    }

    if (!canRequest) {
      setIsLoading(false);
      setIsSharingAccessConfirmed(false);
      return;
    }

    const source = transport ?? requestUrl ?? null;
    if (loadedSourceRef.current === source) {
      return;
    }
    loadedSourceRef.current = source;

    let cancelled = false;
    let settled = false;
    const levels = levelsRef.current;
    const resourceLabel = resourceLabelRef.current;
    const run = async () => {
      setIsLoading(true);
      setIsSharingAccessConfirmed(false);
      setSharingAccessMessage(null);
      setSharingLoadError(null);
      try {
        const response = transport
          ? null
          : await fetch(requestUrl!, {
              method: 'GET',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
            });
        const payload = transport
          ? await transport.load()
          : await response!.json();
        const message =
          payload?.detail ||
          payload?.message ||
          `Unable to load ${resourceLabel.toLowerCase()} sharing.`;

        if (payload?.success === false) {
          if (!cancelled && isSharingAuthorizationMessage(message)) {
            setSharingAccessMessage(message);
            setIsSharingAccessConfirmed(true);
            setAccess(emptyAccessByLevel(levels));
            setOwnerPrincipals([]);
            return;
          }
          throw new Error(message);
        }
        if (response && !response.ok) {
          if (
            response.status === 403 ||
            isSharingAuthorizationMessage(message)
          ) {
            if (!cancelled) {
              setSharingAccessMessage(message);
              setIsSharingAccessConfirmed(true);
              setAccess(emptyAccessByLevel(levels));
              setOwnerPrincipals([]);
            }
            return;
          }
          throw new Error(message);
        }
        if (cancelled) {
          return;
        }

        const sharing = (payload?.sharing || {}) as SharingPayload;
        const owners = extractOwnerPrincipals(payload);
        const hydrated = hydrateAccessFromSharing(sharing, levels);
        const hydratedPublic = allowPublicRef.current
          ? isPublicSharing(sharing)
          : false;

        setOwnerPrincipals(owners);
        owners.forEach(owner => {
          mergePrincipalCacheEntry(owner.kind, owner.uid, {
            displayName: owner.displayName || owner.handle || owner.uid,
            handle: owner.handle || owner.uid,
            avatarUrl: owner.avatarUrl,
            accountHandle: owner.accountHandle,
            origin: owner.kind === 'personal' ? owner.origin : undefined,
          });
        });
        setAccess(hydrated);
        setIsPublic(hydratedPublic);
        lastSavedSharingRef.current = JSON.stringify({
          access: hydrated,
          public: hydratedPublic,
        });
        hasHydratedSharingRef.current = true;
        setIsSharingAccessConfirmed(true);
      } catch (error) {
        if (cancelled) {
          return;
        }
        const message =
          error instanceof Error
            ? error.message
            : `Unable to load ${resourceLabel.toLowerCase()} sharing.`;
        setSharingLoadError(message);
        enqueueToastRef.current(message, { variant: 'error' });
      } finally {
        settled = true;
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    };
    void run();
    return () => {
      cancelled = true;
      // A load dropped before it answered never clears "Loading…" by itself
      // and its answer is thrown away: the next run has to ask again. The
      // once-per-open guard is reset, or any re-render that re-runs this
      // effect mid-flight (the space's name arriving, say) would leave the
      // form disabled on "Loading current sharing settings…" for good.
      if (!settled && loadedSourceRef.current === source) {
        loadedSourceRef.current = null;
      }
    };
    // Only what decides the request: the label and the levels are read
    // through refs, so a parent's re-render does not drop a load in flight.
  }, [
    isOpen,
    canRequest,
    requestUrl,
    transport,
    token,
    mergePrincipalCacheEntry,
  ]);

  // ----- Fetch shareable principals on open -----
  useEffect(() => {
    if (!isOpen || !canSearchPrincipals || !iamUrl || !token) {
      return;
    }
    let cancelled = false;
    const run = async () => {
      setIsLoadingShareable(true);
      try {
        const response = await fetch(
          `${iamUrl}/api/iam/v1/principals/shareable`,
          {
            method: 'GET',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
          },
        );
        const payload = await response.json();
        if (!response.ok || payload?.success === false) {
          const message =
            payload?.detail ||
            payload?.message ||
            'Unable to load shareable principals.';
          throw new Error(message);
        }
        if (cancelled) {
          return;
        }
        const raw = Array.isArray(payload?.principals)
          ? payload.principals
          : [];
        const mapped: ShareablePrincipal[] = raw
          .map((entry: any): ShareablePrincipal | null => {
            const uid = pickFirstString(entry?.uid);
            const handle = pickFirstString(entry?.handle, entry?.handle_s);
            if (!uid) {
              return null;
            }
            const kind = normalizePrincipalKind(pickFirstString(entry?.kind));
            return {
              kind,
              uid,
              handle: handle || uid,
              name: pickFirstString(entry?.name) || null,
              email: pickFirstString(entry?.email) || null,
              avatarUrl:
                pickFirstString(entry?.avatar_url, entry?.avatarUrl) || null,
              organizationUid:
                pickFirstString(
                  entry?.organization_uid,
                  entry?.organizationUid,
                ) || null,
              organizationHandle:
                pickFirstString(
                  entry?.organization_handle,
                  entry?.organizationHandle,
                ) || null,
            };
          })
          .filter(Boolean) as ShareablePrincipal[];
        setShareablePrincipals(mapped);
        mapped.forEach(principal => {
          mergePrincipalCacheEntry(principal.kind, principal.uid, {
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
      } catch (error) {
        if (cancelled) {
          return;
        }
        const message =
          error instanceof Error
            ? error.message
            : 'Unable to load shareable principals.';
        enqueueToastRef.current(message, { variant: 'error' });
      } finally {
        if (!cancelled) {
          setIsLoadingShareable(false);
        }
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [isOpen, canSearchPrincipals, iamUrl, token, mergePrincipalCacheEntry]);

  // ----- Debounce search query -----
  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setDebouncedSearchQuery(searchQuery);
    }, 350);
    return () => {
      window.clearTimeout(timeout);
    };
  }, [searchQuery]);

  // ----- Run search against /principals/search -----
  useEffect(() => {
    if (!isOpen || !canSearchPrincipals || !iamUrl || !token) {
      setSearchResults([]);
      return;
    }
    const query = normalizedDebouncedSearch;
    if (!query || query.length < 2) {
      setSearchResults([]);
      setIsSearching(false);
      return;
    }
    let cancelled = false;
    const requestId = activeSearchRequestRef.current + 1;
    activeSearchRequestRef.current = requestId;
    const run = async () => {
      setIsSearching(true);
      try {
        const controller = new AbortController();
        const timeoutId = window.setTimeout(() => controller.abort(), 8000);
        let response: Response;
        let payload: any;
        try {
          response = await fetch(`${iamUrl}/api/iam/v1/principals/search`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              query,
              principalTypes: iamPrincipalTypesOf(principalKinds),
            }),
            signal: controller.signal,
          });
          payload = await response.json();
        } finally {
          window.clearTimeout(timeoutId);
        }
        if (requestId !== activeSearchRequestRef.current || cancelled) {
          return;
        }
        if (!response.ok || !payload?.success) {
          const message =
            payload?.detail ||
            payload?.message ||
            'Unable to search principals.';
          throw new Error(message);
        }
        const data =
          payload?.data && typeof payload.data === 'object'
            ? payload.data
            : payload;
        const users: any[] = Array.isArray(data?.users) ? data.users : [];
        const teams: any[] = Array.isArray(data?.teams) ? data.teams : [];
        const organizations: any[] = Array.isArray(data?.organizations)
          ? data.organizations
          : [];

        const mappedUsers: PrincipalSearchItem[] = users
          .map((entry: any): PrincipalSearchItem | null => {
            const uid = pickFirstString(entry?.uid);
            const handle = pickFirstString(entry?.handle_s, entry?.handle);
            if (!uid) {
              return null;
            }
            const firstName = pickFirstString(
              entry?.first_name_t,
              entry?.firstName,
            );
            const lastName = pickFirstString(
              entry?.last_name_t,
              entry?.lastName,
            );
            const displayName =
              `${firstName} ${lastName}`.trim() ||
              pickFirstString(
                entry?.display_name_t,
                entry?.display_name,
                handle,
              );
            const origin = normalizeUserOrigin(
              pickFirstString(entry?.origin, entry?.origin_s, entry?.origin_t),
            );
            const avatarUrl = pickFirstString(
              entry?.avatar_url_s,
              entry?.avatarUrl,
              entry?.avatar_url,
            );
            return {
              kind: 'personal',
              uid,
              handle: handle || uid,
              displayName: displayName || handle || uid,
              avatarUrl: avatarUrl || undefined,
              origin,
            };
          })
          .filter(Boolean) as PrincipalSearchItem[];

        const mappedTeams: PrincipalSearchItem[] = teams
          .map((entry: any): PrincipalSearchItem | null => {
            const uid = pickFirstString(entry?.uid);
            const handle = pickFirstString(entry?.handle_s, entry?.handle);
            if (!uid) {
              return null;
            }
            return {
              kind: 'team',
              uid,
              handle: handle || uid,
              displayName:
                pickFirstString(entry?.name_t, entry?.name) ||
                formatPrincipalHandle(
                  'team',
                  handle || uid,
                  pickFirstString(
                    entry?.organization_handle_s,
                    entry?.organizationHandle,
                    entry?.organization_handle,
                  ) || undefined,
                ) ||
                handle ||
                uid,
              accountHandle:
                pickFirstString(
                  entry?.organization_handle_s,
                  entry?.organizationHandle,
                  entry?.organization_handle,
                ) || undefined,
            };
          })
          .filter(Boolean) as PrincipalSearchItem[];

        const mappedOrganizations: PrincipalSearchItem[] = organizations
          .map((entry: any): PrincipalSearchItem | null => {
            const uid = pickFirstString(entry?.uid);
            const handle = pickFirstString(entry?.handle_s, entry?.handle);
            if (!uid) {
              return null;
            }
            return {
              kind: 'organization',
              uid,
              handle: handle || uid,
              displayName:
                pickFirstString(entry?.name_t, entry?.name) ||
                formatPrincipalHandle('organization', handle || uid) ||
                handle ||
                uid,
            };
          })
          .filter(Boolean) as PrincipalSearchItem[];

        const filtered = [
          ...mappedUsers,
          ...mappedTeams,
          ...mappedOrganizations,
        ].filter(result => principalKindsSet.has(result.kind));

        filtered.forEach(result => {
          mergePrincipalCacheEntry(result.kind, result.uid, {
            displayName: result.displayName || result.handle,
            handle: result.handle,
            avatarUrl: result.avatarUrl,
            accountHandle: result.accountHandle,
            origin: result.kind === 'personal' ? result.origin : undefined,
          });
        });

        setSearchResults(filtered);
      } catch (error) {
        if (cancelled || requestId !== activeSearchRequestRef.current) {
          return;
        }
        setSearchResults([]);
        const message =
          error instanceof Error
            ? error.message
            : 'Unable to search principals.';
        enqueueToastRef.current(message, { variant: 'error' });
      } finally {
        if (requestId === activeSearchRequestRef.current && !cancelled) {
          setIsSearching(false);
        }
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [
    isOpen,
    canSearchPrincipals,
    iamUrl,
    token,
    normalizedDebouncedSearch,
    principalKindsKey,
    principalKinds,
    principalKindsSet,
    mergePrincipalCacheEntry,
  ]);

  // ----- Hydrate ACL user uids in bulk -----
  useEffect(() => {
    if (!isOpen || !canSearchPrincipals || !iamUrl || !token) {
      return;
    }
    const userUids = Array.from(
      new Set([
        ...aclEntries
          .filter(e => e.kind === 'personal')
          .map(e => e.uid)
          .filter(Boolean),
        ...ownerPrincipals
          .filter(o => o.kind === 'personal')
          .map(o => o.uid)
          .filter(Boolean),
      ]),
    );
    const unknown = userUids.filter(uid => {
      if (!uid || userHydrationMissesRef.current.has(uid)) {
        return false;
      }
      const cached = principalCache[principalKey('personal', uid)] || {};
      return (
        !cached.displayName ||
        !cached.avatarUrl ||
        !cached.origin ||
        !cached.handle
      );
    });
    if (unknown.length === 0) {
      setHydratingUserUids({});
      return;
    }
    let cancelled = false;
    const run = async () => {
      setHydratingUserUids(
        unknown.reduce(
          (acc, uid) => {
            acc[uid] = true;
            return acc;
          },
          {} as Record<string, true>,
        ),
      );
      try {
        const response = await fetch(`${iamUrl}/api/iam/v1/users/bulk`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ userIds: unknown }),
        });
        const payload = await response.json();
        if (!response.ok || !payload?.success || cancelled) {
          unknown.forEach(uid => userHydrationMissesRef.current.add(uid));
          return;
        }
        const data =
          payload?.data && typeof payload.data === 'object'
            ? payload.data
            : payload;
        const users: any[] = Array.isArray(data?.users) ? data.users : [];
        const hydratedSet = new Set<string>();
        users.forEach((entry: any) => {
          const uid = pickFirstString(entry?.uid);
          if (!uid) {
            return;
          }
          hydratedSet.add(uid);
          const handle = pickFirstString(entry?.handle_s, entry?.handle) || uid;
          const firstName = pickFirstString(
            entry?.first_name_t,
            entry?.firstName,
          );
          const lastName = pickFirstString(entry?.last_name_t, entry?.lastName);
          const displayName =
            `${firstName} ${lastName}`.trim() ||
            pickFirstString(entry?.display_name_t, entry?.display_name) ||
            handle;
          const avatarUrl = pickFirstString(
            entry?.avatar_url_s,
            entry?.avatarUrl,
            entry?.avatar_url,
          );
          const origin = normalizeUserOrigin(
            pickFirstString(entry?.origin, entry?.origin_s, entry?.origin_t),
          );
          mergePrincipalCacheEntry('personal', uid, {
            displayName,
            handle,
            avatarUrl: avatarUrl || undefined,
            origin,
          });
        });
        unknown.forEach(uid => {
          if (!hydratedSet.has(uid)) {
            userHydrationMissesRef.current.add(uid);
          }
        });
      } catch {
        unknown.forEach(uid => userHydrationMissesRef.current.add(uid));
      } finally {
        if (!cancelled) {
          setHydratingUserUids({});
        }
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [
    isOpen,
    canSearchPrincipals,
    iamUrl,
    token,
    aclEntries,
    ownerPrincipals,
    principalCache,
    mergePrincipalCacheEntry,
  ]);

  // ----- Hydrate ACL team uids individually -----
  useEffect(() => {
    if (!isOpen || !canSearchPrincipals || !iamUrl || !token) {
      return;
    }
    const unknownTeams = aclEntries.filter(entry => {
      if (entry.kind !== 'team') {
        return false;
      }
      const cached = principalCache[principalKey('team', entry.uid)] || {};
      return !cached.displayName;
    });
    if (unknownTeams.length === 0) {
      return;
    }
    let cancelled = false;
    void Promise.all(
      unknownTeams.map(async entry => {
        try {
          const response = await fetch(
            `${iamUrl}/api/iam/v1/teams/${encodeURIComponent(entry.uid)}`,
            {
              method: 'GET',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
            },
          );
          const payload = await response.json();
          if (!response.ok || !payload?.success || cancelled) {
            return;
          }
          const data =
            payload?.data && typeof payload.data === 'object'
              ? payload.data
              : payload;
          const obj = data?.team || data;
          const name = pickFirstString(obj?.name_t, obj?.name);
          const handle = pickFirstString(obj?.handle_s, obj?.handle);
          const accountHandle = pickFirstString(
            obj?.organization_handle_s,
            obj?.organizationHandle,
            obj?.organization_handle,
          );
          mergePrincipalCacheEntry('team', entry.uid, {
            displayName: name || handle,
            handle,
            accountHandle,
          });
        } catch {
          // Best effort.
        }
      }),
    );
    return () => {
      cancelled = true;
    };
  }, [
    isOpen,
    canSearchPrincipals,
    iamUrl,
    token,
    aclEntries,
    principalCache,
    mergePrincipalCacheEntry,
  ]);

  // ----- Auto-save on access change after hydration -----
  const saveAccess = useCallback(
    async (snapshot: AccessByLevel, publicAccess: boolean) => {
      if (!canRequest) {
        return;
      }
      setIsSaving(true);
      try {
        const body = sharingPayloadOf(
          snapshot,
          allowPublic ? publicAccess : undefined,
        );
        if (transport) {
          await transport.save(body);
          enqueueToastRef.current(`${resourceLabel} sharing updated.`, {
            variant: 'success',
          });
          return;
        }
        const response = await fetch(requestUrl!, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(body),
        });
        const payload = await response.json();
        const message =
          payload?.detail ||
          payload?.message ||
          `Unable to update ${resourceLabel.toLowerCase()} sharing.`;
        if (payload?.success === false) {
          if (isSharingAuthorizationMessage(message)) {
            setSharingAccessMessage(message);
            return;
          }
          throw new Error(message);
        }
        if (!response.ok) {
          if (
            response.status === 403 ||
            isSharingAuthorizationMessage(message)
          ) {
            setSharingAccessMessage(message);
            return;
          }
          throw new Error(message);
        }
        enqueueToastRef.current(`${resourceLabel} sharing updated.`, {
          variant: 'success',
        });
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : `Unable to update ${resourceLabel.toLowerCase()} sharing.`;
        enqueueToastRef.current(message, { variant: 'error' });
      } finally {
        setIsSaving(false);
      }
    },
    [canRequest, requestUrl, token, resourceLabel, transport, allowPublic],
  );

  useEffect(() => {
    if (!hasHydratedSharingRef.current) {
      return;
    }
    // A transport saves as a URL does: gated on the URL alone, a change
    // made through a transport was never sent.
    if (!canRequest) {
      return;
    }
    if (!isSharingAccessConfirmed || sharingAccessMessage) {
      return;
    }
    const serialized = JSON.stringify({ access, public: isPublic });
    if (lastSavedSharingRef.current === serialized) {
      return;
    }
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
    }
    autoSaveTimerRef.current = setTimeout(() => {
      autoSaveTimerRef.current = null;
      lastSavedSharingRef.current = serialized;
      void saveAccess(access, isPublic);
    }, 400);
    return () => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
    };
  }, [
    access,
    isPublic,
    canRequest,
    isSharingAccessConfirmed,
    sharingAccessMessage,
    saveAccess,
  ]);

  // ----- Action handlers -----
  const addPrincipal = useCallback(
    (kind: PrincipalKind, uid: string) => {
      if (!principalKindsSet.has(kind)) {
        return;
      }
      setAccess(prev =>
        withPrincipalAdded(prev, selectedAccessLevel, kind, uid),
      );
    },
    [principalKindsSet, selectedAccessLevel],
  );

  const removePrincipal = useCallback((kind: PrincipalKind, uid: string) => {
    setAccess(prev => withPrincipalRemoved(prev, kind, uid));
  }, []);

  const changePrincipalLevel = useCallback(
    (kind: PrincipalKind, uid: string, level: string) => {
      setAccess(prev => withPrincipalLevel(prev, level, kind, uid));
    },
    [],
  );

  const handleSearchResultSelect = useCallback(
    (result: PrincipalSearchItem) => {
      addPrincipal(result.kind, result.uid);
      setSearchQuery('');
      setIsSearchOverlayOpen(false);
      setSearchResults([]);
    },
    [addPrincipal],
  );

  // ----- Search overlay outside-click + escape -----
  useEffect(() => {
    if (!isSearchOverlayOpen) {
      return;
    }
    const handlePointer = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (target && searchContainerRef.current?.contains(target)) {
        return;
      }
      setIsSearchOverlayOpen(false);
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') {
        return;
      }
      event.preventDefault();
      setIsSearchOverlayOpen(false);
      searchInputRef.current?.focus();
    };
    document.addEventListener('mousedown', handlePointer);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handlePointer);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [isSearchOverlayOpen]);

  // ----- Shareable picker groupings -----
  const groupedShareable = useMemo(() => {
    const filtered = shareablePrincipals.filter(p =>
      principalKindsSet.has(p.kind),
    );
    const selfUid = pickFirstString(user?.uid);
    const self = filtered.filter(
      p => p.kind === 'personal' && p.uid === selfUid,
    );
    const otherUsers = filtered.filter(
      p => p.kind === 'personal' && p.uid !== selfUid,
    );
    const orgs = filtered.filter(p => p.kind === 'organization');
    const teams = filtered.filter(p => p.kind === 'team');
    const agents = filtered.filter(p => p.kind === 'agent');
    return { self, otherUsers, orgs, teams, agents };
  }, [shareablePrincipals, principalKindsSet, user?.uid]);

  useEffect(() => {
    if (isOpen) {
      setIsExpanded(expanded);
    }
  }, [isOpen, expanded]);

  if (!isOpen) {
    return null;
  }

  const isReadOnly =
    !canRequest ||
    !isSharingAccessConfirmed ||
    isLoading ||
    Boolean(sharingAccessMessage);

  // ----- Sub-renderers (kept inline for locality) -----
  const renderShareablePrincipalRow = (principal: ShareablePrincipal) => {
    const alreadyAdded = hasPrincipal(
      access,
      selectedAccessLevel,
      principal.kind,
      principal.uid,
    );
    const cached =
      principalCache[principalKey(principal.kind, principal.uid)] || {};
    const displayName =
      principal.name || cached.displayName || principal.handle || principal.uid;
    const Icon =
      principal.kind === 'personal'
        ? PersonIcon
        : principal.kind === 'organization'
          ? OrganizationIcon
          : principal.kind === 'agent'
            ? KeyIcon
            : PeopleIcon;
    return (
      <Box
        key={principalKey(principal.kind, principal.uid)}
        as="button"
        type="button"
        onClick={() => {
          if (!alreadyAdded) {
            addPrincipal(principal.kind, principal.uid);
          }
        }}
        disabled={alreadyAdded || isSaving || isReadOnly}
        display="flex"
        alignItems="center"
        justifyContent="space-between"
        gap={2}
        px={2}
        py={2}
        cursor={
          alreadyAdded || isSaving || isReadOnly ? 'not-allowed' : 'pointer'
        }
        opacity={alreadyAdded ? 0.55 : 1}
        borderRadius={2}
        borderWidth={1}
        borderStyle="solid"
        borderColor="border.default"
        bg="canvas.default"
        hover={{
          bg:
            alreadyAdded || isSaving || isReadOnly
              ? 'canvas.default'
              : 'canvas.subtle',
        }}
        all="unset"
      >
        <Box display="inline-flex" alignItems="center" gap={2} minWidth={0}>
          {principal.kind === 'agent' ? (
            <AgentAvatar size={22} />
          ) : (
            <PrincipalAvatar
              kind={principal.kind}
              avatarUrl={principal.avatarUrl || undefined}
              alt={displayName}
              size={22}
            />
          )}
          <Box display="grid" minWidth={0}>
            <Box
              display="inline-flex"
              alignItems="center"
              gap={1}
              flexWrap="wrap"
            >
              <Text sx={{ fontWeight: 'semibold' }}>{displayName}</Text>
              {principal.kind === 'personal' &&
                user?.uid &&
                principal.uid === user.uid && (
                  <Label size="small" variant="accent">
                    You
                  </Label>
                )}
            </Box>
            <Text sx={{ fontSize: 0, color: 'fg.muted' }}>
              @{principal.handle}
              {principal.kind === 'team' && principal.organizationHandle && (
                <Text as="span" sx={{ color: 'fg.muted' }}>
                  {' · '}org @{principal.organizationHandle}
                </Text>
              )}
            </Text>
          </Box>
        </Box>
        <Box display="inline-flex" alignItems="center" gap={1}>
          <Icon size={14} />
          {alreadyAdded ? (
            <Label size="small" variant="success">
              Added
            </Label>
          ) : (
            <Text sx={{ fontSize: 0, color: 'fg.muted' }}>Add</Text>
          )}
        </Box>
      </Box>
    );
  };

  const renderShareableGroup = (
    label: string,
    items: ShareablePrincipal[],
  ): JSX.Element | null => {
    if (items.length === 0) {
      return null;
    }
    return (
      <Box display="grid" gap={1}>
        <Text
          sx={{
            fontSize: 0,
            color: 'fg.muted',
            textTransform: 'uppercase',
            letterSpacing: 0.4,
          }}
        >
          {label}
        </Text>
        <Box display="grid" gap={1}>
          {items.map(renderShareablePrincipalRow)}
        </Box>
      </Box>
    );
  };

  const content = (
    <Box p={3} display="flex" flexDirection="column" gap={3}>
      {sharingAccessMessage && (
        <Card
          px={3}
          py={3}
          border
          shadow="none"
          variant="attention"
          display="grid"
          gap={1}
        >
          <Text sx={{ fontWeight: 600 }}>Sharing access is restricted</Text>
          <Text sx={{ color: 'fg.muted' }}>{sharingAccessMessage}</Text>
        </Card>
      )}
      {sharingLoadError && (
        <Card
          role="alert"
          px={3}
          py={3}
          border
          shadow="none"
          variant="danger"
          display="grid"
          gap={1}
        >
          <Text sx={{ fontWeight: 600 }}>
            The sharing settings could not be loaded
          </Text>
          <Text sx={{ color: 'fg.muted' }}>{sharingLoadError}</Text>
        </Card>
      )}

      <Box
        opacity={isReadOnly ? 0.6 : 1}
        pointerEvents={isReadOnly ? 'none' : 'auto'}
        display="flex"
        flexDirection="column"
        gap={3}
        aria-disabled={isReadOnly}
      >
        {/* Header: resource info + level selector */}
        <Card
          px={3}
          py={2}
          border
          shadow="none"
          variant="subtle"
          flexDirection="row"
          alignItems="flex-start"
          justifyContent="space-between"
          gap={2}
        >
          <Box display="grid" gap={1}>
            <Text sx={{ fontSize: 1, color: 'fg.muted' }}>
              Share {resourceName || `this ${resourceLabel.toLowerCase()}`}.
              Pick a principal below — they will be granted the selected access
              level.
            </Text>
          </Box>
          {/* The anchor is the menu's direct child: an ActionMenu finds its
              anchor among its children only, and wrapped in a Box the button
              opened nothing. */}
          <Box display="inline-flex" alignItems="center" gap={1}>
            <ActionMenu>
              <ActionMenu.Anchor>
                <Button
                  variant="default"
                  size="small"
                  leadingVisual={KeyIcon}
                  disabled={isSaving || isReadOnly}
                  data-sharing-access-level={selectedAccessLevel}
                >
                  Access:{' '}
                  {levelLabels[selectedAccessLevel] || selectedAccessLevel}
                </Button>
              </ActionMenu.Anchor>
              <ActionMenu.Overlay width="small">
                <ActionList selectionVariant="single">
                  {levels.map(({ level, label }) => (
                    <ActionList.Item
                      key={level}
                      selected={selectedAccessLevel === level}
                      onSelect={() => setSelectedAccessLevel(level)}
                    >
                      {label}
                    </ActionList.Item>
                  ))}
                </ActionList>
              </ActionMenu.Overlay>
            </ActionMenu>
            <Button
              variant="invisible"
              size="small"
              leadingVisual={isExpanded ? ChevronUpIcon : ChevronDownIcon}
              onClick={() => setIsExpanded(previous => !previous)}
              aria-label={
                isExpanded ? 'Shrink sharing details' : 'Expand sharing details'
              }
            >
              {isExpanded ? 'Shrink details' : 'Expand details'}
            </Button>
          </Box>
        </Card>

        {allowPublic && (
          <Card
            display="block"
            px={3}
            py={2}
            data-sharing-general-access={isPublic ? 'public' : 'restricted'}
            border
            shadow="none"
          >
            <RadioGroup
              name="sharing-general-access"
              onChange={selected => setIsPublic(selected === 'public')}
            >
              <RadioGroup.Label>General access</RadioGroup.Label>
              <FormControl disabled={isSaving || isReadOnly}>
                <Radio
                  value="restricted"
                  checked={!isPublic}
                  data-testid="sharing-restricted"
                />
                <FormControl.Label>
                  <Box display="inline-flex" alignItems="center" gap={1}>
                    <LockIcon size={14} />
                    Restricted
                  </Box>
                </FormControl.Label>
                <FormControl.Caption>
                  {aclEntries.length === 0
                    ? 'Only the owner.'
                    : 'The owner and the people, teams and organizations below.'}
                </FormControl.Caption>
              </FormControl>
              <FormControl disabled={isSaving || isReadOnly}>
                <Radio
                  value="public"
                  checked={isPublic}
                  data-testid="sharing-public"
                />
                <FormControl.Label>
                  <Box display="inline-flex" alignItems="center" gap={1}>
                    <GlobeIcon size={14} />
                    Public
                  </Box>
                </FormControl.Label>
                <FormControl.Caption>
                  {publicDescription || 'Anyone, signed-out visitors included.'}
                  {aclEntries.length > 0
                    ? ' The shares below are kept, for when it is restricted again.'
                    : ''}
                </FormControl.Caption>
              </FormControl>
            </RadioGroup>
          </Card>
        )}

        {!isExpanded && (
          <Card px={3} py={2} display="grid" gap={1} border shadow="none">
            <Text sx={{ fontSize: 1, color: 'fg.muted' }}>
              Sharing details are collapsed.
            </Text>
            <Text sx={{ fontSize: 0, color: 'fg.muted' }}>
              {aclEntries.length} principal{aclEntries.length === 1 ? '' : 's'}{' '}
              currently granted access.
            </Text>
          </Card>
        )}

        {isExpanded && (
          <>
            {/* Owner */}
            <Card px={3} py={2} display="grid" gap={1} border shadow="none">
              <Text sx={{ fontSize: 1, color: 'fg.muted' }}>Owner</Text>
              {ownerPrincipals.length > 0 ? (
                <Box display="grid">
                  {ownerPrincipals.map((ownerPrincipal, index) => (
                    <Box
                      key={principalKey(
                        ownerPrincipal.kind,
                        ownerPrincipal.uid,
                      )}
                      py={1}
                      borderTopWidth={index === 0 ? 0 : 1}
                      borderTopStyle="solid"
                      borderColor="border.subtle"
                    >
                      <OwnerPrincipalRow
                        ownerPrincipal={ownerPrincipal}
                        cache={principalCache}
                        showAvatarSkeleton={
                          ownerPrincipal.kind === 'personal' &&
                          Boolean(hydratingUserUids[ownerPrincipal.uid])
                        }
                        isPlatformAdmin={isPlatformAdmin}
                      />
                    </Box>
                  ))}
                </Box>
              ) : (
                <Text sx={{ fontSize: 1, color: 'fg.muted' }}>
                  Owner information is not available.
                </Text>
              )}
            </Card>

            {/* Share with… (shareable principals picker — PROMINENT) */}
            <Card px={3} py={2} display="grid" gap={2} border shadow="none">
              <Box
                display="flex"
                alignItems="center"
                justifyContent="space-between"
                gap={2}
              >
                <Text sx={{ fontSize: 1, fontWeight: 600 }}>Share with…</Text>
                {isLoadingShareable && (
                  <Box display="inline-flex" alignItems="center" gap={1}>
                    <Spinner size="small" />
                    <Text sx={{ fontSize: 0, color: 'fg.muted' }}>
                      Loading…
                    </Text>
                  </Box>
                )}
              </Box>
              {!isLoadingShareable &&
              groupedShareable.self.length === 0 &&
              groupedShareable.otherUsers.length === 0 &&
              groupedShareable.orgs.length === 0 &&
              groupedShareable.teams.length === 0 &&
              groupedShareable.agents.length === 0 ? (
                <Text sx={{ fontSize: 1, color: 'fg.muted' }}>
                  No principals available to share with.
                </Text>
              ) : (
                <Box display="grid" gap={2}>
                  {renderShareableGroup('You', groupedShareable.self)}
                  {renderShareableGroup(
                    'Other users',
                    groupedShareable.otherUsers,
                  )}
                  {renderShareableGroup(
                    'Your organizations',
                    groupedShareable.orgs,
                  )}
                  {renderShareableGroup('Your teams', groupedShareable.teams)}
                  {renderShareableGroup('Agents', groupedShareable.agents)}
                </Box>
              )}
            </Card>

            {/* Secondary advanced search */}
            <Card
              px={3}
              py={2}
              display="grid"
              gap={1}
              border
              shadow="none"
              variant="subtle"
              borderColor="border.subtle"
            >
              <Text sx={{ fontSize: 0, color: 'fg.muted' }}>
                Or search for any user, team, or organization
              </Text>
              <Box position="relative" ref={searchContainerRef}>
                <TextInput
                  ref={searchInputRef}
                  block
                  value={searchQuery}
                  onChange={e => {
                    const next = e.target.value;
                    setSearchQuery(next);
                    setIsSearchOverlayOpen(next.trim().length > 0);
                  }}
                  onFocus={() => {
                    if (searchQuery.trim().length > 0) {
                      setIsSearchOverlayOpen(true);
                    }
                  }}
                  onKeyDown={e => {
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      setIsSearchOverlayOpen(false);
                    }
                  }}
                  placeholder="Search by handle, name, or email"
                  aria-label="Search principals"
                  disabled={isSaving}
                />
                {canShowSearchResults && (
                  <Card
                    display="block"
                    position="absolute"
                    top="calc(100% + 8px)"
                    left={0}
                    right={0}
                    zIndex={100}
                    maxHeight="220px"
                    overflowY="auto"
                    border
                    shadow="medium"
                    rounded="overlay"
                  >
                    {isSearching ? (
                      <Box
                        px={3}
                        py={2}
                        display="inline-flex"
                        alignItems="center"
                        gap={2}
                      >
                        <Spinner size="small" />
                        <Text sx={{ fontSize: 1, color: 'fg.muted' }}>
                          Searching…
                        </Text>
                      </Box>
                    ) : searchResults.length === 0 ? (
                      <Box px={3} py={2}>
                        <Text sx={{ fontSize: 1, color: 'fg.muted' }}>
                          No principals found.
                        </Text>
                      </Box>
                    ) : (
                      <ActionList>
                        {searchResults.map(result => (
                          <ActionList.Item
                            key={principalKey(result.kind, result.uid)}
                            onSelect={() => handleSearchResultSelect(result)}
                          >
                            <ActionList.LeadingVisual>
                              {result.kind === 'agent' ? (
                                <AgentAvatar size={18} />
                              ) : (
                                <PrincipalAvatar
                                  kind={result.kind}
                                  avatarUrl={result.avatarUrl}
                                  alt={result.displayName}
                                  size={18}
                                />
                              )}
                            </ActionList.LeadingVisual>
                            <Box
                              display="inline-flex"
                              alignItems="center"
                              gap={1}
                              flexWrap="wrap"
                            >
                              <Text>{result.displayName}</Text>
                              {result.kind === 'personal' && (
                                <Label size="small" variant="secondary">
                                  {result.origin ||
                                    principalCache[
                                      principalKey('personal', result.uid)
                                    ]?.origin ||
                                    'Datalayer'}
                                </Label>
                              )}
                            </Box>
                            <ActionList.Description variant="block">
                              @{result.handle}
                            </ActionList.Description>
                          </ActionList.Item>
                        ))}
                      </ActionList>
                    )}
                  </Card>
                )}
              </Box>
            </Card>

            {/* ACL list */}
            <Card px={3} py={2} display="grid" gap={1} border shadow="none">
              <Text sx={{ fontSize: 1, color: 'fg.muted' }}>
                Access Control List (ACL)
              </Text>
              <Card
                display="block"
                maxHeight="220px"
                overflowY="auto"
                border
                shadow="none"
                variant="subtle"
              >
                {aclEntries.length === 0 ? (
                  <Box px={3} py={2}>
                    <Text sx={{ fontSize: 1, color: 'fg.muted' }}>
                      No principals shared yet.
                    </Text>
                  </Box>
                ) : (
                  <Box display="grid">
                    {aclEntries.map(entry => (
                      <Box
                        key={principalKey(entry.kind, entry.uid)}
                        px={3}
                        py={2}
                        display="flex"
                        alignItems="center"
                        justifyContent="space-between"
                        gap={2}
                        borderTopWidth={1}
                        borderTopStyle="solid"
                        borderColor="border.subtle"
                        sx={{
                          '&:first-of-type': { borderTop: 'none' },
                        }}
                      >
                        <AccessPrincipalRow
                          entry={entry}
                          cache={principalCache}
                          showAvatarSkeleton={
                            entry.kind === 'personal' &&
                            Boolean(hydratingUserUids[entry.uid])
                          }
                          isPlatformAdmin={isPlatformAdmin}
                        />
                        {/* Each grant's access is changed where it is
                            listed: the principal then holds the chosen
                            level alone. */}
                        <ActionMenu>
                          <ActionMenu.Anchor>
                            <Button
                              size="small"
                              trailingVisual={ChevronDownIcon}
                              disabled={isSaving}
                              data-acl-level={entry.levels.join(' ')}
                              aria-label={`Access of ${entry.kind} ${entry.uid}`}
                            >
                              {entry.levels
                                .map(level => levelLabels[level] || level)
                                .join(', ')}
                            </Button>
                          </ActionMenu.Anchor>
                          <ActionMenu.Overlay width="small">
                            <ActionList selectionVariant="single">
                              {levels.map(({ level, label }) => (
                                <ActionList.Item
                                  key={level}
                                  selected={
                                    entry.levels.length === 1 &&
                                    entry.levels[0] === level
                                  }
                                  onSelect={() =>
                                    changePrincipalLevel(
                                      entry.kind,
                                      entry.uid,
                                      level,
                                    )
                                  }
                                >
                                  {label}
                                </ActionList.Item>
                              ))}
                            </ActionList>
                          </ActionMenu.Overlay>
                        </ActionMenu>
                        <Button
                          size="small"
                          variant="invisible"
                          onClick={() => removePrincipal(entry.kind, entry.uid)}
                          disabled={isSaving}
                        >
                          Remove
                        </Button>
                      </Box>
                    ))}
                  </Box>
                )}
              </Card>
            </Card>
          </>
        )}
      </Box>

      <Box display="flex" justifyContent="flex-end" alignItems="center" gap={2}>
        {isSaving && (
          <Box display="flex" alignItems="center" gap={1}>
            <Spinner size="small" />
            <Text sx={{ fontSize: 0, color: 'fg.muted' }}>Saving…</Text>
          </Box>
        )}
        {displayMode === 'dialog' && (
          <Button onClick={onClose} disabled={isSaving}>
            Close
          </Button>
        )}
      </Box>

      {isLoading && (
        <Text sx={{ fontSize: 0, color: 'fg.muted' }}>
          Loading current sharing settings…
        </Text>
      )}
    </Box>
  );

  if (displayMode === 'inline') {
    return (
      <Card display="block" border shadow="none">
        {content}
      </Card>
    );
  }

  return (
    <Dialog
      title={`Share ${resourceLabel.toLowerCase()}`}
      onClose={onClose}
      // Wider than any preset — Primer's `xlarge` stops at 640px, and the
      // principal picker, the access levels and the ACL list all live in
      // this one surface. Capped to the viewport so small screens keep a
      // margin.
      width="xlarge"
      sx={{ width: 'min(960px, calc(100vw - 64px))', maxWidth: 'none' }}
    >
      {content}
    </Dialog>
  );
}

export default ShareAccessComponent;

// Backward-compatible aliases (deprecated: use ShareAccessComponent).
export const ShareAccessDialog = ShareAccessComponent;
export type ShareAccessDialogProps = ShareAccessComponentProps;
