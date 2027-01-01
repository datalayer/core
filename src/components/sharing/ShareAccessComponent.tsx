/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * The share panel of a resource, as a dialog or inside a page.
 *
 * It answers three questions, in this order:
 *
 * 1. **How to add someone** — one field: a name, a handle or an email finds
 *    people, teams and organizations; a role is picked; Enter adds. An
 *    address nobody has an account for becomes an email invitation, said
 *    before it is sent.
 * 2. **Who has access now** — one list: the owner, everyone the space it is
 *    in gives access to, then the people, teams, organizations and agents
 *    named on it and the invitations not yet accepted. Each row says how
 *    the access came, and carries the role and the removal.
 * 3. **General access** — restricted to that list, open to anyone who has a
 *    link, or public.
 *
 * A change is applied at once, saved behind it, and undone with the reason
 * when the service refuses it. Somebody who may open the resource but not
 * share it sees the same panel, read-only, with one sentence saying who can.
 *
 * @module components/sharing/ShareAccessComponent
 */

import type { JSX } from 'react';
import React, {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AlertIcon,
  CheckIcon,
  CopyIcon,
  GlobeIcon,
  LinkIcon,
  LockIcon,
  MailIcon,
  PeopleIcon,
  SearchIcon,
  SyncIcon,
  XIcon,
} from '@primer/octicons-react';
import { Box, Card } from '@datalayer/primer-addons';
import { Button, Dialog, IconButton, Link, Spinner, Text } from '@primer/react';
import { useCoreStore, useIAMStore } from '../../state';
import {
  AccessRow,
  ConfirmInPlace,
  Face,
  IconFace,
  RemoveButton,
  RoleMenu,
  RoleText,
  RowsSkeleton,
  faceOf,
} from './ShareAccessRows';
import {
  DEFAULT_ACCESS_LEVELS,
  DEFAULT_PRINCIPAL_KINDS,
  INVITE_LEVELS,
  LINK_EXPIRY_OPTIONS,
  SHARING_NOT_MANAGED,
  buildAclEntries,
  canManageSharing,
  emptyAccessByLevel,
  expiryLabelOf,
  extractOwnerPrincipals,
  hydrateAccessFromSharing,
  inheritedLabelOf,
  isInvitableEmail,
  isPublicSharing,
  isSharingAuthorizationMessage,
  outsideRefusalOf,
  parseSharingInvite,
  parseSharingLink,
  pickFirstString,
  principalKey,
  refusalOf,
  sharingBeyondAccountsOf,
  sharingInheritedOf,
  sharingPayloadOf,
  withPrincipalLevel,
  withPrincipalRemoved,
  type ACLPrincipalEntry,
  type AccessByLevel,
  type AccessLevelOption,
  type OwnerPrincipal,
  type PrincipalKind,
  type ShareAccessTransport,
  type SharingBoundary,
  type SharingExposure,
  type SharingInherited,
  type SharingInvite,
  type SharingLink,
} from './sharingModel';
import { useToast } from '../../hooks/useToast';
import { usePrincipalDirectory } from './usePrincipalDirectory';

