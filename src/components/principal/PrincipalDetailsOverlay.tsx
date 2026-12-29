/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

import type { JSX } from 'react';
import { Box } from '@datalayer/primer-addons';
import { ActionMenu, Button, Label, Text, ThemeProvider } from '@primer/react';
import { useNavigate } from '../../hooks';
import { PrincipalAvatar } from './PrincipalAvatar';
import { displayHandleText } from '../display/DisplayHandle';

/** A service principal is the one a deployed LOOP application acts through (I-02). */
export type PrincipalKind = 'personal' | 'team' | 'organization' | 'service';

export type PrincipalDetailsOverlayProps = {
  kind: PrincipalKind;
  uid?: string;
  displayName: string;
  name?: string;
  description?: string;
  handle?: string;
  accountHandle?: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  origin?: string;
  avatarUrl?: string;
  /**
   * The chosen avatar, as it is kept: `emoji:…` (an agent's face is its
   * emoji) or `@datalayer/icons-react:…`.
   */
  avatar?: string;
  /** A person's one emoji, shown beside their name; empty when unset. */
  emoji?: string;
  /** Team-specific: parent organization display name. */
  organizationName?: string;
  /** Team-specific: number of members. */
  memberCount?: number;
  /** Team/organization visibility. */
  isPublic?: boolean;
  isAdmin?: boolean;
  /**
   * The widest the name may be, in pixels: a longer name is cut with an
   * ellipsis on one line, whole in its tooltip. Unset, it wraps as it needs.
   */
  nameMaxWidth?: number;
  /**
   * Show a route some other way than through the router of this subtree.
   *
   * The card is also shown inside the notebook and document editors, which
   * JupyterLab embeds under a `MemoryRouter` of their own — a router with none
   * of the application's routes behind it, where a `navigate` reaches nobody.
   * Those editors hand the route to the view that does have the routes; the
   * profile then renders there, navigated to rather than loaded, and the page
   * is never reloaded.
   *
   * Left out, the route is followed with `useNavigate`, which is what the web
   * application and the Datalayer view both want.
   */
  onNavigate?: (path: string) => void;
};

function normalize(value?: string): string {
  return (value || '').trim();
}

function normalizeOriginLabel(origin?: string): string {
  const normalized = normalize(origin);
  if (!normalized) {
    return 'Datalayer';
  }

  const lower = normalized.toLowerCase();
  if (lower === 'google') return 'Google';
  if (lower === 'github') return 'GitHub';
  if (lower === 'linkedin') return 'LinkedIn';
  if (lower === 'microsoft') return 'Microsoft';
  if (lower === 'datalayer') return 'Datalayer';

  const extPrefix = 'urn:dla:iam:ext::';
  if (lower.startsWith(extPrefix)) {
    const suffix = normalized.slice(extPrefix.length);
    const provider = (suffix.split(':')[0] || '').trim().toLowerCase();
    if (provider === 'google') return 'Google';
    if (provider === 'github') return 'GitHub';
    if (provider === 'linkedin') return 'LinkedIn';
    if (provider === 'microsoft') return 'Microsoft';
    if (provider) {
      return provider.charAt(0).toUpperCase() + provider.slice(1);
    }
  }

  return normalized;
}

export function buildPrincipalProfilePath({
  kind,
  uid,
  handle,
  accountHandle,
  isAdmin,
}: {
  kind: PrincipalKind;
  uid?: string;
  handle?: string;
  accountHandle?: string;
  isAdmin?: boolean;
}): string | null {
  const normalizedUid = normalize(uid);
  const normalizedHandle = normalize(handle);
  const normalizedAccountHandle = normalize(accountHandle);
  const safeHandle =
    normalizedHandle && normalizedHandle !== normalizedUid
      ? normalizedHandle
      : '';

  if (kind === 'personal') {
    if (isAdmin && normalizedUid) {
      return `/admin/management/iam/users/${normalizedUid}`;
    }
    if (safeHandle) {
      return `/${safeHandle}`;
    }
    return null;
  }

  // A service principal has no profile page of its own.
  if (kind === 'service') {
    return null;
  }

  if (kind === 'team') {
    if (normalizedAccountHandle && safeHandle) {
      return `/${normalizedAccountHandle}/team/${safeHandle}`;
    }
    if (safeHandle.includes('/')) {
      const [orgHandle, teamHandle] = safeHandle.split('/', 2);
      if (orgHandle && teamHandle) {
        return `/${orgHandle}/team/${teamHandle}`;
      }
    }
    if (safeHandle) {
      return `/datalayer/team/${safeHandle}`;
    }
    return null;
  }

  if (safeHandle) {
    return `/${safeHandle}`;
  }
  return null;
}

/**
 * The card of a principal, on its own — avatar, identity, and the buttons.
 *
 * The body every surface that shows a principal shares: the click overlay
 * anchored on a name ({@link PrincipalDetailsOverlay}) and the hover card
 * anchored on an avatar ({@link PrincipalHoverCard}) both render this, so
 * the two never drift.
 */
