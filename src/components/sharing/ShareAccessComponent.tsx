/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

import type { JSX } from 'react';
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CopyIcon,
  GlobeIcon,
  KeyIcon,
  LinkIcon,
  LockIcon,
  MailIcon,
  PersonIcon,
  OrganizationIcon,
  PeopleIcon,
  ShieldLockIcon,
  SyncIcon,
  TrashIcon,
} from '@primer/octicons-react';
import { Box, Card } from '@datalayer/primer-addons';
import {
  ActionList,
  ActionMenu,
  Button,
  CounterLabel,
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
  /**
   * Offer *People without an account*: an email invite, a pending grant that
   * becomes theirs when they sign up. Its service answers `invites` and
   * takes `POST/DELETE {requestUrl}/invites`; it needs `requestUrl`.
   */
  allowInvites?: boolean;
  /**
   * Offer view-only links: anyone who has one opens the resource without an
   * account. Its service answers `links` and takes
   * `POST/DELETE {requestUrl}/links`; it needs `requestUrl`.
   */
  allowLinks?: boolean;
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
/** The levels an invite grants: Spacer's own. */
const INVITE_LEVELS: readonly string[] = ['view', 'update', 'execute'];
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
// Beyond accounts: the boundary, external users, invites and links.
// ---------------------------------------------------------------------------

/**
 * Who a resource belongs to, as Spacer says it: an organization, a team (of
 * an organization) or a person. Its members are "inside"; anybody else is
 * external, and may be shared with only while `externalAllowed`.
 */
export type SharingBoundary = {
  kind: 'organization' | 'team' | 'personal';
  uid: string;
  name: string;
  externalAllowed: boolean;
};

/** A pending invite of an address that has no account yet. */
export type SharingInvite = {
  email: string;
  level: string;
  invitedBy: string;
  createdAt: string;
  expiresAt: string;
};

/** A view-only link: anyone who has it opens the resource, without an account. */
export type SharingLink = {
  id: string;
  token: string;
  url: string;
  level: string;
  createdBy: string;
  createdAt: string;
  /** `null`: it opens until it is revoked. */
  expiresAt: string | null;
};

export type SharingBeyondAccounts = {
  /** `null` when the service says no boundary (an agent, a runtime…). */
  boundary: SharingBoundary | null;
  externalUserUids: string[];
  invites: SharingInvite[];
  links: SharingLink[];
};

const BOUNDARY_KINDS = new Set(['organization', 'team', 'personal']);

/**
 * Access a resource has without being named on it: everyone with access to
 * the space it is in. Read-only here — it is changed on the space.
 */
export type SharingInherited = {
  kind: 'space';
  uid: string;
  name: string;
};

/** The inherited access of a sharing answer; none when it says none. */
export function sharingInheritedOf(
  sharing: Record<string, any> | null | undefined,
): SharingInherited[] {
  const raw = sharing?.inherited;
  if (raw === undefined || raw === null) {
    return [];
  }
  if (!Array.isArray(raw)) {
    throw new Error(
      'The sharing answer has inherited access that is not a list.',
    );
  }
  return raw.map((entry: any) => {
    if (entry?.kind !== 'space') {
      throw new Error('The sharing answer inherits from no known kind.');
    }
    return {
      kind: 'space' as const,
      uid: requireString(entry.uid, 'inherited space uid'),
      name: typeof entry.name === 'string' ? entry.name : '',
    };
  });
}

/**
 * Whether the service says the caller may change who has access. `false`
 * only when the answer says so (`canManage: false`): an answer that carries
 * no such field is from a service that answers managers only.
 */
export function canManageSharing(
  sharing: Record<string, any> | null | undefined,
): boolean {
  return sharing?.canManage !== false;
}

/** What somebody who may open a resource, but not share it, is told. */
export const SHARING_NOT_MANAGED =
  'Only its creator and the owner and managers of its space can change who has access.';

/** How a row of inherited access reads. */
export function inheritedLabelOf(inherited: SharingInherited): string {
  return `Everyone with access to ${inherited.name || 'its space'}`;
}

function requireString(value: unknown, what: string): string {
  if (typeof value !== 'string') {
    throw new Error(`The sharing answer has no ${what}.`);
  }
  return value;
}

export function parseSharingLink(raw: any): SharingLink {
  const expiresAt = raw?.expiresAt;
  if (expiresAt !== null && typeof expiresAt !== 'string') {
    throw new Error('The sharing answer has a link without its end.');
  }
  return {
    id: requireString(raw?.id, 'link id'),
    token: requireString(raw?.token, 'link token'),
    url: requireString(raw?.url, 'link address'),
    level: requireString(raw?.level, 'link level'),
    createdBy: requireString(raw?.createdBy, 'link author'),
    createdAt: requireString(raw?.createdAt, 'link date'),
    expiresAt,
  };
}

export function parseSharingInvite(raw: any): SharingInvite {
  return {
    email: requireString(raw?.email, 'invite address'),
    level: requireString(raw?.level, 'invite level'),
    invitedBy: requireString(raw?.invitedBy, 'inviter'),
    createdAt: requireString(raw?.createdAt, 'invite date'),
    expiresAt: requireString(raw?.expiresAt, 'invite end'),
  };
}

/**
 * The boundary, the external users, the invites and the links of a sharing
 * answer. A boundary, when there is one, comes with its external users; the
 * invites and the links are required when the dialog offers them — an answer
 * without them is an error, never an empty list.
 */
export function sharingBeyondAccountsOf(
  sharing: Record<string, any>,
  wanted: { invites: boolean; links: boolean },
): SharingBeyondAccounts {
  let boundary: SharingBoundary | null = null;
  let externalUserUids: string[] = [];
  if (sharing.boundary !== undefined && sharing.boundary !== null) {
    const raw = sharing.boundary;
    if (!BOUNDARY_KINDS.has(raw?.kind)) {
      throw new Error('The sharing answer has a boundary of no known kind.');
    }
    if (typeof raw?.externalAllowed !== 'boolean') {
      throw new Error(
        'The sharing answer does not say if outsiders are allowed.',
      );
    }
    boundary = {
      kind: raw.kind,
      uid: requireString(raw.uid, 'boundary uid'),
      name: requireString(raw.name, 'boundary name'),
      externalAllowed: raw.externalAllowed,
    };
    if (!Array.isArray(sharing.externalUserUids)) {
      throw new Error('The sharing answer does not list its external users.');
    }
    externalUserUids = sharing.externalUserUids.map((uid: unknown) =>
      requireString(uid, 'external user uid'),
    );
  }
  if (wanted.invites && !Array.isArray(sharing.invites)) {
    throw new Error('The sharing answer does not list its invites.');
  }
  if (wanted.links && !Array.isArray(sharing.links)) {
    throw new Error('The sharing answer does not list its links.');
  }
  return {
    boundary,
    externalUserUids,
    invites: wanted.invites ? sharing.invites.map(parseSharingInvite) : [],
    links: wanted.links ? sharing.links.map(parseSharingLink) : [],
  };
}

/**
 * The granted principals in two: the members (people inside the boundary,
 * teams, organizations, agents) and the external users (people outside it).
 */
export function splitAclEntries(
  entries: readonly ACLPrincipalEntry[],
  externalUserUids: Iterable<string>,
): { members: ACLPrincipalEntry[]; external: ACLPrincipalEntry[] } {
  const outside = new Set(
    Array.from(externalUserUids, uid => uid.toLowerCase()),
  );
  const members: ACLPrincipalEntry[] = [];
  const external: ACLPrincipalEntry[] = [];
  for (const entry of entries) {
    if (entry.kind === 'personal' && outside.has(entry.uid.toLowerCase())) {
      external.push(entry);
    } else {
      members.push(entry);
    }
  }
  return { members, external };
}

/** How long a new link opens for; `null` until it is revoked. */
export const LINK_EXPIRY_OPTIONS: readonly {
  days: number | null;
  label: string;
}[] = [
  { days: 1, label: '1 day' },
  { days: 7, label: '7 days' },
  { days: 30, label: '30 days' },
  { days: 90, label: '90 days' },
  { days: null, label: 'No end' },
];

/** When a link or an invite stops working, said for a person. */
export function expiryLabelOf(
  expiresAt: string | null,
  now: Date = new Date(),
): string {
  if (expiresAt === null) {
    return 'Opens until revoked';
  }
  const end = new Date(expiresAt);
  if (Number.isNaN(end.getTime())) {
    throw new Error(`Not a date: ${expiresAt}.`);
  }
  if (end.getTime() <= now.getTime()) {
    return 'Expired';
  }
  return `Until ${end.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })}`;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Whether an address can be invited: one `@`, a dotted domain, no spaces. */
export function isInvitableEmail(value: string): boolean {
  return EMAIL_PATTERN.test(value.trim());
}

/** Why the people outside cannot be shared with, or `null` when they can. */
export function outsideRefusalOf(
  boundary: SharingBoundary | null,
): string | null {
  if (!boundary || boundary.externalAllowed) {
    return null;
  }
  const where =
    boundary.kind === 'team'
      ? `The organization of ${boundary.name}`
      : boundary.name;
  return `${where} does not allow sharing outside the organization. An owner of the organization can allow it in its settings.`;
}

/** The detail a refused request says, or what it was meant to do. */
async function refusalOf(
  response: Response,
  fallback: string,
): Promise<string> {
  try {
    const payload = await response.json();
    return pickFirstString(payload?.detail, payload?.message) || fallback;
  } catch {
    return fallback;
  }
}

// ---------------------------------------------------------------------------
// Sections: one themed card each, so what each way of sharing does is seen.
// ---------------------------------------------------------------------------

type SharingSectionProps = {
  id: string;
  icon: React.ElementType;
  tone: 'accent' | 'attention' | 'done' | 'success';
  title: string;
  how: string;
  count?: number;
  action?: React.ReactNode;
  /** Why nothing can be added here now; the list stays, to be revoked. */
  refusal?: string | null;
  children: React.ReactNode;
};

function SharingSection({
  id,
  icon,
  tone,
  title,
  how,
  count,
  action,
  refusal,
  children,
}: SharingSectionProps): JSX.Element {
  const headingId = `sharing-section-${id}`;
  return (
    <Card
      as="section"
      aria-labelledby={headingId}
      data-sharing-section={id}
      border
      shadow="none"
      accent={`${tone}.emphasis`}
      display="grid"
      gap={2}
      px={3}
      py={3}
    >
      <Box display="flex" alignItems="flex-start" gap={2}>
        <Card.Icon
          icon={icon}
          size={32}
          color={`${tone}.fg`}
          bg={`${tone}.subtle`}
          mb={0}
        />
        <Box display="grid" gap={1} flex={1} minWidth={0}>
          <Box display="flex" alignItems="center" gap={2} flexWrap="wrap">
            <Text
              as="h3"
              id={headingId}
              sx={{ fontSize: 2, fontWeight: 'semibold', m: 0 }}
            >
              {title}
            </Text>
            {count !== undefined && <CounterLabel>{count}</CounterLabel>}
          </Box>
          <Text sx={{ fontSize: 1, color: 'fg.muted' }}>{how}</Text>
        </Box>
        {action}
      </Box>
      {refusal && (
        <Card
          variant="attention"
          border
          shadow="none"
          px={3}
          py={2}
          display="flex"
          flexDirection="row"
          alignItems="flex-start"
          gap={2}
          data-sharing-refusal={id}
        >
          <ShieldLockIcon size={16} />
          <Text sx={{ fontSize: 1 }}>{refusal}</Text>
        </Card>
      )}
      {children}
    </Card>
  );
}

/** A list inside a section, or what it would hold. */
function SectionList({
  empty,
  children,
}: {
  empty: string;
  children: React.ReactNode[];
}): JSX.Element {
  return (
    <Card
      display="block"
      maxHeight="240px"
      overflowY="auto"
      border
      shadow="none"
      variant="subtle"
    >
      {children.length === 0 ? (
        <Box px={3} py={2}>
          <Text sx={{ fontSize: 1, color: 'fg.muted' }}>{empty}</Text>
        </Box>
      ) : (
        <Box display="grid">{children}</Box>
      )}
    </Card>
  );
}

/** One row of a section's list: what, then what can be done to it. */
function SectionRow({
  children,
  ...rest
}: {
  children: React.ReactNode;
  [data: string]: unknown;
}): JSX.Element {
  return (
    <Box
      px={3}
      py={2}
      display="flex"
      alignItems="center"
      justifyContent="space-between"
      gap={2}
      flexWrap="wrap"
      borderTopWidth={1}
      borderTopStyle="solid"
      borderColor="border.subtle"
      sx={{ '&:first-of-type': { borderTop: 'none' } }}
      {...rest}
    >
      {children}
    </Box>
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
  allowInvites = false,
  allowLinks = false,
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
  const [externalLevel, setExternalLevel] =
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
  // A change the service refused (an outsider where the organization keeps
  // to itself, say): said on the page, and the form is back where it was.
  const [saveRefusal, setSaveRefusal] = useState<string | null>(null);

  // Beyond accounts.
  const [boundary, setBoundary] = useState<SharingBoundary | null>(null);
  const [externalUserUids, setExternalUserUids] = useState<string[]>([]);
  // What the resource inherits from its space: shown, never edited here.
  const [inherited, setInherited] = useState<SharingInherited[]>([]);
  // People picked in *External users*, shown there until the service says.
  const [pickedOutsideUids, setPickedOutsideUids] = useState<string[]>([]);
  const [invites, setInvites] = useState<SharingInvite[]>([]);
  const [links, setLinks] = useState<SharingLink[]>([]);
  const [searchScope, setSearchScope] = useState<'members' | 'external'>(
    'members',
  );
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteLevel, setInviteLevel] = useState<string>('view');
  const [inviteBusy, setInviteBusy] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [linkExpiryDays, setLinkExpiryDays] = useState<number | null>(30);
  const [linkBusy, setLinkBusy] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [copiedLinkId, setCopiedLinkId] = useState<string | null>(null);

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
  // What the service last agreed to: the form returns to it on a refusal.
  const lastConfirmedRef = useRef<{
    access: AccessByLevel;
    public: boolean;
  } | null>(null);
  const wantedRef = useRef({ invites: allowInvites, links: allowLinks });
  wantedRef.current = { invites: allowInvites, links: allowLinks };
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
  // *External users* looks for people only: a team or an organization is
  // shared with in *Members*.
  const searchKinds = useMemo<readonly PrincipalKind[]>(
    () =>
      searchScope === 'external'
        ? principalKinds.filter(kind => kind === 'personal')
        : principalKinds,
    [principalKinds, searchScope],
  );
  const searchKindsKey = useMemo(
    () => [...searchKinds].sort().join('|'),
    [searchKinds],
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

  /**
   * A sharing answer, taken as the form's state: the shares, public, the
   * boundary and who is outside it, the invites and the links. What it
   * says is what was saved, so nothing is sent back.
   */
  const applySharing = useCallback((sharing: Record<string, any>) => {
    const beyond = sharingBeyondAccountsOf(sharing, wantedRef.current);
    const hydrated = hydrateAccessFromSharing(sharing, levelsRef.current);
    const hydratedPublic = allowPublicRef.current
      ? isPublicSharing(sharing)
      : false;
    setAccess(hydrated);
    setIsPublic(hydratedPublic);
    setBoundary(beyond.boundary);
    setExternalUserUids(beyond.externalUserUids);
    setInherited(sharingInheritedOf(sharing));
    setPickedOutsideUids([]);
    setInvites(beyond.invites);
    setLinks(beyond.links);
    lastConfirmedRef.current = { access: hydrated, public: hydratedPublic };
    lastSavedSharingRef.current = JSON.stringify({
      access: hydrated,
      public: hydratedPublic,
    });
    hasHydratedSharingRef.current = true;
  }, []);

  // ----- Reset on close / load on open -----
  useEffect(() => {
    if (isOpen) {
      setSelectedAccessLevel(defaultAccessLevel);
      setExternalLevel(defaultAccessLevel);
      setInviteLevel(
        INVITE_LEVELS.includes(defaultAccessLevel)
          ? defaultAccessLevel
          : 'view',
      );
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
      lastConfirmedRef.current = null;
      setSaveRefusal(null);
      setBoundary(null);
      setExternalUserUids([]);
      setInherited([]);
      setPickedOutsideUids([]);
      setInvites([]);
      setLinks([]);
      setSearchScope('members');
      setInviteEmail('');
      setInviteError(null);
      setLinkError(null);
      setCopiedLinkId(null);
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

        if (!canManageSharing(payload?.sharing)) {
          // The caller may open it, not share it: said, and nothing to edit.
          if (!cancelled) {
            setSharingAccessMessage(SHARING_NOT_MANAGED);
            setIsSharingAccessConfirmed(true);
            setAccess(emptyAccessByLevel(levels));
            setOwnerPrincipals([]);
          }
          return;
        }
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

        const sharing = (payload?.sharing || {}) as Record<string, any>;
        const owners = extractOwnerPrincipals(payload);
        applySharing(sharing);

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
    applySharing,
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
              principalTypes: iamPrincipalTypesOf(searchKinds),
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
        ].filter(result => searchKinds.includes(result.kind));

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
    searchKindsKey,
    searchKinds,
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
        setSaveRefusal(null);
        if (transport) {
          await transport.save(body);
          lastConfirmedRef.current = { access: snapshot, public: publicAccess };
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
          // Not being allowed to share at all locks the form; a refusal of
          // this one change (an outsider where the organization keeps to
          // itself, an unknown user) is said, and the change undone below.
          if (isSharingAuthorizationMessage(message)) {
            setSharingAccessMessage(message);
            return;
          }
          throw new Error(message);
        }
        lastConfirmedRef.current = { access: snapshot, public: publicAccess };
        // Who is outside the boundary is the service's to say: the people
        // just added take their section from its answer.
        if (payload?.sharing?.boundary) {
          const beyond = sharingBeyondAccountsOf(payload.sharing, {
            invites: false,
            links: false,
          });
          setBoundary(beyond.boundary);
          setExternalUserUids(beyond.externalUserUids);
          setPickedOutsideUids([]);
        }
        enqueueToastRef.current(`${resourceLabel} sharing updated.`, {
          variant: 'success',
        });
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : `Unable to update ${resourceLabel.toLowerCase()} sharing.`;
        setSaveRefusal(message);
        enqueueToastRef.current(message, { variant: 'error' });
        // Back to what the service last agreed to: the form never shows a
        // share that is not there.
        const confirmed = lastConfirmedRef.current;
        if (confirmed) {
          lastSavedSharingRef.current = JSON.stringify(confirmed);
          setAccess(confirmed.access);
          setIsPublic(confirmed.public);
          setPickedOutsideUids([]);
        }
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
    (kind: PrincipalKind, uid: string, level: string = selectedAccessLevel) => {
      if (!principalKindsSet.has(kind)) {
        return;
      }
      setAccess(prev => withPrincipalAdded(prev, level, kind, uid));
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
      addPrincipal(
        result.kind,
        result.uid,
        searchScope === 'external' ? externalLevel : selectedAccessLevel,
      );
      if (searchScope === 'external' && result.kind === 'personal') {
        setPickedOutsideUids(previous =>
          previous.includes(result.uid) ? previous : [...previous, result.uid],
        );
      }
      setSearchQuery('');
      setIsSearchOverlayOpen(false);
      setSearchResults([]);
    },
    [addPrincipal, searchScope, externalLevel, selectedAccessLevel],
  );

  // ----- Beyond accounts: invites and links -----
  const authorized = useCallback(
    (init: RequestInit = {}): RequestInit => ({
      ...init,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
    }),
    [token],
  );

  /** The sharing as the service has it now: after an invite granted a share. */
  const refreshSharing = useCallback(async () => {
    const response = await fetch(requestUrl!, authorized({ method: 'GET' }));
    if (!response.ok) {
      throw new Error(
        await refusalOf(response, 'The sharing could not be read again.'),
      );
    }
    const payload = await response.json();
    applySharing((payload?.sharing || {}) as Record<string, any>);
  }, [requestUrl, authorized, applySharing]);

  const sendInvite = useCallback(
    async (email: string, level: string) => {
      setInviteBusy(email);
      setInviteError(null);
      try {
        const response = await fetch(
          `${requestUrl}/invites`,
          authorized({
            method: 'POST',
            body: JSON.stringify({ email, level }),
          }),
        );
        if (!response.ok) {
          throw new Error(
            await refusalOf(
              response,
              `The invitation to ${email} was not sent.`,
            ),
          );
        }
        const payload = await response.json();
        if (response.status === 200 && payload?.granted) {
          enqueueToastRef.current(
            `${email} already has an account: shared with them directly.`,
            { variant: 'success' },
          );
          await refreshSharing();
        } else {
          const invite = parseSharingInvite(payload?.invite);
          setInvites(previous => [
            ...previous.filter(one => one.email !== invite.email),
            invite,
          ]);
          enqueueToastRef.current(`Invitation sent to ${email}.`, {
            variant: 'success',
          });
        }
        setInviteEmail(previous =>
          previous.trim().toLowerCase() === email.toLowerCase() ? '' : previous,
        );
      } catch (error) {
        setInviteError(
          error instanceof Error
            ? error.message
            : `The invitation to ${email} was not sent.`,
        );
      } finally {
        setInviteBusy(null);
      }
    },
    [requestUrl, authorized, refreshSharing],
  );

  const revokeInvite = useCallback(
    async (email: string) => {
      setInviteBusy(email);
      setInviteError(null);
      try {
        const response = await fetch(
          `${requestUrl}/invites/${encodeURIComponent(email)}`,
          authorized({ method: 'DELETE' }),
        );
        if (!response.ok) {
          throw new Error(
            await refusalOf(
              response,
              `The invite of ${email} was not revoked.`,
            ),
          );
        }
        setInvites(previous => previous.filter(one => one.email !== email));
        enqueueToastRef.current(`The invite of ${email} is revoked.`, {
          variant: 'success',
        });
      } catch (error) {
        setInviteError(
          error instanceof Error
            ? error.message
            : `The invite of ${email} was not revoked.`,
        );
      } finally {
        setInviteBusy(null);
      }
    },
    [requestUrl, authorized],
  );

  const createLink = useCallback(async () => {
    setLinkBusy('new');
    setLinkError(null);
    try {
      const response = await fetch(
        `${requestUrl}/links`,
        authorized({
          method: 'POST',
          body: JSON.stringify({ expiresInDays: linkExpiryDays }),
        }),
      );
      if (!response.ok) {
        throw new Error(
          await refusalOf(response, 'The link could not be made.'),
        );
      }
      const link = parseSharingLink(await response.json());
      setLinks(previous => [...previous, link]);
      enqueueToastRef.current('A view-only link is made.', {
        variant: 'success',
      });
    } catch (error) {
      setLinkError(
        error instanceof Error ? error.message : 'The link could not be made.',
      );
    } finally {
      setLinkBusy(null);
    }
  }, [requestUrl, authorized, linkExpiryDays]);

  const revokeLink = useCallback(
    async (id: string) => {
      setLinkBusy(id);
      setLinkError(null);
      try {
        const response = await fetch(
          `${requestUrl}/links/${encodeURIComponent(id)}`,
          authorized({ method: 'DELETE' }),
        );
        if (!response.ok) {
          throw new Error(
            await refusalOf(response, 'The link could not be revoked.'),
          );
        }
        setLinks(previous => previous.filter(link => link.id !== id));
        enqueueToastRef.current(
          'The link is revoked: it opens nothing any more.',
          { variant: 'success' },
        );
      } catch (error) {
        setLinkError(
          error instanceof Error
            ? error.message
            : 'The link could not be revoked.',
        );
      } finally {
        setLinkBusy(null);
      }
    },
    [requestUrl, authorized],
  );

  const copyLink = useCallback(async (link: SharingLink) => {
    try {
      await navigator.clipboard.writeText(link.url);
      setCopiedLinkId(link.id);
      enqueueToastRef.current('Link copied.', { variant: 'success' });
    } catch {
      setLinkError('The link could not be copied: select it and copy it.');
    }
  }, []);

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

  if ((allowInvites || allowLinks) && transport) {
    throw new Error(
      'Invites and links are sent to the sharing address: give requestUrl, not a transport.',
    );
  }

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
      // A themed card, clicked to add: the theme's corners and hairline
      // (rounder on Metal), never a border of its own.
      <Card
        key={principalKey(principal.kind, principal.uid)}
        as="button"
        type="button"
        onClick={() => {
          if (!alreadyAdded && !isSaving && !isReadOnly) {
            addPrincipal(principal.kind, principal.uid);
          }
        }}
        border
        shadow="none"
        interactive={!(alreadyAdded || isSaving || isReadOnly)}
        disabled={alreadyAdded || isSaving || isReadOnly}
        aria-disabled={alreadyAdded || isSaving || isReadOnly || undefined}
        display="flex"
        flexDirection="row"
        textAlign="left"
        alignItems="center"
        justifyContent="space-between"
        gap={2}
        px={2}
        py={2}
        width="100%"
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
      </Card>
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

  const outsideRefusal = outsideRefusalOf(boundary);
  const hasOutside = Boolean(boundary && boundary.kind !== 'personal');
  const outsideUids = [...externalUserUids, ...pickedOutsideUids];
  const { members: memberEntries, external: externalEntries } = splitAclEntries(
    aclEntries,
    hasOutside ? outsideUids : [],
  );
  const inviteLevels = levels.filter(({ level }) =>
    INVITE_LEVELS.includes(level),
  );
  const offersLinkSection = allowLinks || allowPublic;
  const trimmedInviteEmail = inviteEmail.trim();
  const canSendInvite =
    isInvitableEmail(trimmedInviteEmail) && !inviteBusy && !outsideRefusal;

  /**
   * The level a section grants what it adds at. The anchor is the menu's
   * direct child: an ActionMenu finds its anchor among its children only.
   */
  const renderLevelMenu = (
    value: string,
    onChange: (level: string) => void,
    options: readonly AccessLevelOption[],
    label: string,
    attributes: Record<string, string> = {},
    disabled = false,
  ): JSX.Element => (
    <ActionMenu>
      <ActionMenu.Anchor>
        <Button
          variant="default"
          size="small"
          leadingVisual={KeyIcon}
          trailingVisual={ChevronDownIcon}
          disabled={isSaving || isReadOnly || disabled}
          aria-label={`${label}: ${levelLabels[value] || value}`}
          {...attributes}
        >
          {levelLabels[value] || value}
        </Button>
      </ActionMenu.Anchor>
      <ActionMenu.Overlay width="small">
        <ActionList selectionVariant="single">
          {options.map(option => (
            <ActionList.Item
              key={option.level}
              selected={value === option.level}
              onSelect={() => onChange(option.level)}
            >
              {option.label}
            </ActionList.Item>
          ))}
        </ActionList>
      </ActionMenu.Overlay>
    </ActionMenu>
  );

  /** A search field, the one under which the results open. */
  const renderSearch = (
    scope: 'members' | 'external',
    placeholder: string,
    label: string,
  ): JSX.Element => {
    const active = searchScope === scope;
    return (
      <Box position="relative" ref={active ? searchContainerRef : undefined}>
        <TextInput
          ref={active ? searchInputRef : undefined}
          block
          leadingVisual={scope === 'external' ? PersonIcon : PeopleIcon}
          value={active ? searchQuery : ''}
          onChange={e => {
            const next = e.target.value;
            if (!active) {
              setSearchScope(scope);
              setSearchResults([]);
            }
            setSearchQuery(next);
            setIsSearchOverlayOpen(next.trim().length > 0);
          }}
          onFocus={() => {
            if (!active) {
              setSearchScope(scope);
              setSearchQuery('');
              setSearchResults([]);
              return;
            }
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
          placeholder={placeholder}
          aria-label={label}
          disabled={isSaving}
        />
        {active && canShowSearchResults && (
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
                <Text sx={{ fontSize: 1, color: 'fg.muted' }}>Searching…</Text>
              </Box>
            ) : searchResults.length === 0 ? (
              <Box px={3} py={2}>
                <Text sx={{ fontSize: 1, color: 'fg.muted' }}>
                  {scope === 'external'
                    ? 'Nobody found. Someone without an account is invited by email below.'
                    : 'No principals found.'}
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
                            principalCache[principalKey('personal', result.uid)]
                              ?.origin ||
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
    );
  };

  /** A granted principal: who, an *External* label when outside, its level, remove. */
  const renderAclRow = (entry: ACLPrincipalEntry, outside: boolean) => (
    <SectionRow
      key={principalKey(entry.kind, entry.uid)}
      data-sharing-principal={`${entry.kind}:${entry.uid}`}
    >
      <Box display="inline-flex" alignItems="center" gap={2} minWidth={0}>
        <AccessPrincipalRow
          entry={entry}
          cache={principalCache}
          showAvatarSkeleton={
            entry.kind === 'personal' && Boolean(hydratingUserUids[entry.uid])
          }
          isPlatformAdmin={isPlatformAdmin}
        />
        {outside && (
          <Label size="small" variant="attention">
            External
          </Label>
        )}
      </Box>
      <Box display="inline-flex" alignItems="center" gap={1}>
        {/* Each grant's access is changed where it is listed: the
            principal then holds the chosen level alone. */}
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
                    entry.levels.length === 1 && entry.levels[0] === level
                  }
                  onSelect={() =>
                    changePrincipalLevel(entry.kind, entry.uid, level)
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
          leadingVisual={TrashIcon}
          onClick={() => removePrincipal(entry.kind, entry.uid)}
          disabled={isSaving}
        >
          Remove
        </Button>
      </Box>
    </SectionRow>
  );

  const membersTitle =
    boundary && boundary.kind !== 'personal'
      ? `Members of ${boundary.name}`
      : 'People, teams and organizations';
  const membersHow =
    boundary?.kind === 'organization'
      ? `People of ${boundary.name}, its teams and the organization as a whole. They open it with their account.`
      : boundary?.kind === 'team'
        ? `People of ${boundary.name} and of its organization. They open it with their account.`
        : 'People, teams and organizations with an account. They open it with their account.';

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
      {saveRefusal && (
        <Card
          role="alert"
          data-sharing-save-refusal
          px={3}
          py={3}
          border
          shadow="none"
          variant="danger"
          display="grid"
          gap={1}
        >
          <Text sx={{ fontWeight: 600 }}>
            That change was not saved, and is undone
          </Text>
          <Text sx={{ color: 'fg.muted' }}>{saveRefusal}</Text>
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
        {/* What is shared, and whose it is. */}
        <Card
          px={3}
          py={2}
          border
          shadow="none"
          variant="subtle"
          display="flex"
          flexDirection="row"
          alignItems="center"
          justifyContent="space-between"
          gap={2}
          flexWrap="wrap"
        >
          <Box display="grid" gap={1} minWidth={0}>
            <Text sx={{ fontSize: 1, color: 'fg.muted' }}>
              Share {resourceName || `this ${resourceLabel.toLowerCase()}`}:
              each box below is one way to reach it.
            </Text>
            <Box
              display="inline-flex"
              alignItems="center"
              gap={2}
              flexWrap="wrap"
            >
              <Text sx={{ fontSize: 0, color: 'fg.muted' }}>Owner</Text>
              {ownerPrincipals.length > 0 ? (
                ownerPrincipals.map(ownerPrincipal => (
                  <OwnerPrincipalRow
                    key={principalKey(ownerPrincipal.kind, ownerPrincipal.uid)}
                    ownerPrincipal={ownerPrincipal}
                    cache={principalCache}
                    showAvatarSkeleton={
                      ownerPrincipal.kind === 'personal' &&
                      Boolean(hydratingUserUids[ownerPrincipal.uid])
                    }
                    isPlatformAdmin={isPlatformAdmin}
                  />
                ))
              ) : (
                <Text sx={{ fontSize: 1, color: 'fg.muted' }}>
                  Owner information is not available.
                </Text>
              )}
            </Box>
          </Box>
          {boundary && boundary.kind !== 'personal' && (
            <Label
              variant={boundary.externalAllowed ? 'secondary' : 'attention'}
              data-sharing-boundary={boundary.kind}
            >
              {boundary.kind === 'team' ? 'Team' : 'Organization'}:{' '}
              {boundary.name}
              {boundary.externalAllowed ? '' : ' · members only'}
            </Label>
          )}
        </Card>

        {/* What its space gives: read-only, changed on the space. */}
        {inherited.length > 0 && (
          <Card
            display="block"
            border
            shadow="none"
            variant="subtle"
            data-sharing-inherited
          >
            {inherited.map(entry => (
              <SectionRow
                key={entry.uid}
                data-sharing-inherited-row={entry.uid}
              >
                <Box display="flex" alignItems="center" gap={2} minWidth={0}>
                  <Box color="fg.muted" display="inline-flex">
                    <PeopleIcon size={16} />
                  </Box>
                  <Box display="grid" minWidth={0}>
                    <Text sx={{ fontSize: 1, fontWeight: 'semibold' }}>
                      {inheritedLabelOf(entry)}
                    </Text>
                    <Text sx={{ fontSize: 0, color: 'fg.muted' }}>
                      They open this {resourceLabel.toLowerCase()} with the role
                      they have on the space. Change it on the space.
                    </Text>
                  </Box>
                </Box>
                <Label variant="secondary">From the space</Label>
              </SectionRow>
            ))}
          </Card>
        )}

        {/* 1. Members: inside the boundary. */}
        <SharingSection
          id="members"
          icon={PeopleIcon}
          tone="accent"
          title={membersTitle}
          how={membersHow}
          count={memberEntries.length}
          action={renderLevelMenu(
            selectedAccessLevel,
            setSelectedAccessLevel,
            levels,
            'Members get',
            { 'data-sharing-access-level': selectedAccessLevel },
          )}
        >
          <SectionList empty="Nobody yet: only the owner.">
            {memberEntries.map(entry => renderAclRow(entry, false))}
          </SectionList>
          {renderSearch(
            'members',
            'Search by handle, name, or email',
            'Search principals',
          )}
          <Box>
            <Button
              variant="invisible"
              size="small"
              leadingVisual={isExpanded ? ChevronUpIcon : ChevronDownIcon}
              onClick={() => setIsExpanded(previous => !previous)}
              aria-label={
                isExpanded ? 'Shrink sharing details' : 'Expand sharing details'
              }
            >
              {isExpanded
                ? 'Hide suggestions'
                : 'Suggest people, teams and organizations'}
            </Button>
          </Box>
          {isExpanded && (
            <Box display="grid" gap={2}>
              {isLoadingShareable && (
                <Box display="inline-flex" alignItems="center" gap={1}>
                  <Spinner size="small" />
                  <Text sx={{ fontSize: 0, color: 'fg.muted' }}>Loading…</Text>
                </Box>
              )}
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
                <>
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
                </>
              )}
            </Box>
          )}
        </SharingSection>

        {/* 2. External users: an account, outside the boundary. */}
        {hasOutside && boundary && (
          <SharingSection
            id="external"
            icon={PersonIcon}
            tone="attention"
            title="External users"
            how={`People with an account who are not members of ${boundary.name}. They see what is shared with them here, nothing else of ${boundary.name}.`}
            count={externalEntries.length}
            refusal={outsideRefusal}
            action={
              outsideRefusal
                ? undefined
                : renderLevelMenu(
                    externalLevel,
                    setExternalLevel,
                    levels,
                    'External users get',
                  )
            }
          >
            <SectionList empty="No external users.">
              {externalEntries.map(entry => renderAclRow(entry, true))}
            </SectionList>
            {!outsideRefusal &&
              renderSearch(
                'external',
                'Find a person by handle, name, or email',
                'Search external users',
              )}
          </SharingSection>
        )}

        {/* 3. People without an account: an email invite. */}
        {allowInvites && (
          <SharingSection
            id="invites"
            icon={MailIcon}
            tone="done"
            title="People without an account"
            how="Invite an email address: they get an email, and the access is theirs once they sign up with that address. An address that has an account already is shared with at once."
            count={invites.length}
            refusal={outsideRefusal}
          >
            {!outsideRefusal && (
              <Box
                as="form"
                display="flex"
                alignItems="center"
                gap={2}
                flexWrap="wrap"
                onSubmit={(event: React.FormEvent) => {
                  event.preventDefault();
                  if (canSendInvite) {
                    void sendInvite(trimmedInviteEmail, inviteLevel);
                  }
                }}
              >
                <Box flex={1} minWidth="220px">
                  <TextInput
                    block
                    type="email"
                    leadingVisual={MailIcon}
                    value={inviteEmail}
                    onChange={e => {
                      setInviteEmail(e.target.value);
                      setInviteError(null);
                    }}
                    placeholder="name@example.com"
                    aria-label="Email address to invite"
                    disabled={Boolean(inviteBusy)}
                  />
                </Box>
                {renderLevelMenu(
                  inviteLevel,
                  setInviteLevel,
                  inviteLevels,
                  'The invited person gets',
                )}
                <Button
                  type="submit"
                  variant="primary"
                  size="small"
                  leadingVisual={MailIcon}
                  disabled={!canSendInvite}
                  data-testid="sharing-send-invite"
                >
                  Send invite
                </Button>
              </Box>
            )}
            {inviteError && (
              <Card
                role="alert"
                variant="danger"
                border
                shadow="none"
                px={3}
                py={2}
              >
                <Text sx={{ fontSize: 1 }}>{inviteError}</Text>
              </Card>
            )}
            <SectionList empty="No pending invites.">
              {invites.map(invite => (
                <SectionRow
                  key={invite.email}
                  data-sharing-invite={invite.email}
                >
                  <Box
                    display="inline-flex"
                    alignItems="center"
                    gap={2}
                    minWidth={0}
                    flexWrap="wrap"
                  >
                    <MailIcon size={16} />
                    <Text sx={{ fontWeight: 'semibold' }}>{invite.email}</Text>
                    <Label size="small" variant="attention">
                      Pending
                    </Label>
                    <Label size="small" variant="secondary">
                      {levelLabels[invite.level] || invite.level}
                    </Label>
                    <Text sx={{ fontSize: 0, color: 'fg.muted' }}>
                      {expiryLabelOf(invite.expiresAt)}
                    </Text>
                  </Box>
                  <Box display="inline-flex" alignItems="center" gap={1}>
                    <Button
                      size="small"
                      variant="invisible"
                      leadingVisual={SyncIcon}
                      disabled={Boolean(inviteBusy) || Boolean(outsideRefusal)}
                      onClick={() =>
                        void sendInvite(invite.email, invite.level)
                      }
                      aria-label={`Send the invite to ${invite.email} again`}
                    >
                      Resend
                    </Button>
                    <Button
                      size="small"
                      variant="invisible"
                      leadingVisual={TrashIcon}
                      disabled={Boolean(inviteBusy)}
                      onClick={() => void revokeInvite(invite.email)}
                      aria-label={`Revoke the invite of ${invite.email}`}
                    >
                      Revoke
                    </Button>
                  </Box>
                </SectionRow>
              ))}
            </SectionList>
          </SharingSection>
        )}

        {/* 4. Link & public: no account at all. */}
        {offersLinkSection && (
          <SharingSection
            id="links"
            icon={allowLinks ? LinkIcon : GlobeIcon}
            tone="success"
            title={allowLinks ? 'Link & public' : 'Public'}
            how={
              allowLinks
                ? 'Anyone who has a link opens it read-only, without an account: never to change, run or share it. Revoke a link and it opens nothing any more.'
                : 'Who reaches it beyond the shares above.'
            }
            count={allowLinks ? links.length : undefined}
          >
            {allowPublic && (
              <Card
                display="block"
                px={3}
                py={2}
                data-sharing-general-access={isPublic ? 'public' : 'restricted'}
                border
                shadow="none"
                variant="subtle"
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
                        : 'The owner and the people, teams and organizations above.'}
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
                      {publicDescription ||
                        'Anyone, signed-out visitors included.'}
                      {aclEntries.length > 0
                        ? ' The shares above are kept, for when it is restricted again.'
                        : ''}
                    </FormControl.Caption>
                  </FormControl>
                </RadioGroup>
              </Card>
            )}
            {allowLinks && (
              <>
                <Box display="flex" alignItems="center" gap={2} flexWrap="wrap">
                  <Label size="large" variant="success">
                    View only
                  </Label>
                  <Text sx={{ fontSize: 1, color: 'fg.muted' }}>Opens for</Text>
                  <ActionMenu>
                    <ActionMenu.Anchor>
                      <Button
                        size="small"
                        trailingVisual={ChevronDownIcon}
                        disabled={Boolean(linkBusy)}
                        data-sharing-link-expiry={String(linkExpiryDays)}
                        aria-label="How long a new link opens for"
                      >
                        {LINK_EXPIRY_OPTIONS.find(
                          option => option.days === linkExpiryDays,
                        )?.label ?? `${linkExpiryDays} days`}
                      </Button>
                    </ActionMenu.Anchor>
                    <ActionMenu.Overlay width="small">
                      <ActionList selectionVariant="single">
                        {LINK_EXPIRY_OPTIONS.map(option => (
                          <ActionList.Item
                            key={String(option.days)}
                            selected={option.days === linkExpiryDays}
                            onSelect={() => setLinkExpiryDays(option.days)}
                          >
                            {option.label}
                          </ActionList.Item>
                        ))}
                      </ActionList>
                    </ActionMenu.Overlay>
                  </ActionMenu>
                  <Button
                    size="small"
                    variant="primary"
                    leadingVisual={LinkIcon}
                    disabled={Boolean(linkBusy)}
                    onClick={() => void createLink()}
                    data-testid="sharing-create-link"
                  >
                    Create link
                  </Button>
                </Box>
                {linkError && (
                  <Card
                    role="alert"
                    variant="danger"
                    border
                    shadow="none"
                    px={3}
                    py={2}
                  >
                    <Text sx={{ fontSize: 1 }}>{linkError}</Text>
                  </Card>
                )}
                <SectionList empty="No links.">
                  {links.map(link => (
                    <SectionRow key={link.id} data-sharing-link={link.id}>
                      <Box flex={1} minWidth="240px" display="grid" gap={1}>
                        <TextInput
                          block
                          readOnly
                          monospace
                          size="small"
                          value={link.url}
                          aria-label="View-only link"
                          onFocus={event => event.currentTarget.select()}
                        />
                        <Text sx={{ fontSize: 0, color: 'fg.muted' }}>
                          {expiryLabelOf(link.expiresAt)}
                        </Text>
                      </Box>
                      <Box display="inline-flex" alignItems="center" gap={1}>
                        <Button
                          size="small"
                          leadingVisual={
                            copiedLinkId === link.id ? CheckIcon : CopyIcon
                          }
                          onClick={() => void copyLink(link)}
                        >
                          {copiedLinkId === link.id ? 'Copied' : 'Copy'}
                        </Button>
                        <Button
                          size="small"
                          variant="invisible"
                          leadingVisual={TrashIcon}
                          disabled={Boolean(linkBusy)}
                          onClick={() => void revokeLink(link.id)}
                          aria-label="Revoke this link"
                        >
                          Revoke
                        </Button>
                      </Box>
                    </SectionRow>
                  ))}
                </SectionList>
              </>
            )}
          </SharingSection>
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