export type ShareAccessComponentProps = {
  isOpen: boolean;
  requestUrl?: string;
  transport?: ShareAccessTransport;
  /** What it is: “Document”, “Space”. */
  resourceLabel: string;
  /** Its name, said in the title. */
  resourceName?: string;
  /** One sentence under the title, when the resource needs one. */
  resourceDescription?: string;
  /**
   * The space it lives in, by name: “in the space Finance”. Left out, it is
   * the space the sharing answer names.
   */
  resourceLocation?: string;
  /**
   * Its address. *Copy link* copies it while access is restricted — the
   * link then opens it for the people who have access, nobody else.
   */
  resourceUrl?: string;
  /**
   * The role the person holds, when the caller knows it: shown to somebody
   * who cannot change the sharing, on a row of their own.
   */
  viewerLevel?: string;
  /**
   * Where the sharing of a space is changed: the row of what a space gives
   * links there. Return nothing for a space that has no page to go to.
   */
  inheritedLink?: (
    inherited: SharingInherited,
  ) =>
    { href: string; onClick?: (event: React.MouseEvent) => void } | undefined;
  onSharingAccessRestrictedChange?: (
    restricted: boolean,
    message?: string,
  ) => void;
  /**
   * How far it is shared, each time the panel reads or changes it: what a
   * Share button says, without a request of its own.
   */
  onExposureChange?: (exposure: SharingExposure) => void;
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
   * Offer an email invitation to an address that has no account: a pending
   * share that becomes theirs when they sign up. Its service answers
   * `invites` and takes `POST/DELETE {requestUrl}/invites`; it needs
   * `requestUrl`.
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

/** How long after a change it is sent: quick changes go as one. */
export const SAVE_SETTLES_MS = 200;
/** How long “Saved” and “Copied” stay. */
const CONFIRMED_MS = 2500;
/** The rows drawn before “Show all”: a long list opens as fast as a short one. */
const ROWS_SHOWN = 50;
/** The suggestions drawn under the field. */
const SUGGESTIONS_SHOWN = 8;
/** How long a new link opens for, unless another duration is asked. */
const DEFAULT_LINK_DAYS = 30;

type Confirmed = { access: AccessByLevel; public: boolean };

/** Where a sharing is read and saved: an address, or a transport. */
type SharingSource = string | ShareAccessTransport;

/**
 * The saves not answered yet, by source. They outlive the panel that sent
 * them: one opened again on the same resource reads after them, never the
 * sharing as it was before.
 */
const savesInFlight = new Map<SharingSource, Promise<void>>();

const transportKeys = new WeakMap<ShareAccessTransport, string>();
let transportCount = 0;

/** One key for each resource a panel may be on. */
const keyOfSource = (source: SharingSource | undefined): string => {
  if (source === undefined || typeof source === 'string') {
    return `address:${source ?? ''}`;
  }
  let key = transportKeys.get(source);
  if (!key) {
    transportCount += 1;
    key = `transport:${transportCount}`;
    transportKeys.set(source, key);
  }
  return key;
};

/** Somebody or something picked in the field, not added yet. */
type Picked =
  | {
      type: 'principal';
      kind: PrincipalKind;
      uid: string;
      name: string;
      avatarUrl?: string;
    }
  | { type: 'email'; email: string };

type Suggestion =
  | {
      type: 'principal';
      key: string;
      kind: PrincipalKind;
      uid: string;
      name: string;
      detail: string;
      avatarUrl?: string;
      /** The role held already, in words. */
      held?: string;
    }
  | { type: 'email'; key: string; email: string };

type Confirming =
  | { what: 'remove-self'; key: string }
  | { what: 'links-off' }
  | { what: 'link-off'; id: string }
  | null;

const KIND_WORD: Record<PrincipalKind, string> = {
  personal: 'Person',
  team: 'Team',
  organization: 'Organization',
  agent: 'Agent',
};

function useOnline(): boolean {
  const [online, setOnline] = useState(
    typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  );
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

const SECTION_TITLE = { fontSize: 1, fontWeight: 600, m: 0 } as const;

/** Something that went wrong, said where it happened, quietly. */
function Problem({
  title,
  detail,
  action,
  onDismiss,
  ...rest
}: {
  title: string;
  detail?: string | null;
  action?: React.ReactNode;
  onDismiss?: () => void;
  [data: string]: unknown;
}): JSX.Element {
  return (
    <Card
      role="alert"
      variant="danger"
      border
      shadow="none"
      px={3}
      py={2}
      display="flex"
      flexDirection="row"
      alignItems="center"
      gap={2}
      {...rest}
    >
      <Box color="danger.fg" display="inline-flex" flexShrink={0}>
        <AlertIcon size={16} />
      </Box>
      <Box display="grid" flex={1} minWidth={0}>
        <Text sx={{ fontSize: 1, fontWeight: 600, lineHeight: '20px' }}>
          {title}
        </Text>
        {detail && (
          <Text sx={{ fontSize: 1, color: 'fg.muted' }}>{detail}</Text>
        )}
      </Box>
      {action}
      {onDismiss && (
        <IconButton
          icon={XIcon}
          aria-label="Dismiss"
          size="small"
          variant="invisible"
          onClick={onDismiss}
        />
      )}
    </Card>
  );
}

/**
 * The share panel: one for each resource and each opening. Another resource
 * is another panel, so nothing read, edited or still being saved for one can
 * be shown on, or written to, the next.
 */
export function ShareAccessComponent(
  props: ShareAccessComponentProps,
): JSX.Element | null {
  const { isOpen, transport, requestUrl, allowInvites, allowLinks } = props;
  if ((allowInvites || allowLinks) && transport) {
    throw new Error(
      'Invites and links are sent to the sharing address: give requestUrl, not a transport.',
    );
  }
  return isOpen ? (
    <SharePanel key={keyOfSource(transport ?? requestUrl)} {...props} />
  ) : null;
}

function SharePanel({
  requestUrl,
  transport,
  resourceLabel,
  resourceName,
  resourceDescription,
  resourceLocation,
  resourceUrl,
  viewerLevel,
  inheritedLink,
  onSharingAccessRestrictedChange,
  onExposureChange,
  defaultAccessLevel = 'view',
  levels = DEFAULT_ACCESS_LEVELS,
  principalKinds = DEFAULT_PRINCIPAL_KINDS,
  displayMode = 'dialog',
  allowPublic = false,
  publicDescription,
  allowInvites = false,
  allowLinks = false,
  onClose,
}: ShareAccessComponentProps): JSX.Element {
  const { token, user } = useIAMStore();
  const { configuration } = useCoreStore();
  const online = useOnline();
  const ids = useId();
  const what = resourceLabel.toLowerCase();
  const selfUid = pickFirstString(user?.uid);

  // ----- What the service says -----
  const [phase, setPhase] = useState<'idle' | 'reading' | 'ready' | 'failed'>(
    'idle',
  );
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);
  // Why the person cannot change the sharing; `null` when they can.
  const [notManaged, setNotManaged] = useState<string | null>(null);
  const [access, setAccess] = useState<AccessByLevel>(() =>
    emptyAccessByLevel(levels),
  );
  // Public, beside the shares: only ever true when `allowPublic`.
  const [isPublic, setIsPublic] = useState(false);
  const [owners, setOwners] = useState<OwnerPrincipal[]>([]);
  const [boundary, setBoundary] = useState<SharingBoundary | null>(null);
  const [externalUserUids, setExternalUserUids] = useState<string[]>([]);
  // What the resource inherits from its space: shown, never edited here.
  const [inherited, setInherited] = useState<SharingInherited[]>([]);
  const [invites, setInvites] = useState<SharingInvite[]>([]);
  const [links, setLinks] = useState<SharingLink[]>([]);

  // ----- What the person is doing -----
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<Picked | null>(null);
  const [addLevel, setAddLevel] = useState<string>(defaultAccessLevel);
  const [isListOpen, setIsListOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [confirming, setConfirming] = useState<Confirming>(null);
  const [showAll, setShowAll] = useState(false);
  const [highlighted, setHighlighted] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>(
    'idle',
  );
  // A change the service refused: said on the page, the change undone.
  const [saveError, setSaveError] = useState<string | null>(null);
  const [inviteBusy, setInviteBusy] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [linkBusy, setLinkBusy] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  // ----- Refs -----
  // Whether the sharing was asked for: once, and again when the load in
  // flight was dropped before it answered.
  const askedRef = useRef(false);
  const levelsRef = useRef(levels);
  levelsRef.current = levels;
  const allowPublicRef = useRef(allowPublic);
  allowPublicRef.current = allowPublic;
  const wantedRef = useRef({ invites: allowInvites, links: allowLinks });
  wantedRef.current = { invites: allowInvites, links: allowLinks };
  const whatRef = useRef(what);
  whatRef.current = what;
  // What the service last agreed to: the panel returns to it on a refusal.
  const confirmedRef = useRef<Confirmed | null>(null);
  // What was last sent (or read): a state equal to it is not sent again.
  const sentRef = useRef<string | null>(null);
  const latestRef = useRef<Confirmed>({ access, public: isPublic });
  latestRef.current = { access, public: isPublic };
  const savingRef = useRef(false);
  // Whether the panel is gone: a refusal is then said elsewhere.
  const leftRef = useRef(false);
  const { enqueueToast } = useToast();
  const toastRef = useRef(enqueueToast);
  toastRef.current = enqueueToast;
  const inputRef = useRef<HTMLInputElement | null>(null);
  const addRef = useRef<HTMLDivElement | null>(null);
  const timersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const exposureRef = useRef(onExposureChange);
  exposureRef.current = onExposureChange;

  /** Something said for a moment (“Saved”, “Copied”, a tinted row), then taken back. */
  const forAMoment = useCallback((name: string, clear: () => void) => {
    clearTimeout(timersRef.current[name]);
    timersRef.current[name] = setTimeout(clear, CONFIRMED_MS);
  }, []);
  useEffect(
    () => () => Object.values(timersRef.current).forEach(clearTimeout),
    [],
  );

  // ----- Derived -----
  const canRequest = Boolean(token && (requestUrl || transport));
  const canManage = phase === 'ready' && notManaged === null;
  const canEdit = canManage && online;
  const iamUrl = configuration?.iamUrl;
  const levelLabels = useMemo<Record<string, string>>(
    () => Object.fromEntries(levels.map(({ level, label }) => [level, label])),
    [levels],
  );
  const labelOf = useCallback(
    (held: readonly string[]) =>
      held.map(level => levelLabels[level] || level).join(', '),
    [levelLabels],
  );
  const aclEntries = useMemo(
    () => buildAclEntries(access, principalKinds),
    [access, principalKinds],
  );
  const entryByKey = useMemo(
    () =>
      new Map(
        aclEntries.map(entry => [principalKey(entry.kind, entry.uid), entry]),
      ),
    [aclEntries],
  );
  const outside = useMemo(
    () =>
      new Set(
        boundary && boundary.kind !== 'personal'
          ? externalUserUids.map(uid => uid.toLowerCase())
          : [],
      ),
    [boundary, externalUserUids],
  );
  const outsideRefusal = outsideRefusalOf(boundary);
  const inviteLevels = useMemo(
    () => levels.filter(({ level }) => INVITE_LEVELS.includes(level)),
    [levels],
  );
  const offersInvites =
    allowInvites && inviteLevels.length > 0 && !outsideRefusal;

  const userUids = useMemo(
    () =>
      Array.from(
        new Set([
          ...aclEntries.filter(e => e.kind === 'personal').map(e => e.uid),
          ...owners.filter(o => o.kind === 'personal').map(o => o.uid),
        ]),
      ),
    [aclEntries, owners],
  );
  const teamUids = useMemo(
    () => aclEntries.filter(e => e.kind === 'team').map(e => e.uid),
    [aclEntries],
  );
  const directory = usePrincipalDirectory({
    iamUrl,
    token,
    kinds: principalKinds,
    query: picked ? '' : query,
    userUids,
    teamUids,
  });
  const { cache, remember } = directory;

  // ----- Tell the caller -----
  useEffect(() => {
    onSharingAccessRestrictedChange?.(!canManage, notManaged || undefined);
  }, [canManage, notManaged, onSharingAccessRestrictedChange]);

  const exposure = useMemo<SharingExposure | null>(
    () =>
      phase === 'ready'
        ? {
            canManage: notManaged === null,
            shares: aclEntries.length + invites.length,
            link: links.length > 0,
            public: isPublic,
            inherited: inherited.length > 0,
          }
        : null,
    [
      phase,
      notManaged,
      aclEntries.length,
      invites.length,
      links.length,
      isPublic,
      inherited.length,
    ],
  );
  useEffect(() => {
    if (exposure) {
      exposureRef.current?.(exposure);
    }
  }, [exposure]);

  /**
   * A sharing answer, taken as the panel's state: the shares, public, the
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
    setInvites(beyond.invites);
    setLinks(beyond.links);
    confirmedRef.current = { access: hydrated, public: hydratedPublic };
    sentRef.current = JSON.stringify(confirmedRef.current);
  }, []);

  const rememberOwners = useCallback(
    (found: OwnerPrincipal[]) => {
      setOwners(found);
      found.forEach(owner => {
        // A name that is only the identifier is no name: IAM is asked.
        const named = (value?: string) =>
          value && value !== owner.uid ? value : undefined;
        remember(owner.kind, owner.uid, {
          displayName: named(owner.displayName),
          handle: named(owner.handle),
          avatarUrl: owner.avatarUrl,
          accountHandle: owner.accountHandle,
          origin: owner.kind === 'personal' ? owner.origin : undefined,
        });
      });
    },
    [remember],
  );

  // ----- Read once -----
  useEffect(() => {
    setAddLevel(defaultAccessLevel);
  }, [defaultAccessLevel]);

  useEffect(() => {
    if (!canRequest) {
      askedRef.current = false;
      setPhase('idle');
      return;
    }
    if (askedRef.current) {
      return;
    }
    askedRef.current = true;

    let cancelled = false;
    let settled = false;
    const restricted = (message: string, payload?: any) => {
      // The person may open it, not share it: said, and nothing to edit.
      setNotManaged(message);
      setAccess(emptyAccessByLevel(levelsRef.current));
      rememberOwners(payload ? extractOwnerPrincipals(payload) : []);
      try {
        setInherited(sharingInheritedOf(payload?.sharing));
      } catch {
        setInherited([]);
      }
      setPhase('ready');
    };
    const run = async () => {
      setPhase('reading');
      setNotManaged(null);
      setLoadError(null);
      try {
        const unsaved = savesInFlight.get((transport ?? requestUrl)!);
        if (unsaved) {
          await unsaved;
          if (cancelled) {
            return;
          }
        }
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
        if (cancelled) {
          return;
        }
        const message =
          pickFirstString(payload?.detail, payload?.message) ||
          `The sharing of this ${whatRef.current} could not be read.`;
        if (!canManageSharing(payload?.sharing)) {
          restricted(SHARING_NOT_MANAGED, payload);
          return;
        }
        if (
          (payload?.success === false || (response && !response.ok)) &&
          (response?.status === 403 || isSharingAuthorizationMessage(message))
        ) {
          restricted(message);
          return;
        }
        if (payload?.success === false || (response && !response.ok)) {
          throw new Error(message);
        }
        applySharing((payload?.sharing || {}) as Record<string, any>);
        rememberOwners(extractOwnerPrincipals(payload));
        setPhase('ready');
      } catch (error) {
        if (cancelled) {
          return;
        }
        setLoadError(
          error instanceof Error && error.message
            ? error.message
            : `The sharing of this ${whatRef.current} could not be read.`,
        );
        setPhase('failed');
      } finally {
        settled = true;
      }
    };
    void run();
    return () => {
      cancelled = true;
      // A load dropped before it answered is thrown away: the next run has
      // to ask again. The ask-once guard is reset, or any re-render
      // that re-runs this effect mid-flight (the resource's name arriving,
      // say) would leave the panel reading for good.
      if (!settled) {
        askedRef.current = false;
      }
    };
    // Only what decides the request: the label and the levels are read
    // through refs, so a parent's re-render does not drop a load in flight.
  }, [
    canRequest,
    requestUrl,
    transport,
    token,
    reloads,
    applySharing,
    rememberOwners,
  ]);

  const readAgain = useCallback(() => {
    askedRef.current = false;
    setReloads(count => count + 1);
  }, []);

  // ----- Save behind each change -----
  const send = useCallback(
    async (snapshot: Confirmed): Promise<void> => {
      const body = sharingPayloadOf(
        snapshot.access,
        allowPublic ? snapshot.public : undefined,
      );
      if (transport) {
        await transport.save(body);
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
      if (payload?.success === false || !response.ok) {
        throw new Error(
          pickFirstString(payload?.detail, payload?.message) ||
            `The sharing of this ${whatRef.current} could not be changed.`,
        );
      }
      // Who is outside the boundary is the service's to say.
      if (payload?.sharing?.boundary) {
        const beyond = sharingBeyondAccountsOf(payload.sharing, {
          invites: false,
          links: false,
        });
        setBoundary(beyond.boundary);
        setExternalUserUids(beyond.externalUserUids);
      }
    },
    [allowPublic, transport, requestUrl, token],
  );

  /** Send the latest state; a change made meanwhile goes right after. */
  const save = useCallback(async () => {
    savingRef.current = true;
    setSaveState('saving');
    try {
      for (;;) {
        const snapshot = latestRef.current;
        const serialized = JSON.stringify(snapshot);
        sentRef.current = serialized;
        await send(snapshot);
        confirmedRef.current = snapshot;
        if (JSON.stringify(latestRef.current) === serialized) {
          break;
        }
      }
      setSaveError(null);
      setSaveState('saved');
      forAMoment('saved', () => setSaveState('idle'));
    } catch (error) {
      const message =
        error instanceof Error && error.message
          ? error.message
          : `The sharing of this ${whatRef.current} could not be changed.`;
      if (leftRef.current) {
        toastRef.current(
          `A change to who has access to this ${whatRef.current} was not saved. ${message}`,
          { variant: 'error' },
        );
        return;
      }
      // Back to what the service last agreed to: the panel never shows a
      // share that is not there.
      const confirmed = confirmedRef.current;
      if (confirmed) {
        sentRef.current = JSON.stringify(confirmed);
        setAccess(confirmed.access);
        setIsPublic(confirmed.public);
      }
      setSaveState('idle');
      if (isSharingAuthorizationMessage(message)) {
        setNotManaged(message);
      } else {
        setSaveError(
          typeof navigator !== 'undefined' && navigator.onLine === false
            ? 'You are offline.'
            : message,
        );
      }
    } finally {
      savingRef.current = false;
    }
  }, [send, forAMoment]);

  const flush = useCallback(() => {
    if (savingRef.current) {
      return;
    }
    const source = (transport ?? requestUrl)!;
    const saving = save().finally(() => {
      if (savesInFlight.get(source) === saving) {
        savesInFlight.delete(source);
      }
    });
    savesInFlight.set(source, saving);
  }, [save, transport, requestUrl]);

  useEffect(() => {
    if (!canManage || !canRequest || sentRef.current === null) {
      return;
    }
    if (JSON.stringify({ access, public: isPublic }) === sentRef.current) {
      return;
    }
    const timer = setTimeout(flush, SAVE_SETTLES_MS);
    return () => clearTimeout(timer);
  }, [access, isPublic, canManage, canRequest, flush]);

  // Closed, or moved to another resource, before the change settled: it is
  // sent now. Access taken away is never given back by closing quickly.
  const leaveRef = useRef<() => void>(() => undefined);
  leaveRef.current = () => {
    if (
      canManage &&
      canRequest &&
      sentRef.current !== null &&
      JSON.stringify(latestRef.current) !== sentRef.current
    ) {
      flush();
    }
  };
  useEffect(() => {
    leftRef.current = false;
    return () => {
      leftRef.current = true;
      leaveRef.current();
    };
  }, []);

  // ----- Changes -----
  const highlight = useCallback(
    (key: string) => {
      setHighlighted(key);
      forAMoment('highlight', () => setHighlighted(null));
    },
    [forAMoment],
  );

  const setLevel = useCallback(
    (kind: PrincipalKind, uid: string, level: string) => {
      setSaveError(null);
      setAccess(previous => withPrincipalLevel(previous, level, kind, uid));
    },
    [],
  );

  const remove = useCallback((kind: PrincipalKind, uid: string) => {
    setSaveError(null);
    setConfirming(null);
    setAccess(previous => withPrincipalRemoved(previous, kind, uid));
  }, []);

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

  /** The sharing as the service has it now: after an invite turned into a share. */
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
          // The address has an account: it is shared with at once.
          await refreshSharing();
        } else {
          const invite = parseSharingInvite(payload?.invite);
          setInvites(previous => [
            ...previous.filter(one => one.email !== invite.email),
            invite,
          ]);
          highlight(`invite:${invite.email}`);
        }
        setSaveState('saved');
        forAMoment('saved', () => setSaveState('idle'));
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
    [requestUrl, authorized, refreshSharing, highlight, forAMoment],
  );

  const revokeInvite = useCallback(
    async (email: string) => {
      // Gone at once; back, with the reason, if the service refuses.
      const before = invites;
      setInvites(previous => previous.filter(one => one.email !== email));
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
              `The invitation to ${email} was not cancelled.`,
            ),
          );
        }
        setSaveState('saved');
        forAMoment('saved', () => setSaveState('idle'));
      } catch (error) {
        setInvites(before);
        setInviteError(
          error instanceof Error
            ? error.message
            : `The invitation to ${email} was not cancelled.`,
        );
      }
    },
    [invites, requestUrl, authorized, forAMoment],
  );

  const createLink = useCallback(
    async (days: number | null) => {
      setLinkBusy('new');
      setLinkError(null);
      try {
        const response = await fetch(
          `${requestUrl}/links`,
          authorized({
            method: 'POST',
            body: JSON.stringify({ expiresInDays: days }),
          }),
        );
        if (!response.ok) {
          throw new Error(
            await refusalOf(response, 'The link could not be made.'),
          );
        }
        const link = parseSharingLink(await response.json());
        setLinks(previous => [...previous, link]);
        setSaveState('saved');
        forAMoment('saved', () => setSaveState('idle'));
      } catch (error) {
        setLinkError(
          error instanceof Error
            ? error.message
            : 'The link could not be made.',
        );
      } finally {
        setLinkBusy(null);
      }
    },
    [requestUrl, authorized, forAMoment],
  );

  /** Turn links off: they open nothing any more. */
  const revokeLinks = useCallback(
    async (ids: readonly string[]) => {
      setLinkBusy('off');
      setLinkError(null);
      setConfirming(null);
      try {
        // All at once, and each on its own: one that is refused does not
        // leave the others open.
        const turnedOff = await Promise.allSettled(
          ids.map(async id => {
            const response = await fetch(
              `${requestUrl}/links/${encodeURIComponent(id)}`,
              authorized({ method: 'DELETE' }),
            );
            if (!response.ok) {
              throw new Error(
                await refusalOf(response, 'The link could not be turned off.'),
              );
            }
            setLinks(previous => previous.filter(link => link.id !== id));
          }),
        );
        const refused = turnedOff.find(one => one.status === 'rejected');
        if (refused) {
          throw refused.reason;
        }
        setSaveState('saved');
        forAMoment('saved', () => setSaveState('idle'));
      } catch (error) {
        setLinkError(
          error instanceof Error
            ? error.message
            : 'The link could not be turned off.',
        );
      } finally {
        setLinkBusy(null);
      }
    },
    [requestUrl, authorized, forAMoment],
  );

  const copy = useCallback(
    async (name: string, url: string) => {
      try {
        await navigator.clipboard.writeText(url);
        setLinkError(null);
        setCopied(name);
        forAMoment('copied', () => setCopied(null));
      } catch {
        setLinkError(`The link could not be copied. Copy it by hand: ${url}`);
      }
    },
    [forAMoment],
  );

  // ----- The field: find, pick a role, add -----
  const trimmed = query.trim();
  const suggestions = useMemo<Suggestion[]>(() => {
    if (picked) {
      return [];
    }
    const held = (kind: PrincipalKind, uid: string) => {
      const entry = entryByKey.get(principalKey(kind, uid));
      return entry ? labelOf(entry.levels) : undefined;
    };
    if (!trimmed) {
      // Nothing typed: the people, teams and organizations the person works with.
      return directory.shareable
        .filter(
          principal =>
            principalKinds.includes(principal.kind) &&
            !(principal.kind === 'personal' && principal.uid === selfUid) &&
            !entryByKey.has(principalKey(principal.kind, principal.uid)),
        )
        .slice(0, SUGGESTIONS_SHOWN)
        .map(principal => ({
          type: 'principal' as const,
          key: principalKey(principal.kind, principal.uid),
          kind: principal.kind,
          uid: principal.uid,
          name: principal.name || `@${principal.handle}`,
          detail:
            principal.kind === 'personal'
              ? principal.email || `@${principal.handle}`
              : `${KIND_WORD[principal.kind]} · @${
                  principal.kind === 'team' && principal.organizationHandle
                    ? `${principal.organizationHandle}/`
                    : ''
                }${principal.handle}`,
          avatarUrl: principal.avatarUrl || undefined,
        }));
    }
    const found: Suggestion[] = directory.results
      .slice(0, SUGGESTIONS_SHOWN)
      .map(result => ({
        type: 'principal' as const,
        key: principalKey(result.kind, result.uid),
        kind: result.kind,
        uid: result.uid,
        name: result.displayName,
        detail:
          result.kind === 'personal'
            ? `@${result.handle}`
            : `${KIND_WORD[result.kind]} · @${
                result.accountHandle ? `${result.accountHandle}/` : ''
              }${result.handle}`,
        avatarUrl: result.avatarUrl,
        held: held(result.kind, result.uid),
      }));
    const answered = directory.resultsFor === trimmed && !directory.isSearching;
    if (
      offersInvites &&
      isInvitableEmail(trimmed) &&
      answered &&
      found.length === 0
    ) {
      found.push({ type: 'email', key: `email:${trimmed}`, email: trimmed });
    }
    return found;
  }, [
    picked,
    trimmed,
    directory.shareable,
    directory.results,
    directory.resultsFor,
    directory.isSearching,
    principalKinds,
    selfUid,
    entryByKey,
    labelOf,
    offersInvites,
  ]);
  const searching =
    !picked &&
    trimmed.length >= 2 &&
    (directory.isSearching || directory.resultsFor !== trimmed);
  // The field is there from the first frame, so the focus lands in it; what
  // is picked is added once the sharing is read.
  const showsAdd = notManaged === null && phase !== 'failed';
  const listShown = isListOpen && !picked && showsAdd && online;
  const active = Math.min(activeIndex, Math.max(suggestions.length - 1, 0));

  const pick = useCallback((suggestion: Suggestion) => {
    setPicked(
      suggestion.type === 'email'
        ? { type: 'email', email: suggestion.email }
        : {
            type: 'principal',
            kind: suggestion.kind,
            uid: suggestion.uid,
            name: suggestion.name,
            avatarUrl: suggestion.avatarUrl,
          },
    );
    setQuery('');
    setIsListOpen(false);
    setActiveIndex(0);
    inputRef.current?.focus();
  }, []);

  const inviteLevelOf = useCallback(
    (level: string) =>
      inviteLevels.some(option => option.level === level)
        ? level
        : (inviteLevels[0]?.level ?? 'view'),
    [inviteLevels],
  );

  const add = useCallback(() => {
    if (!picked || !canEdit) {
      return;
    }
    if (picked.type === 'email') {
      void sendInvite(picked.email, inviteLevelOf(addLevel));
    } else {
      setLevel(picked.kind, picked.uid, addLevel);
      highlight(principalKey(picked.kind, picked.uid));
    }
    setPicked(null);
    setQuery('');
    inputRef.current?.focus();
  }, [
    picked,
    canEdit,
    addLevel,
    sendInvite,
    inviteLevelOf,
    setLevel,
    highlight,
  ]);

  const onFieldKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!listShown) {
        setIsListOpen(true);
        return;
      }
      const count = suggestions.length;
      if (count > 0) {
        setActiveIndex(
          (active + (event.key === 'ArrowDown' ? 1 : count - 1)) % count,
        );
      }
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (picked) {
        add();
      } else if (listShown && suggestions[active]) {
        pick(suggestions[active]);
      }
    } else if (event.key === 'Escape') {
      // Esc closes the list, then clears the field, then closes the dialog.
      if (listShown || picked || query) {
        event.preventDefault();
        event.stopPropagation();
        if (listShown) {
          setIsListOpen(false);
        } else {
          setPicked(null);
          setQuery('');
        }
      }
    } else if (event.key === 'Backspace' && picked && !query) {
      setPicked(null);
    }
  };

  // The list closes when the pointer goes elsewhere.
  useEffect(() => {
    if (!isListOpen) {
      return;
    }
    const outsideOf = (event: MouseEvent) => {
      if (!addRef.current?.contains(event.target as Node | null)) {
        setIsListOpen(false);
      }
    };
    document.addEventListener('mousedown', outsideOf);
    return () => document.removeEventListener('mousedown', outsideOf);
  }, [isListOpen]);

  // ----- Drawing -----
  const listId = `${ids}-suggestions`;
  const inviteLevel = inviteLevelOf(addLevel);
  const addOptions = picked?.type === 'email' ? inviteLevels : levels;
  const title = resourceName ? `Share “${resourceName}”` : `Share this ${what}`;
  const location = resourceLocation || inherited[0]?.name;
  const where = [
    location ? `${resourceLabel} · in the space ${location}` : resourceLabel,
    resourceDescription,
  ]
    .filter(Boolean)
    .join(' · ');

  const status = (
    <Box
      role="status"
      aria-live="polite"
      display="inline-flex"
      alignItems="center"
      gap={1}
      minHeight="20px"
      color={saveState === 'saved' ? 'success.fg' : 'fg.muted'}
      data-sharing-status={saveState}
    >
      {saveState === 'saving' && (
        <>
          <Spinner size="small" />
          <Text sx={{ fontSize: 0 }}>Saving…</Text>
        </>
      )}
      {saveState === 'saved' && (
        <>
          <CheckIcon size={14} />
          <Text sx={{ fontSize: 0 }}>Saved</Text>
        </>
      )}
    </Box>
  );

  const addField = showsAdd && (
    <Box display="grid" gap={2} ref={addRef} data-sharing-add>
      <Box display="flex" alignItems="flex-start" gap={2} flexWrap="wrap">
        <Box position="relative" flex={1} minWidth="240px">
          <Box
            display="flex"
            alignItems="center"
            gap={2}
            px={2}
            minHeight="32px"
            borderRadius={2}
            border="1px solid"
            borderColor="border.default"
            bg="canvas.default"
            focusWithin={{
              borderColor: 'accent.fg',
              boxShadow: 'inset 0 0 0 1px var(--fgColor-accent)',
            }}
            opacity={online ? 1 : 0.6}
          >
            <Box color="fg.muted" display="inline-flex" flexShrink={0}>
              {picked?.type === 'email' ? (
                <MailIcon size={16} />
              ) : (
                <SearchIcon size={16} />
              )}
            </Box>
            {picked && (
              <Box
                display="inline-flex"
                alignItems="center"
                gap={1}
                pl={picked.type === 'principal' ? '2px' : 2}
                pr={1}
                height="24px"
                borderRadius="full"
                bg="accent.subtle"
                maxWidth="70%"
                data-sharing-picked={
                  picked.type === 'email'
                    ? picked.email
                    : principalKey(picked.kind, picked.uid)
                }
              >
                {picked.type === 'principal' && (
                  <Face
                    kind={picked.kind}
                    name={picked.name}
                    avatarUrl={picked.avatarUrl}
                    size={20}
                  />
                )}
                <Text
                  title={picked.type === 'email' ? picked.email : picked.name}
                  sx={{
                    fontSize: 1,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {picked.type === 'email' ? picked.email : picked.name}
                </Text>
                <IconButton
                  icon={XIcon}
                  aria-label={`Do not add ${
                    picked.type === 'email' ? picked.email : picked.name
                  }`}
                  size="small"
                  variant="invisible"
                  onClick={() => {
                    setPicked(null);
                    inputRef.current?.focus();
                  }}
                  sx={{ width: 20, height: 20, color: 'fg.muted' }}
                />
              </Box>
            )}
            <Box
              as="input"
              ref={inputRef}
              type="text"
              role="combobox"
              aria-label="Add people, teams or organizations"
              aria-expanded={listShown}
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={
                listShown && suggestions[active]
                  ? `${listId}-${active}`
                  : undefined
              }
              autoComplete="off"
              spellCheck={false}
              data-testid="sharing-add-input"
              placeholder={
                picked
                  ? 'Press Enter to add'
                  : offersInvites
                    ? 'Add by name, handle or email'
                    : 'Add by name or handle'
              }
              value={query}
              disabled={!online}
              onChange={(event: React.ChangeEvent<HTMLInputElement>) => {
                setPicked(null);
                setQuery(event.target.value);
                setIsListOpen(true);
                setActiveIndex(0);
              }}
              onClick={() => setIsListOpen(true)}
              onKeyDown={onFieldKeyDown}
              flex={1}
              minWidth="80px"
              height="30px"
              color="fg.default"
              bg="transparent"
              sx={{
                font: 'inherit',
                fontSize: 1,
                border: 'none',
                outline: 'none',
                '&::placeholder': { color: 'fg.muted' },
              }}
            />
          </Box>
          {listShown &&
            (suggestions.length > 0 || searching || trimmed.length >= 2) && (
              <Card
                display="block"
                position="absolute"
                top="calc(100% + 4px)"
                left={0}
                right={0}
                zIndex={100}
                maxHeight="296px"
                overflowY="auto"
                border
                shadow="medium"
                rounded="overlay"
                py={1}
              >
                {!trimmed && suggestions.length > 0 && (
                  <Text
                    as="div"
                    sx={{ fontSize: 0, color: 'fg.muted', px: 3, py: 1 }}
                  >
                    Suggested
                  </Text>
                )}
                <Box as="ul" role="listbox" id={listId} m={0} p={0}>
                  {suggestions.map((suggestion, index) => (
                    <Box
                      as="li"
                      role="option"
                      id={`${listId}-${index}`}
                      key={suggestion.key}
                      aria-selected={index === active}
                      data-sharing-suggestion={suggestion.key}
                      display="flex"
                      alignItems="center"
                      gap={2}
                      px={3}
                      minHeight="44px"
                      cursor="pointer"
                      bg={index === active ? 'canvas.subtle' : 'transparent'}
                      listStyle="none"
                      // Kept from taking the focus: the field keeps it.
                      onMouseDown={(event: React.MouseEvent) =>
                        event.preventDefault()
                      }
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => pick(suggestion)}
                    >
                      {suggestion.type === 'email' ? (
                        <>
                          <IconFace icon={MailIcon} tone="accent" />
                          <Box display="grid" minWidth={0}>
                            <Text
                              sx={{
                                fontSize: 1,
                                fontWeight: 600,
                                lineHeight: '20px',
                              }}
                            >
                              Invite {suggestion.email}
                            </Text>
                            <Text
                              sx={{
                                fontSize: 0,
                                color: 'fg.muted',
                                lineHeight: '16px',
                              }}
                            >
                              No account has this address. They get an email.
                            </Text>
                          </Box>
                        </>
                      ) : (
                        <>
                          <Face
                            kind={suggestion.kind}
                            name={suggestion.name}
                            avatarUrl={suggestion.avatarUrl}
                          />
                          <Box display="grid" flex={1} minWidth={0}>
                            <Text
                              sx={{
                                fontSize: 1,
                                fontWeight: 600,
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {suggestion.name}
                            </Text>
                            <Text
                              sx={{
                                fontSize: 0,
                                color: 'fg.muted',
                                lineHeight: '16px',
                              }}
                            >
                              {suggestion.detail}
                            </Text>
                          </Box>
                          {suggestion.held && (
                            <Text
                              sx={{
                                fontSize: 0,
                                color: 'fg.muted',
                                lineHeight: '16px',
                              }}
                            >
                              {suggestion.held}
                            </Text>
                          )}
                        </>
                      )}
                    </Box>
                  ))}
                </Box>
                {searching && (
                  <Box
                    px={3}
                    minHeight="44px"
                    display="flex"
                    alignItems="center"
                    gap={2}
                    color="fg.muted"
                  >
                    <Spinner size="small" />
                    <Text sx={{ fontSize: 1 }}>Searching…</Text>
                  </Box>
                )}
                {!searching &&
                  trimmed.length >= 2 &&
                  suggestions.length === 0 && (
                    <Box px={3} py={2} display="grid" gap={1}>
                      <Text sx={{ fontSize: 1 }}>
                        {directory.searchError ||
                          `Nobody is named “${trimmed}”.`}
                      </Text>
                      {allowInvites && (
                        <Text
                          sx={{
                            fontSize: 0,
                            color: 'fg.muted',
                            lineHeight: '16px',
                          }}
                        >
                          {outsideRefusal ||
                            'To invite someone who has no account, type their full email address.'}
                        </Text>
                      )}
                    </Box>
                  )}
              </Card>
            )}
        </Box>
        <RoleMenu
          value={picked?.type === 'email' ? inviteLevel : addLevel}
          options={addOptions}
          label="Role of who you add"
          disabled={!online}
          onChange={setAddLevel}
          data-testid="sharing-add-level"
          style={{ height: 32 }}
        />
        <Button
          variant="primary"
          onClick={add}
          disabled={!picked || !canEdit || Boolean(inviteBusy)}
          data-testid="sharing-add"
        >
          {picked?.type === 'email' ? 'Send invite' : 'Add'}
        </Button>
      </Box>
      {picked?.type === 'email' && (
        <Text
          role="status"
          sx={{ fontSize: 0, color: 'fg.muted' }}
          data-sharing-invite-notice
        >
          {picked.email} has no account. Send invite emails them a link; the
          access ({(levelLabels[inviteLevel] || inviteLevel).toLowerCase()}) is
          theirs once they sign up with this address.
        </Text>
      )}
      {outsideRefusal && (
        <Text sx={{ fontSize: 0, color: 'fg.muted' }} data-sharing-refusal>
          {outsideRefusal}
        </Text>
      )}
      {inviteError && (
        <Problem
          title="The invitation was not sent"
          detail={inviteError}
          onDismiss={() => setInviteError(null)}
          data-sharing-invite-error
        />
      )}
    </Box>
  );

  // --- Who has access ---
  const renderOwner = (owner: OwnerPrincipal) => {
    const face = faceOf(owner.kind, owner.uid, cache, owner);
    const isSelf = owner.kind === 'personal' && owner.uid === selfUid;
    return (
      <AccessRow
        key={`owner:${principalKey(owner.kind, owner.uid)}`}
        data-sharing-owner={principalKey(owner.kind, owner.uid)}
        face={
          <Face kind={owner.kind} name={face.name} avatarUrl={face.avatarUrl} />
        }
        name={face.name}
        mark={isSelf ? '(you)' : undefined}
        detail={face.handle || KIND_WORD[owner.kind]}
      >
        <RoleText>Owner</RoleText>
      </AccessRow>
    );
  };

  const renderInherited = (entry: SharingInherited) => {
    // The way to the space's sharing, for who can change it.
    const link = canManage ? inheritedLink?.(entry) : undefined;
    return (
      <AccessRow
        key={`inherited:${entry.uid}`}
        data-sharing-inherited-row={entry.uid}
        face={<IconFace icon={PeopleIcon} tone="accent" />}
        name={inheritedLabelOf(entry)}
        detail={`Through the space, with the role they have there`}
      >
        {link ? (
          <Link
            href={link.href}
            onClick={link.onClick}
            sx={{ fontSize: 1, px: 2, whiteSpace: 'nowrap' }}
          >
            Manage in the space
          </Link>
        ) : (
          <RoleText>From the space</RoleText>
        )}
      </AccessRow>
    );
  };

  const renderEntry = (entry: ACLPrincipalEntry) => {
    const key = principalKey(entry.kind, entry.uid);
    const face = faceOf(entry.kind, entry.uid, cache);
    const isSelf = entry.kind === 'personal' && entry.uid === selfUid;
    const isOutside =
      entry.kind === 'personal' && outside.has(entry.uid.toLowerCase());
    if (confirming?.what === 'remove-self' && confirming.key === key) {
      return (
        <Box as="li" key={key} listStyle="none" data-sharing-row={key}>
          <ConfirmInPlace
            question={`Remove your own access? You may no longer be able to open this ${what}.`}
            confirm="Remove my access"
            onConfirm={() => remove(entry.kind, entry.uid)}
            onCancel={() => setConfirming(null)}
            data-sharing-confirm="remove-self"
          />
        </Box>
      );
    }
    const detail = [
      entry.kind === 'personal'
        ? face.handle
        : `${KIND_WORD[entry.kind]}${face.handle ? ` · ${face.handle}` : ''}`,
      isOutside && boundary ? `Outside ${boundary.name}` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    return (
      <AccessRow
        key={key}
        data-sharing-row={key}
        highlighted={highlighted === key}
        face={
          directory.reading[entry.uid] && !face.avatarUrl ? (
            <IconFace icon={PeopleIcon} />
          ) : (
            <Face
              kind={entry.kind}
              name={face.name}
              avatarUrl={face.avatarUrl}
            />
          )
        }
        name={face.name}
        mark={isSelf ? '(you)' : undefined}
        detail={detail || KIND_WORD[entry.kind]}
      >
        {canManage ? (
          <>
            <RoleMenu
              value={entry.levels.length === 1 ? entry.levels[0] : ''}
              held={labelOf(entry.levels)}
              options={levels}
              label={`Role of ${face.name}`}
              disabled={!canEdit}
              onChange={level => setLevel(entry.kind, entry.uid, level)}
              data-sharing-role={entry.levels.join(' ')}
            />
            <RemoveButton
              label={`Remove ${face.name}`}
              disabled={!canEdit}
              onClick={() =>
                isSelf
                  ? setConfirming({ what: 'remove-self', key })
                  : remove(entry.kind, entry.uid)
              }
            />
          </>
        ) : (
          <RoleText>{labelOf(entry.levels)}</RoleText>
        )}
      </AccessRow>
    );
  };

  const renderInvite = (invite: SharingInvite) => (
    <AccessRow
      key={`invite:${invite.email}`}
      data-sharing-invite={invite.email}
      highlighted={highlighted === `invite:${invite.email}`}
      face={<IconFace icon={MailIcon} />}
      name={invite.email}
      detail={`Invited, not signed up yet · ${expiryLabelOf(invite.expiresAt)}`}
    >
      <RoleText>{levelLabels[invite.level] || invite.level}</RoleText>
      <IconButton
        icon={SyncIcon}
        aria-label={`Send the invitation to ${invite.email} again`}
        size="small"
        variant="invisible"
        disabled={!canEdit || Boolean(inviteBusy) || Boolean(outsideRefusal)}
        onClick={() => void sendInvite(invite.email, invite.level)}
        sx={{ color: 'fg.muted' }}
      />
      <RemoveButton
        label={`Cancel the invitation to ${invite.email}`}
        disabled={!canEdit || Boolean(inviteBusy)}
        onClick={() => void revokeInvite(invite.email)}
      />
    </AccessRow>
  );

  // Somebody who cannot manage is told their own role, when the caller knows it.
  const selfRow =
    !canManage && phase === 'ready' && viewerLevel ? (
      <AccessRow
        key="self"
        data-sharing-self
        face={
          <Face
            kind="personal"
            name={user?.displayName || 'You'}
            avatarUrl={user?.avatarUrl}
          />
        }
        name={pickFirstString(user?.displayName, user?.handle) || 'You'}
        mark="(you)"
        detail={user?.handle ? `@${user.handle}` : undefined}
      >
        <RoleText>{levelLabels[viewerLevel] || viewerLevel}</RoleText>
      </AccessRow>
    ) : null;

  const named = aclEntries.length + invites.length;
  const shownEntries = showAll ? aclEntries : aclEntries.slice(0, ROWS_SHOWN);
  const hasRows =
    owners.length + inherited.length + named > 0 || Boolean(selfRow);

  const people = (
    <Box as="section" display="grid" gap={1} aria-labelledby={`${ids}-people`}>
      <Box display="flex" alignItems="center" justifyContent="space-between">
        <Text as="h3" id={`${ids}-people`} sx={SECTION_TITLE}>
          {canManage || phase !== 'ready' ? 'People with access' : 'Access'}
          {canManage && named > 0 && (
            <Text as="span" sx={{ fontWeight: 'normal', color: 'fg.muted' }}>
              {' '}
              · {named}
            </Text>
          )}
        </Text>
        {status}
      </Box>
      {phase === 'reading' || phase === 'idle' ? (
        <RowsSkeleton />
      ) : phase === 'failed' ? (
        <Problem
          title={
            online
              ? 'Who has access could not be read'
              : 'You are offline: who has access could not be read'
          }
          detail={
            online
              ? loadError
              : 'It is read again when you are back online, or now:'
          }
          action={
            <Button
              size="small"
              onClick={readAgain}
              data-testid="sharing-retry"
            >
              Try again
            </Button>
          }
          data-sharing-load-error
        />
      ) : (
        <>
          <Box
            as="ul"
            m={0}
            p={0}
            display="grid"
            maxHeight={displayMode === 'dialog' ? '336px' : undefined}
            overflowY={displayMode === 'dialog' ? 'auto' : undefined}
            data-sharing-list
          >
            {owners.map(renderOwner)}
            {selfRow}
            {inherited.map(renderInherited)}
            {shownEntries.map(renderEntry)}
            {invites.map(renderInvite)}
          </Box>
          {aclEntries.length > shownEntries.length && (
            <Box>
              <Button
                size="small"
                variant="invisible"
                onClick={() => setShowAll(true)}
              >
                Show all {aclEntries.length}
              </Button>
            </Box>
          )}
          {canManage && named === 0 && (
            <Text
              as="p"
              sx={{ fontSize: 1, color: 'fg.muted', m: 0, px: 2, py: 1 }}
              data-sharing-empty
            >
              {inherited.length > 0
                ? `Nobody else yet. Add someone above to share this ${what} beyond its space.`
                : `Only you so far. Add someone above to share this ${what}.`}
            </Text>
          )}
          {!canManage && !hasRows && (
            <Text
              as="p"
              sx={{ fontSize: 1, color: 'fg.muted', m: 0, px: 2, py: 1 }}
            >
              You can open this {what}.
            </Text>
          )}
        </>
      )}
      {saveError && (
        <Problem
          title="That change was not saved, and is undone"
          detail={saveError}
          onDismiss={() => setSaveError(null)}
          data-sharing-save-refusal
        />
      )}
    </Box>
  );

  // --- General access ---
  const general: 'restricted' | 'link' | 'public' = isPublic
    ? 'public'
    : links.length > 0
      ? 'link'
      : 'restricted';
  const offersGeneral =
    canManage && (allowLinks || allowPublic || Boolean(resourceUrl));
  const chooses = allowLinks || allowPublic;
  const GeneralIcon = general === 'restricted' ? LockIcon : GlobeIcon;
  const generalWords: Record<typeof general, string> = {
    restricted: 'Restricted',
    link: 'Anyone with the link',
    public: 'Public',
  };
  const generalDetail =
    general === 'public'
      ? publicDescription || 'Anyone can open it, signed-out visitors included.'
      : general === 'link'
        ? `Anyone who has ${links.length === 1 ? 'the link' : 'a link'} can view it, without an account. They cannot change, run or share it.`
        : 'Only the people with access can open it.';
  const onGeneral = (next: string) => {
    setLinkError(null);
    if (next === general) {
      return;
    }
    if (next === 'public') {
      setIsPublic(true);
    } else if (next === 'link') {
      if (isPublic) {
        setIsPublic(false);
      }
      if (links.length === 0) {
        void createLink(DEFAULT_LINK_DAYS);
      }
    } else {
      setIsPublic(false);
      // Its links open it too: restricted is asked of them as well.
      if (links.length > 0) {
        setConfirming({ what: 'links-off' });
      }
    }
  };
  const copyButton = (name: string, url: string, primary = false) => (
    <Button
      size="small"
      variant={primary ? 'default' : 'invisible'}
      leadingVisual={copied === name ? CheckIcon : CopyIcon}
      onClick={() => void copy(name, url)}
      aria-live="polite"
      data-testid="sharing-copy-link"
      data-sharing-copied={copied === name ? '' : undefined}
      sx={{ minWidth: '104px' }}
    >
      {copied === name ? 'Copied' : 'Copy link'}
    </Button>
  );

  const generalAccess = offersGeneral && (
    <Box
      as="section"
      display="grid"
      gap={1}
      aria-labelledby={`${ids}-general`}
      data-sharing-general-access={general}
    >
      <Text as="h3" id={`${ids}-general`} sx={SECTION_TITLE}>
        General access
      </Text>
      {confirming?.what === 'links-off' ? (
        <ConfirmInPlace
          question={`Turn link sharing off? ${
            links.length === 1
              ? 'The link stops'
              : `The ${links.length} links stop`
          } working at once, for everyone who has ${links.length === 1 ? 'it' : 'them'}.`}
          confirm="Turn off"
          busy={linkBusy === 'off'}
          onConfirm={() => void revokeLinks(links.map(link => link.id))}
          onCancel={() => setConfirming(null)}
          data-sharing-confirm="links-off"
        />
      ) : (
        <Box display="flex" alignItems="center" gap={2} px={2} minHeight="48px">
          <IconFace
            icon={GeneralIcon}
            tone={general === 'restricted' ? 'muted' : 'success'}
          />
          <Box display="grid" flex={1} minWidth={0}>
            {chooses ? (
              <Box display="flex" alignItems="center" gap={1}>
                <RoleMenu
                  value={general}
                  options={[
                    { level: 'restricted', label: generalWords.restricted },
                    ...(allowLinks
                      ? [{ level: 'link', label: generalWords.link }]
                      : []),
                    ...(allowPublic
                      ? [{ level: 'public', label: generalWords.public }]
                      : []),
                  ]}
                  label="General access"
                  disabled={!canEdit || Boolean(linkBusy)}
                  onChange={onGeneral}
                  data-testid="sharing-general"
                  style={{ marginLeft: -4, fontWeight: 600, maxWidth: 220 }}
                />
                {linkBusy === 'new' && <Spinner size="small" />}
              </Box>
            ) : (
              <Text sx={{ fontSize: 1, fontWeight: 600, lineHeight: '20px' }}>
                {generalWords[general]}
              </Text>
            )}
            <Text sx={{ fontSize: 0, color: 'fg.muted', lineHeight: '16px' }}>
              {generalDetail}
            </Text>
          </Box>
          {general === 'link' && (
            <RoleText>{levelLabels.view || 'Can view'}</RoleText>
          )}
          {general === 'link' && links.length === 1
            ? copyButton(links[0].id, links[0].url, true)
            : general !== 'link' && resourceUrl
              ? copyButton('resource', resourceUrl, true)
              : null}
        </Box>
      )}
      {allowLinks && links.length > 0 && (
        <Box as="ul" m={0} p={0} display="grid" data-sharing-links>
          {links.map(link =>
            confirming?.what === 'link-off' && confirming.id === link.id ? (
              <Box as="li" key={link.id} listStyle="none">
                <ConfirmInPlace
                  question="Turn this link off? It stops working at once, for everyone who has it."
                  confirm="Turn off"
                  busy={linkBusy === 'off'}
                  onConfirm={() => void revokeLinks([link.id])}
                  onCancel={() => setConfirming(null)}
                  data-sharing-confirm="link-off"
                />
              </Box>
            ) : (
              <Box
                as="li"
                key={link.id}
                listStyle="none"
                display="flex"
                alignItems="center"
                gap={2}
                pl="44px"
                pr={2}
                minHeight="32px"
                data-sharing-link={link.id}
              >
                <Box color="fg.muted" display="inline-flex" flexShrink={0}>
                  <LinkIcon size={14} />
                </Box>
                <Text
                  title={link.url}
                  sx={{
                    fontFamily: 'mono',
                    fontSize: 0,
                    flex: 1,
                    minWidth: 0,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {link.url}
                </Text>
                <Text
                  sx={{ fontSize: 0, color: 'fg.muted', whiteSpace: 'nowrap' }}
                >
                  {expiryLabelOf(link.expiresAt)}
                </Text>
                {links.length > 1 && copyButton(link.id, link.url)}
                <RemoveButton
                  label="Turn this link off"
                  disabled={!canEdit || Boolean(linkBusy)}
                  onClick={() =>
                    setConfirming({ what: 'link-off', id: link.id })
                  }
                />
              </Box>
            ),
          )}
          {
            <Box as="li" listStyle="none" pl="40px">
              <RoleMenu
                value=""
                held="Add a link that lasts…"
                options={LINK_EXPIRY_OPTIONS.map(option => ({
                  level: String(option.days),
                  label: option.label,
                }))}
                label="Add a link that lasts"
                disabled={!canEdit || Boolean(linkBusy)}
                onChange={days =>
                  void createLink(days === 'null' ? null : Number(days))
                }
                data-testid="sharing-add-link"
                style={{ color: 'var(--fgColor-muted)', maxWidth: 220 }}
              />
            </Box>
          }
        </Box>
      )}
      {linkError && (
        <Problem
          title="The link was not changed"
          detail={linkError}
          onDismiss={() => setLinkError(null)}
          data-sharing-link-error
        />
      )}
    </Box>
  );

  const content = (
    <Box display="flex" flexDirection="column" gap={3} data-sharing-panel>
      {!online && (
        <Box
          role="status"
          display="flex"
          alignItems="center"
          gap={2}
          px={3}
          py={2}
          borderRadius={2}
          bg="attention.subtle"
          data-sharing-offline
        >
          <AlertIcon size={16} />
          <Text sx={{ fontSize: 1 }}>
            You are offline. The sharing can be changed again once you are back
            online.
          </Text>
        </Box>
      )}
      {phase === 'ready' && notManaged !== null && (
        <Box
          display="flex"
          alignItems="center"
          gap={2}
          px={3}
          py={2}
          borderRadius={2}
          bg="canvas.subtle"
          color="fg.muted"
          data-sharing-not-managed
        >
          <LockIcon size={16} />
          <Text sx={{ fontSize: 1, color: 'fg.default' }}>
            You can open this {what}, not change who has access. {notManaged}
          </Text>
        </Box>
      )}
      {addField}
      {people}
      {generalAccess}
      {phase === 'ready' && !canManage && resourceUrl && (
        <Box
          display="flex"
          alignItems="center"
          gap={2}
          px={2}
          minHeight="48px"
          data-sharing-own-link
        >
          <IconFace icon={LinkIcon} />
          <Box display="grid" flex={1} minWidth={0}>
            <Text sx={{ fontSize: 1, fontWeight: 600, lineHeight: '20px' }}>
              Link to this {what}
            </Text>
            <Text sx={{ fontSize: 0, color: 'fg.muted', lineHeight: '16px' }}>
              It opens for the people who have access.
            </Text>
          </Box>
          {copyButton('resource', resourceUrl, true)}
        </Box>
      )}
    </Box>
  );

  if (displayMode === 'inline') {
    return (
      <Card display="block" border shadow="none" p={3}>
        {content}
      </Card>
    );
  }

  return (
    <Dialog
      title={title}
      subtitle={where}
      onClose={onClose}
      width="xlarge"
      initialFocusRef={inputRef as React.RefObject<HTMLElement>}
      footerButtons={[
        { buttonType: 'primary', content: 'Done', onClick: onClose },
      ]}
    >
      {content}
    </Dialog>
  );
}

export default ShareAccessComponent;