export function PrincipalDetailsCard({
  kind,
  uid,
  displayName,
  name,
  description,
  handle,
  accountHandle,
  firstName,
  lastName,
  email,
  origin,
  avatarUrl,
  avatar,
  emoji,
  organizationName,
  memberCount,
  isPublic,
  isAdmin = false,
  onNavigate,
}: PrincipalDetailsOverlayProps): JSX.Element {
  const navigate = useNavigate();

  // Where a profile or organization link goes: the router of this subtree,
  // unless the caller knows of one that can actually serve it — see
  // `onNavigate`. Either way it is a navigation, never a page load.
  const go = (path: string | null): void => {
    if (!path) {
      return;
    }
    if (onNavigate) {
      onNavigate(path);
    } else {
      navigate(path);
    }
  };

  const normalizedDisplayName =
    normalize(displayName) ||
    normalize(handle) ||
    normalize(uid) ||
    'Principal';
  const normalizedHandle = normalize(handle);
  const normalizedUid = normalize(uid);
  const normalizedName = normalize(name);
  const normalizedDescription = normalize(description);
  const normalizedOrigin = normalizeOriginLabel(origin);
  const normalizedEmoji = kind === 'personal' ? normalize(emoji) : '';
  const normalizedAccountHandle = normalize(accountHandle);
  const normalizedOrganizationName = normalize(organizationName);
  const resolvedHandle =
    normalizedHandle && normalizedHandle !== normalizedUid
      ? normalizedHandle
      : '';
  const targetPath = buildPrincipalProfilePath({
    kind,
    uid: normalizedUid,
    handle: resolvedHandle,
    accountHandle,
    isAdmin,
  });
  // For a team, extract the bare team handle (the last path segment) and the
  // parent organization handle so we can present them separately.
  const teamHandleOnly =
    kind === 'team' && resolvedHandle.includes('/')
      ? normalize(resolvedHandle.split('/').pop())
      : resolvedHandle;
  const teamOrganizationHandle =
    kind === 'team'
      ? normalizedAccountHandle ||
        (resolvedHandle.includes('/')
          ? normalize(resolvedHandle.split('/')[0])
          : '')
      : '';
  const organizationPath = teamOrganizationHandle
    ? `/${teamOrganizationHandle.replace(/^@+/, '')}`
    : '';

  return (
    <Box display="grid" gap={3} p={4} minWidth={420}>
      <Box display="flex" alignItems="center" gap={2}>
        <PrincipalAvatar
          kind={kind}
          avatarUrl={avatarUrl}
          avatar={avatar}
          alt={normalizedDisplayName}
          size={40}
          // The card sets the avatar on its own ground, the same colour
          // the avatar itself is on: without an edge of its own it has
          // no visible shape at all. Round, and ringed.
          square={false}
          ring
        />
        <Box display="grid" gap={0.5}>
          <Text sx={{ fontWeight: 'semibold' }}>
            {normalizedDisplayName}
            {normalizedEmoji ? (
              <Text
                as="span"
                aria-label={`Emoji ${normalizedEmoji}`}
                sx={{ ml: 1, fontWeight: 'normal' }}
              >
                {normalizedEmoji}
              </Text>
            ) : null}
          </Text>
          {kind === 'team' ? (
            teamHandleOnly ? (
              <Text sx={{ fontSize: 0, color: 'fg.muted' }}>
                {displayHandleText(teamHandleOnly)}
                {teamOrganizationHandle
                  ? ` · @${teamOrganizationHandle.replace(/^@+/, '')}`
                  : ''}
              </Text>
            ) : null
          ) : resolvedHandle ? (
            <Text sx={{ fontSize: 0, color: 'fg.muted' }}>
              {displayHandleText(resolvedHandle)}
            </Text>
          ) : null}
        </Box>
      </Box>
      <Box
        display="grid"
        gridTemplateColumns="110px 1fr"
        gap={1}
        alignItems="baseline"
      >
        <Text sx={{ fontSize: 0, color: 'fg.muted' }}>Kind</Text>
        <Text sx={{ fontSize: 1 }}>{kind}</Text>
        {resolvedHandle && kind !== 'team' ? (
          <>
            <Text sx={{ fontSize: 0, color: 'fg.muted' }}>Handle</Text>
            <Text sx={{ fontSize: 1 }}>
              {displayHandleText(resolvedHandle)}
            </Text>
          </>
        ) : null}
        {normalizedUid ? (
          <>
            <Text sx={{ fontSize: 0, color: 'fg.muted' }}>UID</Text>
            <Text sx={{ fontSize: 1 }}>{normalizedUid}</Text>
          </>
        ) : null}
        {kind === 'personal' ? (
          <>
            <Text sx={{ fontSize: 0, color: 'fg.muted' }}>First name</Text>
            <Text sx={{ fontSize: 1 }}>{firstName || 'N/A'}</Text>
            <Text sx={{ fontSize: 0, color: 'fg.muted' }}>Last name</Text>
            <Text sx={{ fontSize: 1 }}>{lastName || 'N/A'}</Text>
            <Text sx={{ fontSize: 0, color: 'fg.muted' }}>Emoji</Text>
            <Text sx={{ fontSize: 1 }}>{normalizedEmoji || 'N/A'}</Text>
            {email ? (
              <>
                <Text sx={{ fontSize: 0, color: 'fg.muted' }}>Email</Text>
                <Text sx={{ fontSize: 1 }}>{email}</Text>
              </>
            ) : null}
            <Text sx={{ fontSize: 0, color: 'fg.muted' }}>Origin</Text>
            <Label
              size="small"
              variant="secondary"
              title={normalizedOrigin}
              sx={{
                justifySelf: 'start',
                width: 'fit-content',
                maxWidth: '100%',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {normalizedOrigin}
            </Label>
          </>
        ) : (
          <>
            {kind === 'team' && teamHandleOnly ? (
              <>
                <Text sx={{ fontSize: 0, color: 'fg.muted' }}>Handle</Text>
                <Text sx={{ fontSize: 1 }}>
                  {displayHandleText(teamHandleOnly)}
                </Text>
              </>
            ) : null}
            {kind === 'team' && teamOrganizationHandle ? (
              <>
                <Text sx={{ fontSize: 0, color: 'fg.muted' }}>
                  Organization
                </Text>
                <Text sx={{ fontSize: 1 }}>
                  {normalizedOrganizationName
                    ? `${normalizedOrganizationName} (${displayHandleText(
                        teamOrganizationHandle,
                      )})`
                    : displayHandleText(teamOrganizationHandle)}
                </Text>
              </>
            ) : null}
            <Text sx={{ fontSize: 0, color: 'fg.muted' }}>Name</Text>
            <Text sx={{ fontSize: 1 }}>
              {normalizedName || normalizedDisplayName}
            </Text>
            <Text sx={{ fontSize: 0, color: 'fg.muted' }}>Description</Text>
            <Text sx={{ fontSize: 1 }}>{normalizedDescription || 'N/A'}</Text>
            {kind === 'team' && typeof memberCount === 'number' ? (
              <>
                <Text sx={{ fontSize: 0, color: 'fg.muted' }}>Members</Text>
                <Text sx={{ fontSize: 1 }}>
                  {memberCount} {memberCount === 1 ? 'member' : 'members'}
                </Text>
              </>
            ) : null}
            {typeof isPublic === 'boolean' ? (
              <>
                <Text sx={{ fontSize: 0, color: 'fg.muted' }}>Visibility</Text>
                <Label
                  size="small"
                  variant={isPublic ? 'success' : 'secondary'}
                  sx={{ justifySelf: 'start', width: 'fit-content' }}
                >
                  {isPublic ? 'Public' : 'Private'}
                </Label>
              </>
            ) : null}
            <Text sx={{ fontSize: 0, color: 'fg.muted' }}>Origin</Text>
            <Label
              size="small"
              variant="secondary"
              title={normalizedOrigin}
              sx={{
                justifySelf: 'start',
                width: 'fit-content',
                maxWidth: '100%',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {normalizedOrigin}
            </Label>
          </>
        )}
      </Box>
      <Box display="flex" justifyContent="flex-end" gap={2}>
        {kind === 'team' && organizationPath ? (
          <Button
            size="small"
            variant="invisible"
            onClick={() => go(organizationPath)}
          >
            View Organization
          </Button>
        ) : null}
        <Button
          size="small"
          onClick={() => go(targetPath)}
          disabled={!targetPath}
        >
          View Profile
        </Button>
      </Box>
    </Box>
  );
}

/**
 * A principal's details, shown from a click on their name.
 *
 * The name is the anchor; clicking it opens the shared
 * {@link PrincipalDetailsCard}.
 */
export function PrincipalDetailsOverlay(
  props: PrincipalDetailsOverlayProps,
): JSX.Element {
  const normalizedDisplayName =
    normalize(props.displayName) ||
    normalize(props.handle) ||
    normalize(props.uid) ||
    'Principal';
  return (
    <ThemeProvider>
      <ActionMenu>
        <ActionMenu.Anchor>
          <Box
            as="button"
            type="button"
            fontWeight="semibold"
            color="accent.fg"
            textDecoration="underline"
            background="transparent"
            border={0}
            padding={0}
            margin={0}
            cursor="pointer"
            hover={{ textDecoration: 'underline' }}
            title={props.nameMaxWidth ? normalizedDisplayName : undefined}
            sx={
              props.nameMaxWidth
                ? {
                    maxWidth: props.nameMaxWidth,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    textAlign: 'left',
                  }
                : undefined
            }
          >
            {normalizedDisplayName}
          </Box>
        </ActionMenu.Anchor>
        <ActionMenu.Overlay width="large">
          <PrincipalDetailsCard {...props} />
        </ActionMenu.Overlay>
      </ActionMenu>
    </ThemeProvider>
  );
}

export default PrincipalDetailsOverlay;
