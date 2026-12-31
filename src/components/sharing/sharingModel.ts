/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * What a sharing answer says, and how the share panel reads and changes it:
 * the levels, who holds them, what a space gives, the invites and the links.
 * No React here: every function is a pure reading of the service's answer.
 *
 * @module components/sharing/sharingModel
 */

export type ItemAccessLevel = 'view' | 'update' | 'execute';
/**
 * Who a resource can be shared with. `agent` is a service agent: sharing with
 * one grants that agent alone — the grant is matched on the agent's own uid,
 * never on the people who can act through it — so it is a principal in its own
 * right rather than a shorthand for its organization.
 */
export type PrincipalKind = 'personal' | 'team' | 'organization' | 'agent';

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

export type SharingLevelPayload = {
  userUids?: string[];
  teamUids?: string[];
  organizationUids?: string[];
  agentUids?: string[];
};

export type SharingPayload = {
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

// ---------------------------------------------------------------------------
// The panel's own types.
// ---------------------------------------------------------------------------

export type AccessByLevel = Record<
  string,
  {
    userUids: string[];
    teamUids: string[];
    organizationUids: string[];
    agentUids: string[];
  }
>;

export type ACLPrincipalEntry = {
  kind: PrincipalKind;
  uid: string;
  levels: string[];
};

export type OwnerPrincipal = {
  kind: PrincipalKind;
  uid: string;
  handle: string;
  displayName: string;
  avatarUrl?: string;
  origin?: string;
  accountHandle?: string;
};

export type ShareablePrincipal = {
  kind: PrincipalKind;
  uid: string;
  handle: string;
  name?: string | null;
  email?: string | null;
  avatarUrl?: string | null;
  organizationUid?: string | null;
  organizationHandle?: string | null;
};

export type PrincipalSearchItem = {
  kind: PrincipalKind;
  uid: string;
  handle: string;
  displayName: string;
  avatarUrl?: string;
  origin?: string;
  accountHandle?: string;
};

export type PrincipalCacheEntry = {
  displayName?: string;
  avatarUrl?: string;
  origin?: string;
  handle?: string;
  accountHandle?: string;
};

export type PrincipalCache = Record<string, PrincipalCacheEntry>;

// ---------------------------------------------------------------------------
// Constants.
// ---------------------------------------------------------------------------

export const DEFAULT_ACCESS_LEVELS: readonly AccessLevelOption[] = [
  { level: 'view', label: 'Can view' },
  { level: 'update', label: 'Can edit' },
  { level: 'execute', label: 'Can run' },
];
/** The levels an invite grants: Spacer's own. */
export const INVITE_LEVELS: readonly string[] = ['view', 'update', 'execute'];
export const DEFAULT_PRINCIPAL_KINDS: readonly PrincipalKind[] = [
  'personal',
  'team',
  'organization',
  'agent',
];

// ---------------------------------------------------------------------------
// String / payload helpers.
// ---------------------------------------------------------------------------

export function pickFirstString(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
  }
  return '';
}

export function normalizePrincipalKind(kindRaw?: string): PrincipalKind {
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

export function normalizeUserOrigin(originRaw?: string): string | undefined {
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

export function ensurePrincipalDisplayName(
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

export function formatPrincipalHandle(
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

export function isSharingAuthorizationMessage(message?: string): boolean {
  const normalized = (message || '').trim().toLowerCase();
  return normalized.includes('not authorized');
}

export function principalKey(kind: PrincipalKind, uid: string): string {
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

export function emptyAccessByLevel(
  levels: readonly AccessLevelOption[],
): AccessByLevel {
  return Object.fromEntries(
    levels.map(({ level }) => [
      level,
      { userUids: [], teamUids: [], organizationUids: [], agentUids: [] },
    ]),
  );
}

export function bucketFor(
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

export function hasPrincipal(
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

export function withPrincipalAdded(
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

export function withPrincipalRemoved(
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
  'Only its creator and the managers of its space can change who has access.';

/** How a row of inherited access reads. */
export function inheritedLabelOf(inherited: SharingInherited): string {
  return `Everyone in ${inherited.name || 'its space'}`;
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
    // The view model keeps an `id` of its own, fed from the link's uid.
    id: requireString(raw?.uid, 'link uid'),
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
    return 'Until it is turned off';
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

/**
 * Whether an address can be invited: one `@`, a dotted domain, no spaces.
 *
 * Read in one pass, without a pattern: what a person types is read in a time
 * that grows with its length and no faster.
 */
export function isInvitableEmail(value: string): boolean {
  const address = value.trim();
  const at = address.indexOf('@');
  if (at < 1 || at !== address.lastIndexOf('@') || /\s/.test(address)) {
    return false;
  }
  // A dot of the domain with a character on each side of it.
  return address
    .slice(at + 1)
    .slice(1, -1)
    .includes('.');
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
export async function refusalOf(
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
// Exposure: how far a resource is shared, in a few words.
// ---------------------------------------------------------------------------

/**
 * How far a resource is shared, as the panel last read or saved it. Given to
 * whoever opened the panel, so a Share button can say it without asking the
 * service again.
 */
export type SharingExposure = {
  /** Whether the person may change who has access. */
  canManage: boolean;
  /** The people, teams, organizations, agents and pending invites named on it. */
  shares: number;
  /** A link opens it without an account. */
  link: boolean;
  /** Anyone opens it, signed-out visitors included. */
  public: boolean;
  /** It is in a space whose people open it too. */
  inherited: boolean;
};
