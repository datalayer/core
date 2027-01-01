/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * TanStack Query-based cache hook for Datalayer API
 * for automatic cache management, background refetching,
 * and optimistic updates.
 *
 * - Automatic cache management (no manual Map objects)
 * - Built-in loading/error states
 * - Automatic refetching and deduplication
 * - Optimistic updates support
 * - Better TypeScript inference
 * - React Query DevTools integration
 *
 * @example
 * ```tsx
 * const { useUser, useUpdateUser } = useCache2();
 *
 * function UserProfile({ userId }: { userId: string }) {
 *   const { data: user, isPending, isError, error } = useUser(userId);
 *   const updateUser = useUpdateUser();
 *
 *   if (isPending) return <Spinner />;
 *   if (isError) return <Error message={error.message} />;
 *
 *   return (
 *     <div>
 *       <h1>{user.displayName}</h1>
 *       <button onClick={() => updateUser.mutate({ email: 'new@email.com' })}>
 *         Update Email
 *       </button>
 *     </div>
 *   );
 * }
 * ```
 */

import {
  useInfiniteQuery,
  useQuery,
  useQueries,
  useMutation,
  useQueryClient,
  QueryClient,
  UseQueryOptions,
  UseMutationOptions,
} from '@tanstack/react-query';
import {
  BOOTSTRAP_USER_ONBOARDING,
  IAnyOrganization,
  IContact,
  IIAMProviderName,
  IIAMToken,
  IMFAStatus,
  IOrganization,
  IOrganizationMember,
  ISchool,
  ISecret,
  IStudent,
  ITeam,
  IUser,
  IUserOnboarding,
  IUserSettings,
  IUserSignIn,
  asContact,
  asInvite,
  asOrganization,
  asSecret,
  asTeam,
  asToken,
  asUser,
  usageRuntimeEngineOf,
  type UsageRuntimeEngine,
} from '../models';
// Content/runtime model types live in @datalayer/agent-runtimes. The core cache
// still fetches this data over raw HTTP, so the types are kept loose here to
// avoid depending on the content models.
type IAnySpace = any;
type IAssignment = any;
type ICell = any;
type ICourse = any;
type IDocument = any;
type IDeck = any;
type IBoard = any;
type IEnvironment = any;
type IExercise = any;
type ILesson = any;
type INotebook = any;
type ISpaceItem = any;
type IStudentItem = any;
import {
  BOARD_SPEC_CONTENT_TYPE,
  parseBoardSpec,
  stringifyBoardSpec,
} from './boardSpec';
import { asSpace } from './cacheConverters';
import {
  DECK_SPEC_CONTENT_TYPE,
  parseDeckSpec,
  stringifyDeckSpec,
} from './deckSpec';
import { libraryAppFieldsOf } from './libraryApp';
import { unlinkIAMProvider } from './unlinkIAMProvider';
import { useCoreStore, useIAMStore, profileStore } from '../state';
import { asDisplayName, namesAsInitials, asArray } from '../utils';
import { useDatalayer } from './useDatalayer';
import { useAuthorization } from './useAuthorization';
import { useUploadForm } from './useUpload';

import { OUTPUTSHOT_PLACEHOLDER_DEFAULT_SVG } from './assets';
import { forgetSessionState } from '../state/sessionEnd';

// ============================================================================
// Types
// ============================================================================

export type CacheProps = {
  loginRoute?: string;
};

/** A deck's video, as Spacer keeps it with the deck (`GET /decks/{id}/video`). */
export type SavedDeckVideo = {
  /** Signed: plays it for `expiresIn` seconds. */
  url: string;
  /** Signed: downloads it as `<deck name>.mp4`. */
  downloadUrl: string;
  /** Signed: its first frame, a PNG. */
  posterUrl: string;
  /** Its captions, as WebVTT text. */
  captions: string;
  width: number;
  height: number;
  bytes: number;
  madeAt: string;
  madeBy: string;
  /** When the deck was last edited, if it says. */
  editedAt: string;
  /** The deck has been edited since the video was made. */
  stale: boolean;
  expiresIn: number;
};

/** How something shared reached the caller. */
export type SharedVia = 'direct' | 'team' | 'organization' | 'space';

/** What the caller may do with something shared with them. */
export type SharedRole = 'view' | 'update' | 'execute';

/** The types of item a "shared with me" listing may be asked for. */
export type SharedItemType =
  'notebook' | 'document' | 'deck' | 'spreadsheet' | 'board';

/** A notebook, document, deck, spreadsheet or board somebody shared with the caller. */
export type SharedItem = {
  uid: string;
  type: SharedItemType;
  name: string;
  /** The space it is in, when that space is shared with the caller. */
  spaceUid: string | null;
  spaceName: string | null;
  /** Where its space's pages are: `/<accountHandle>/<spaceHandle>`. */
  spaceHandle: string | null;
  accountHandle: string | null;
  ownerUid: string;
  ownerHandle: string;
  updatedAt: string | null;
  via: SharedVia;
  role: SharedRole;
};

/** A space somebody shared with the caller. */
export type SharedSpace = {
  uid: string;
  type: 'space';
  name: string;
  handle: string;
  variant: string;
  ownerUid: string;
  ownerHandle: string;
  organizationHandle: string;
  teamHandle: string;
  /** The account its pages are under: its organization, else its owner. */
  accountHandle: string;
  updatedAt: string | null;
  via: Exclude<SharedVia, 'space'>;
  role: SharedRole;
};

/** A page of Spacer's `GET /sharing/shared-with-me`. */
export type SharedWithMePage = {
  items: SharedItem[];
  spaces: SharedSpace[];
  /** `null` after the last page. */
  nextCursor: string | null;
  /** How many there are of each type, whatever the page and the type asked. */
  counts: Record<SharedItemType | 'space', number>;
};

/** What a "shared with me" listing is narrowed to. */
export type SharedWithMeScope = {
  type?: SharedItemType;
  /** Only what is named with every one of these words. */
  text?: string;
  /** The items of a page (50 when left out). */
  limit?: number;
};

/**
 * The users registered per UTC day, over every user
 * (`GET /api/iam/v1/users/registrations`, a platform admin's): by their join
 * date, else their account's creation, counted by Solr.
 */
export type UserRegistrations = {
  /** The days someone registered on, in order; a day with none is absent. */
  days: { day: string; count: number }[];
  /** Every user. */
  total: number;
  /** The users with neither date, whom no day counts. */
  undated: number;
};

export type ISearchOpts = {
  q: string;
  types: string[];
  max: number;
  public: boolean;
};

// Kept for potential future use

// Default query options for all queries
const DEFAULT_QUERY_OPTIONS = {
  staleTime: 5 * 60 * 1000, // 5 minutes
  gcTime: 10 * 60 * 1000, // 10 minutes
  retry: 1,
  refetchOnMount: false, // Don't refetch on mount if data is still fresh
  refetchOnWindowFocus: true,
  refetchOnReconnect: true,
  // Ensure queries prioritize cache over network when data is fresh
  networkMode: 'online' as const,
};

/**
 * A list of what a space holds — all of it, or the items of one type. Every
 * such list takes these options (`spaceListsRefetchOnMount.unit.test.ts`
 * holds them to it). Refetched every time a page mounts it: an item
 * created elsewhere — a cell has no create mutation here to clear this cache —
 * would otherwise stay missing from the list for the five minutes the default
 * options keep it fresh, and coming back to the list is exactly when somebody
 * looks for it.
 */
const LIST_QUERY_OPTIONS = {
  ...DEFAULT_QUERY_OPTIONS,
  refetchOnMount: 'always' as const,
};

/**
 * Refresh what a visitor sees, not just what the editor is looking at.
 *
 * `invalidateQueries` marks queries stale and refetches the **active** ones —
 * the ones some mounted component is watching. Everything else is left to
 * refetch when it is next mounted, which is the usual and correct behaviour
 * and does not work here.
 *
 * It does not work because the app's `QueryClient` is built with
 * `refetchOnMount: false`. A query that mounts holding stale data renders it
 * and asks for nothing. So an administrator on `/admin/library/featured`
 * would reorder the ribbon, watch the admin list reorder itself correctly —
 * that query is active — and then find the home page still showing the old
 * order, because the ribbon was not mounted when the invalidation happened
 * and would not ask again when it was. Only a full page reload, which throws
 * the whole cache away, put it right.
 *
 * `refetchType: 'all'` fetches the inactive ones too, there and then. It
 * belongs on the handful of mutations that change what somebody *else's*
 * screen shows, and nowhere else: for an ordinary edit, refetching every
 * dormant query in the cache is a burst of requests for pages nobody is on.
 */
const invalidateEverywhere = (
  client: QueryClient,
  queryKey: readonly unknown[],
): void => {
  void client.invalidateQueries({ queryKey, refetchType: 'all' });
};

/**
 * Forget everything a session was told, without orphaning what is on screen.
 *
 * `queryClient.clear()` is the obvious way to end a session and the wrong
 * one. It destroys the query objects themselves, and an observer whose query
 * is destroyed while its fetch is in flight is never answered and never asks
 * again: it sits at `isLoading` for as long as the page stays open.
 *
 * Signing out is exactly that race. Ending the session swaps the whole tree
 * for the anonymous one, which mounts the home page and starts fetching the
 * featured ribbon; the logout response then lands on top of that fetch. The
 * ribbon stayed a row of empty placeholders until the reader reloaded.
 *
 * So: drop what nobody is looking at, and reset what is on screen. A reset
 * forgets the answer the person who has left was given and asks the question
 * again as whoever is here now, which is what signing out means for a page
 * that is still open.
 */
export const forgetSession = (client: QueryClient): void => {
  client.removeQueries({ type: 'inactive' });
  client.resetQueries({ type: 'active' });
};

/**
 * After an artifact is renamed: show its new name wherever it is read.
 *
 * An artifact is named in its own family (its detail, the lists of its type),
 * in the library (`items`) and in the lists of what a space holds
 * (`['spaces', …, 'items']`). What is on screen is asked again. What is not
 * is dropped rather than fetched: `refetchOnMount: false` would show it stale
 * when its page opens, and fetching every dormant list for a rename is a burst
 * of requests for pages nobody is on. An artifact's `model` is its content,
 * which a rename does not change.
 */
export const refreshRenamedArtifact = (
  client: QueryClient,
  family: readonly unknown[],
): void => {
  const namesIt = ({ queryKey }: { queryKey: readonly unknown[] }): boolean => {
    const last = queryKey[queryKey.length - 1];
    return (
      (queryKey[0] === family[0] && last !== 'model') ||
      queryKey[0] === 'items' ||
      (queryKey[0] === 'spaces' && last === 'items')
    );
  };
  client.removeQueries({
    // Mounted or being fetched, a query is still waited for.
    predicate: query =>
      namesIt(query) &&
      query.getObserversCount() === 0 &&
      query.state.fetchStatus === 'idle',
  });
  void client.invalidateQueries({ predicate: namesIt });
};

// ============================================================================
// Query Key Factories
// ============================================================================

/**
 * Centralized query key factories for all entities
 * Following TanStack Query best practices for key structure
 * @see https://tanstack.com/query/latest/docs/framework/react/guides/query-keys
 */
export const queryKeys = {
  // Contents catalog
  contents: {
    all: () => ['contents'] as const,
    sources: () => [...queryKeys.contents.all(), 'sources'] as const,
    capabilities: () => [...queryKeys.contents.all(), 'capabilities'] as const,
    sourceList: (filters?: {
      kind?: string;
      cursor?: string;
      limit?: number;
    }) => [...queryKeys.contents.sources(), 'list', filters ?? {}] as const,
    source: (sourceUid: string) =>
      [...queryKeys.contents.sources(), 'detail', sourceUid] as const,
    sourceSharing: (sourceUid: string) =>
      [...queryKeys.contents.source(sourceUid), 'sharing'] as const,
    datasetRevisions: (sourceUid: string) =>
      [...queryKeys.contents.source(sourceUid), 'revisions'] as const,
    datasetRevision: (sourceUid: string, revisionUid: string) =>
      [...queryKeys.contents.datasetRevisions(sourceUid), revisionUid] as const,
    datasetPublications: (sourceUid: string) =>
      [...queryKeys.contents.source(sourceUid), 'publications'] as const,
    publishedDatasets: () =>
      [...queryKeys.contents.all(), 'publications', 'datasets'] as const,
    cloudObjects: (sourceUid: string, prefix?: string, cursor?: string) =>
      [
        ...queryKeys.contents.source(sourceUid),
        'cloud',
        'objects',
        prefix ?? '',
        cursor ?? '',
      ] as const,
    credentialDiagnostics: (sourceUid: string) =>
      [...queryKeys.contents.source(sourceUid), 'diagnostics'] as const,
    homeFolder: () => [...queryKeys.contents.sources(), 'user-folder'] as const,
    homeFolderQuota: () =>
      [...queryKeys.contents.homeFolder(), 'quota'] as const,
    homeFolderObjects: (filters?: {
      prefix?: string;
      cursor?: string;
      limit?: number;
      order?: 'path' | 'updated';
    }) =>
      [
        ...queryKeys.contents.homeFolder(),
        'objects',
        'list',
        filters ?? {},
      ] as const,
    homeFolderObject: (path: string) =>
      [...queryKeys.contents.homeFolder(), 'objects', 'stat', path] as const,
    homeFolderObjectVersions: (objectUid: string, cursor?: string) =>
      [
        ...queryKeys.contents.homeFolder(),
        'objects',
        objectUid,
        'versions',
        cursor ?? '',
      ] as const,
    operations: () => [...queryKeys.contents.all(), 'operations'] as const,
    operation: (operationUid: string) =>
      [...queryKeys.contents.operations(), operationUid] as const,
    transfers: () => [...queryKeys.contents.all(), 'transfers'] as const,
    transferList: (filters?: {
      active?: boolean;
      cursor?: string;
      limit?: number;
    }) => [...queryKeys.contents.transfers(), 'list', filters ?? {}] as const,
    transfer: (transferUid: string) =>
      [...queryKeys.contents.transfers(), transferUid] as const,
    syncSessions: () => [...queryKeys.contents.all(), 'sync'] as const,
    syncSessionList: (filters?: {
      active?: boolean;
      cursor?: string;
      limit?: number;
    }) =>
      [...queryKeys.contents.syncSessions(), 'list', filters ?? {}] as const,
    syncSession: (sessionUid: string) =>
      [...queryKeys.contents.syncSessions(), sessionUid] as const,
    syncConflicts: (sessionUid: string) =>
      [...queryKeys.contents.syncSession(sessionUid), 'conflicts'] as const,
    attachments: () => [...queryKeys.contents.all(), 'attachments'] as const,
    attachmentList: (filters?: {
      sandboxUid?: string;
      sourceUid?: string;
      active?: boolean;
    }) => [...queryKeys.contents.attachments(), 'list', filters ?? {}] as const,
    attachmentManifest: (sandboxUid: string) =>
      [...queryKeys.contents.attachments(), 'manifest', sandboxUid] as const,
    // The session of one attachment lives under the attachments key on
    // purpose: revoking or refreshing an attachment refreshes its bridge.
    bridgeSession: (attachmentUid: string) =>
      [...queryKeys.contents.attachments(), 'bridge', attachmentUid] as const,
    bridges: () => [...queryKeys.contents.all(), 'bridges'] as const,
    bridgeList: (filters?: { active?: boolean }) =>
      [...queryKeys.contents.bridges(), 'list', filters ?? {}] as const,
    bridge: (bridgeUid: string) =>
      [...queryKeys.contents.bridges(), bridgeUid] as const,
    // What a running Runtime has mounted. Under the Contents key rather than
    // a Runtimes one because attaching and detaching a source is what changes
    // it, and those invalidate from here.
    runtimeMounts: (runtimeName: string) =>
      [...queryKeys.contents.all(), 'runtime-mounts', runtimeName] as const,
    mcpTools: (sourceUid: string) =>
      [...queryKeys.contents.source(sourceUid), 'mcp', 'tools'] as const,
    mcpSessions: () => [...queryKeys.contents.all(), 'mcp-sessions'] as const,
    mcpSessionList: (filters?: { sourceUid?: string; active?: boolean }) =>
      [...queryKeys.contents.mcpSessions(), 'list', filters ?? {}] as const,
    mcpSession: (sessionUid: string) =>
      [...queryKeys.contents.mcpSessions(), sessionUid] as const,
    mcpCalls: (sessionUid: string) =>
      [...queryKeys.contents.mcpSession(sessionUid), 'calls'] as const,
    mcpCall: (sessionUid: string, callUid: string) =>
      [...queryKeys.contents.mcpCalls(sessionUid), callUid] as const,
    mcpApprovals: () => [...queryKeys.contents.all(), 'mcp-approvals'] as const,
    mcpApprovalList: (filters?: { status?: string; sourceUid?: string }) =>
      [...queryKeys.contents.mcpApprovals(), 'list', filters ?? {}] as const,
    datasourceSchema: (sourceUid: string) =>
      [
        ...queryKeys.contents.source(sourceUid),
        'datasource',
        'schema',
      ] as const,
    datasourceCapabilities: (sourceUid: string) =>
      [
        ...queryKeys.contents.source(sourceUid),
        'datasource',
        'capabilities',
      ] as const,
    datasourceQueries: (sourceUid: string) =>
      [...queryKeys.contents.source(sourceUid), 'queries'] as const,
    // A query is addressed by its own uid, not under its source: a
    // notebook reconnects to one by uid alone.
    queries: () => [...queryKeys.contents.all(), 'queries'] as const,
    query: (queryUid: string) =>
      [...queryKeys.contents.queries(), queryUid] as const,
    dataserverStatus: (sourceUid: string) =>
      [
        ...queryKeys.contents.source(sourceUid),
        'dataserver',
        'status',
      ] as const,
  },

  // The Jupyter MCP Server: what the agents did, and what they may do
  mcp: {
    all: () => ['mcp'] as const,
    tasks: () => [...queryKeys.mcp.all(), 'tasks'] as const,
    taskList: (filters?: object) =>
      [...queryKeys.mcp.tasks(), 'list', filters ?? {}] as const,
    task: (taskUid: string) => [...queryKeys.mcp.tasks(), taskUid] as const,
    notebookTasks: (notebookUid: string, filters?: object) =>
      [
        ...queryKeys.mcp.tasks(),
        'notebook',
        notebookUid,
        filters ?? {},
      ] as const,
    bindings: () => [...queryKeys.mcp.all(), 'bindings'] as const,
    bindingList: (filters?: object) =>
      [...queryKeys.mcp.bindings(), 'list', filters ?? {}] as const,
    activity: (filters?: object) =>
      [...queryKeys.mcp.all(), 'activity', filters ?? {}] as const,
    audit: () => [...queryKeys.mcp.all(), 'audit'] as const,
    auditList: (filters?: object) =>
      [...queryKeys.mcp.audit(), 'list', filters ?? {}] as const,
    policy: (filters?: object) =>
      [...queryKeys.mcp.all(), 'policy', filters ?? {}] as const,
    connectedAgents: () =>
      [...queryKeys.mcp.all(), 'connected-agents'] as const,
    // Service agents are an organization's, never an account's: two
    // organizations' lists must not share a cache entry.
    serviceAgents: (orgUid: string) =>
      [...queryKeys.mcp.all(), 'service-agents', orgUid] as const,
    // The layer IAM stores, keyed by the scope *and* the subject: an
    // organization's policy and a team's are different documents, and a
    // shared entry would show one under the other's name.
    policyLayer: (scope: string, subjectUid: string) =>
      [...queryKeys.mcp.all(), 'policy-layer', scope, subjectUid] as const,
    alertRules: (orgUid: string) =>
      [...queryKeys.mcp.all(), 'alert-rules', orgUid] as const,
    identityProviders: (orgUid: string) =>
      [...queryKeys.mcp.all(), 'identity-providers', orgUid] as const,
    scimTokens: (orgUid: string) =>
      [...queryKeys.mcp.all(), 'scim-tokens', orgUid] as const,
    // Keyed by scope *and* subject, like `policyLayer`: an organization's
    // admitted clients and a team's are different lists, and a shared entry
    // would show one under the other's name.
    admittedClients: (scope: string, subjectUid: string) =>
      [...queryKeys.mcp.all(), 'admitted-clients', scope, subjectUid] as const,
    forwarding: (orgUid: string) =>
      [...queryKeys.mcp.all(), 'audit-forwarding', orgUid] as const,
    auditSettings: (orgUid: string) =>
      [...queryKeys.mcp.all(), 'audit-settings', orgUid] as const,
    organizationTeams: (orgUid: string) =>
      [...queryKeys.mcp.all(), 'organization-teams', orgUid] as const,
    // Observability, over the OTEL service, keyed by the task it describes.
    trace: (taskUid: string) =>
      [...queryKeys.mcp.task(taskUid), 'trace'] as const,
    // A trace named directly: a synchronous call has one and no task.
    traceById: (traceId: string) =>
      [...queryKeys.mcp.all(), 'traces', traceId] as const,
    logs: (taskUid: string) =>
      [...queryKeys.mcp.task(taskUid), 'logs'] as const,
    metrics: (filters?: object) =>
      [...queryKeys.mcp.all(), 'metrics', filters ?? {}] as const,
    operations: () => [...queryKeys.mcp.all(), 'operations'] as const,
    workers: () => [...queryKeys.mcp.operations(), 'workers'] as const,
    workflows: () => [...queryKeys.mcp.operations(), 'workflows'] as const,
    gatewayVersion: () => [...queryKeys.mcp.all(), 'version'] as const,
    // The Enterprise console: one answer per organization, narrowed by team.
    orgOverview: (orgUid: string, filters?: object) =>
      [
        ...queryKeys.mcp.all(),
        'organizations',
        orgUid,
        'overview',
        filters ?? {},
      ] as const,
    orgUsage: (orgUid: string, filters?: object) =>
      [
        ...queryKeys.mcp.all(),
        'organizations',
        orgUid,
        'usage',
        filters ?? {},
      ] as const,
  },

  // Authentication & Profile
  auth: {
    me: () => ['auth', 'me'] as const,
    whoami: () => ['auth', 'whoami'] as const,
  },

  // Users
  users: {
    all: () => ['users'] as const,
    lists: () => [...queryKeys.users.all(), 'list'] as const,
    list: (filters?: string) =>
      [...queryKeys.users.lists(), { filters }] as const,
    details: () => [...queryKeys.users.all(), 'detail'] as const,
    detail: (id: string) => [...queryKeys.users.details(), id] as const,
    byHandle: (handle: string) =>
      [...queryKeys.users.all(), 'handle', handle] as const,
    publicProfileByHandle: (handle: string) =>
      [...queryKeys.users.all(), 'public-profile', handle] as const,
    search: (pattern: string) =>
      [...queryKeys.users.all(), 'search', pattern] as const,
    registrations: () => [...queryKeys.users.all(), 'registrations'] as const,
    bulk: (userIdsKey: string) =>
      [...queryKeys.users.all(), 'bulk', userIdsKey] as const,
    settings: (userId: string) =>
      [...queryKeys.users.detail(userId), 'settings'] as const,
    onboarding: (userId: string) =>
      [...queryKeys.users.detail(userId), 'onboarding'] as const,
    surveys: (userId: string) =>
      [...queryKeys.users.detail(userId), 'surveys'] as const,
    credits: (userId: string) =>
      [...queryKeys.users.detail(userId), 'credits'] as const,
  },

  // Organizations
  organizations: {
    all: () => ['organizations'] as const,
    lists: () => [...queryKeys.organizations.all(), 'list'] as const,
    details: () => [...queryKeys.organizations.all(), 'detail'] as const,
    detail: (id: string) => [...queryKeys.organizations.details(), id] as const,
    byHandle: (handle: string) =>
      [...queryKeys.organizations.all(), 'handle', handle] as const,
    publicProfileByHandle: (handle: string) =>
      [...queryKeys.organizations.all(), 'public-profile', handle] as const,
    userOrgs: () => [...queryKeys.organizations.all(), 'user'] as const,
    members: (orgId: string) =>
      [...queryKeys.organizations.detail(orgId), 'members'] as const,
    pluginsOff: (orgId: string) =>
      [...queryKeys.organizations.detail(orgId), 'plugins-off'] as const,
  },

  // Teams
  teams: {
    all: () => ['teams'] as const,
    details: () => [...queryKeys.teams.all(), 'detail'] as const,
    detail: (id: string) => [...queryKeys.teams.details(), id] as const,
    byHandle: (handle: string) =>
      [...queryKeys.teams.all(), 'handle', handle] as const,
    byOrganization: (orgId: string) =>
      [...queryKeys.teams.all(), 'organization', orgId] as const,
    members: (teamId: string) =>
      [...queryKeys.teams.detail(teamId), 'members'] as const,
  },

  // Spaces
  spaces: {
    all: () => ['spaces'] as const,
    details: () => [...queryKeys.spaces.all(), 'detail'] as const,
    detail: (id: string) => [...queryKeys.spaces.details(), id] as const,
    byHandle: (handle: string) =>
      [...queryKeys.spaces.all(), 'handle', handle] as const,
    byOrganization: (orgId: string) =>
      [...queryKeys.spaces.all(), 'organization', orgId] as const,
    orgSpaceByHandle: (orgId: string, handle: string) =>
      [
        ...queryKeys.spaces.all(),
        'organization',
        orgId,
        'handle',
        handle,
      ] as const,
    byOrganizationAndHandle: (orgHandle: string, spaceHandle: string) =>
      [
        ...queryKeys.spaces.all(),
        'organization',
        orgHandle,
        'space',
        spaceHandle,
      ] as const,
    userSpaces: () => [...queryKeys.spaces.all(), 'user'] as const,
    items: (spaceId: string) =>
      [...queryKeys.spaces.detail(spaceId), 'items'] as const,
    members: (spaceId: string) =>
      [...queryKeys.spaces.detail(spaceId), 'members'] as const,
  },

  // Notebooks
  notebooks: {
    all: () => ['notebooks'] as const,
    details: () => [...queryKeys.notebooks.all(), 'detail'] as const,
    detail: (id: string) => [...queryKeys.notebooks.details(), id] as const,
    bySpace: (spaceId: string) =>
      [...queryKeys.notebooks.all(), 'space', spaceId] as const,
    model: (notebookId: string) =>
      [...queryKeys.notebooks.detail(notebookId), 'model'] as const,
  },

  // Documents
  documents: {
    all: () => ['documents'] as const,
    details: () => [...queryKeys.documents.all(), 'detail'] as const,
    detail: (id: string) => [...queryKeys.documents.details(), id] as const,
    bySpace: (spaceId: string) =>
      [...queryKeys.documents.all(), 'space', spaceId] as const,
    model: (documentId: string) =>
      [...queryKeys.documents.detail(documentId), 'model'] as const,
  },

  // Decks
  decks: {
    all: () => ['decks'] as const,
    details: () => [...queryKeys.decks.all(), 'detail'] as const,
    detail: (id: string) => [...queryKeys.decks.details(), id] as const,
    bySpace: (spaceId: string) =>
      [...queryKeys.decks.all(), 'space', spaceId] as const,
    model: (deckId: string) =>
      [...queryKeys.decks.detail(deckId), 'model'] as const,
    /** Under the detail: saving the deck refreshes whether it is stale. */
    video: (deckId: string) =>
      [...queryKeys.decks.detail(deckId), 'video'] as const,
  },
  // Boards
  boards: {
    all: () => ['boards'] as const,
    details: () => [...queryKeys.boards.all(), 'detail'] as const,
    detail: (id: string) => [...queryKeys.boards.details(), id] as const,
    bySpace: (spaceId: string) =>
      [...queryKeys.boards.all(), 'space', spaceId] as const,
    model: (boardId: string) =>
      [...queryKeys.boards.detail(boardId), 'model'] as const,
  },

  // Spreadsheets: `@datalayer/cells` workbooks, kept as items of a space.
  spreadsheets: {
    all: () => ['spreadsheets'] as const,
    details: () => [...queryKeys.spreadsheets.all(), 'detail'] as const,
    detail: (id: string) => [...queryKeys.spreadsheets.details(), id] as const,
    bySpace: (spaceId: string) =>
      [...queryKeys.spreadsheets.all(), 'space', spaceId] as const,
  },

  // Cells
  cells: {
    all: () => ['cells'] as const,
    details: () => [...queryKeys.cells.all(), 'detail'] as const,
    detail: (id: string) => [...queryKeys.cells.details(), id] as const,
    bySpace: (spaceId: string) =>
      [...queryKeys.cells.all(), 'space', spaceId] as const,
  },

  // Lessons
  lessons: {
    all: () => ['lessons'] as const,
    details: () => [...queryKeys.lessons.all(), 'detail'] as const,
    detail: (id: string) => [...queryKeys.lessons.details(), id] as const,
    bySpace: (spaceId: string) =>
      [...queryKeys.lessons.all(), 'space', spaceId] as const,
  },

  // Exercises
  exercises: {
    all: () => ['exercises'] as const,
    details: () => [...queryKeys.exercises.all(), 'detail'] as const,
    detail: (id: string) => [...queryKeys.exercises.details(), id] as const,
    bySpace: (spaceId: string) =>
      [...queryKeys.exercises.all(), 'space', spaceId] as const,
  },

  // Assignments
  assignments: {
    all: () => ['assignments'] as const,
    details: () => [...queryKeys.assignments.all(), 'detail'] as const,
    detail: (id: string) => [...queryKeys.assignments.details(), id] as const,
    bySpace: (spaceId: string) =>
      [...queryKeys.assignments.all(), 'space', spaceId] as const,
    forStudent: (assignmentId: string, courseId: string, studentId: string) =>
      [
        ...queryKeys.assignments.detail(assignmentId),
        'course',
        courseId,
        'student',
        studentId,
      ] as const,
    studentVersion: (assignmentId: string) =>
      [
        ...queryKeys.assignments.detail(assignmentId),
        'studentVersion',
      ] as const,
  },

  // Environments
  environments: {
    all: () => ['environments'] as const,
    details: () => [...queryKeys.environments.all(), 'detail'] as const,
    detail: (id: string) => [...queryKeys.environments.details(), id] as const,
    bySpace: (spaceId: string) =>
      [...queryKeys.environments.all(), 'space', spaceId] as const,
  },

  // Secrets
  secrets: {
    all: () => ['secrets'] as const,
    details: () => [...queryKeys.secrets.all(), 'detail'] as const,
    detail: (id: string) => [...queryKeys.secrets.details(), id] as const,
  },

  // Tokens
  tokens: {
    all: () => ['tokens'] as const,
    details: () => [...queryKeys.tokens.all(), 'detail'] as const,
    detail: (id: string) => [...queryKeys.tokens.details(), id] as const,
  },

  // Contacts
  contacts: {
    all: () => ['contacts'] as const,
    lists: () => [...queryKeys.contacts.all(), 'list'] as const,
    details: () => [...queryKeys.contacts.all(), 'detail'] as const,
    detail: (id: string) => [...queryKeys.contacts.details(), id] as const,
    byHandle: (handle: string) =>
      [...queryKeys.contacts.all(), 'handle', handle] as const,
    search: (query: string) =>
      [...queryKeys.contacts.all(), 'search', query] as const,
  },

  // Invites
  invites: {
    all: () => ['invites'] as const,
    byToken: (token: string) =>
      [...queryKeys.invites.all(), 'token', token] as const,
    byAccount: (accountId: string) =>
      [...queryKeys.invites.all(), 'account', accountId] as const,
  },

  // Courses
  courses: {
    all: () => ['courses'] as const,
    details: () => [...queryKeys.courses.all(), 'detail'] as const,
    detail: (id: string) => [...queryKeys.courses.details(), id] as const,
    public: () => [...queryKeys.courses.all(), 'public'] as const,
    instructor: (instructorId: string) =>
      [...queryKeys.courses.all(), 'instructor', instructorId] as const,
    enrollments: () =>
      [...queryKeys.courses.all(), 'enrollments', 'me'] as const,
    students: (courseId: string) =>
      [...queryKeys.courses.detail(courseId), 'students'] as const,
    student: (courseId: string, studentId: string) =>
      [...queryKeys.courses.detail(courseId), 'student', studentId] as const,
  },

  // Schools
  schools: {
    all: () => ['schools'] as const,
  },

  // Inbounds
  inbounds: {
    all: () => ['inbounds'] as const,
    detail: (id: string) => [...queryKeys.inbounds.all(), id] as const,
    byHandle: (handle: string) =>
      [...queryKeys.inbounds.all(), 'handle', handle] as const,
  },

  // Outbounds
  outbounds: {
    all: () => ['outbounds'] as const,
    detail: (id: string) => [...queryKeys.outbounds.all(), id] as const,
  },

  // Items (generic)
  items: {
    all: () => ['items'] as const,
    public: () => [...queryKeys.items.all(), 'public'] as const,
    publicItem: (uid: string) =>
      [...queryKeys.items.all(), 'public', uid] as const,
    bySpace: (spaceId: string) =>
      [...queryKeys.items.all(), 'space', spaceId] as const,
    search: (opts: ISearchOpts) =>
      [...queryKeys.items.all(), 'search', opts] as const,
    sharedWithMe: (type: string, text: string) =>
      [...queryKeys.items.all(), 'shared-with-me', type, text] as const,
    // The library: what the home page, the profile pages and "my orbits"
    // read, each invalidated by the mutation that changes it.
    featured: () => [...queryKeys.items.all(), 'featured'] as const,
    orbits: () => [...queryKeys.items.all(), 'orbits'] as const,
    orbiters: (uid: string) =>
      [...queryKeys.items.all(), 'orbiters', uid] as const,
    derivations: (uid: string) =>
      [...queryKeys.items.all(), 'derivations', uid] as const,
    byOwner: (handle: string) =>
      [...queryKeys.items.all(), 'owner', handle] as const,
  },

  // Layout
  layout: {
    byAccount: (accountHandle: string, spaceHandle?: string) =>
      spaceHandle
        ? (['layout', accountHandle, spaceHandle] as const)
        : (['layout', accountHandle] as const),
  },

  // Usages
  usages: {
    user: () => ['usages', 'user'] as const,
    userById: (userId: string) => ['usages', 'user', userId] as const,
    platform: () => ['usages', 'platform'] as const,
  },

  // Credits allocations
  credits: {
    organizationOverview: (organizationUid: string) =>
      ['credits', 'allocations', 'organization', organizationUid] as const,
    organizationHistory: (organizationUid: string) =>
      [
        'credits',
        'allocations',
        'organization',
        organizationUid,
        'history',
      ] as const,
    teamOverview: (teamUid: string) =>
      ['credits', 'allocations', 'team', teamUid] as const,
    teamHistory: (teamUid: string) =>
      ['credits', 'allocations', 'team', teamUid, 'history'] as const,
  },

  // Prices
  prices: {
    stripe: () => ['prices', 'stripe'] as const,
  },

  // Growth
  growth: {
    kpi: () => ['growth', 'kpi'] as const,
  },

  // Ray (Runtimes)
  ray: {
    all: () => ['ray'] as const,
    clusters: () => [...queryKeys.ray.all(), 'clusters'] as const,
    cluster: (namespace: string, clusterName: string) =>
      [...queryKeys.ray.all(), 'cluster', namespace, clusterName] as const,
    jobs: (namespace: string, clusterName?: string) =>
      [
        ...queryKeys.ray.all(),
        'jobs',
        namespace,
        clusterName || 'all',
      ] as const,
    job: (namespace: string, jobName: string) =>
      [...queryKeys.ray.all(), 'job', namespace, jobName] as const,
    logs: (namespace: string, jobName: string) =>
      [...queryKeys.ray.job(namespace, jobName), 'logs'] as const,
  },

  // OAuth2
  oauth2: {
    authorizationUrl: (queryArgs: Record<string, string>) =>
      ['oauth2', 'authz', 'url', queryArgs] as const,
    authorizationLinkUrl: (queryArgs: Record<string, string>) =>
      ['oauth2', 'authz', 'url', 'link', queryArgs] as const,
  },
} as const;

// ============================================================================
// Main Hook
// ============================================================================

/**
 * TanStack Query-based cache hook for Datalayer API
 *
 * This hook provides React Query-based data fetching and mutations for all
 * Datalayer entities. Unlike the original useCache hook, this returns hook
 * factories that components can use directly.
 *
 * @param options - Configuration options
 * @param options.loginRoute - Route to redirect to on authentication failure (default: '/login')
 *
 * @returns Object containing all query and mutation hook factories
 */
export const useCache = ({ loginRoute = '/login' }: CacheProps = {}) => {
  const coreStore = useCoreStore();
  const { configuration } = coreStore;
  const { user } = useIAMStore();
  const queryClient = useQueryClient();
  const { requestDatalayer } = useDatalayer({ loginRoute });
  const { checkIsOrganizationMember } = useAuthorization();

  // Hook for notebook upload/creation
  const {
    isLoading: notebookUploadLoading,
    uploadAndSubmit: uploadNotebook,
    progress: notebookUploadProgress,
    reset: resetNotebookUpload,
  } = useUploadForm(
    `${coreStore.configuration.spacerUrl}/api/spacer/v1/notebooks`,
  );

  // Hook for document upload/creation
  const {
    isLoading: documentUploadLoading,
    uploadAndSubmit: uploadDocument,
    progress: documentUploadProgress,
    reset: resetDocumentUpload,
  } = useUploadForm(
    `${coreStore.configuration.spacerUrl}/api/spacer/v1/lexicals`,
  );

  // Hook for deck upload/creation
  const {
    isLoading: deckUploadLoading,
    uploadAndSubmit: uploadDeck,
    progress: deckUploadProgress,
    reset: resetDeckUpload,
  } = useUploadForm(`${coreStore.configuration.spacerUrl}/api/spacer/v1/decks`);

  // Hook for board upload/creation
  const {
    isLoading: boardUploadLoading,
    uploadAndSubmit: uploadBoard,
    progress: boardUploadProgress,
    reset: resetBoardUpload,
  } = useUploadForm(
    `${coreStore.configuration.spacerUrl}/api/spacer/v1/boards`,
  );

  // ============================================================================
  // Transformation Functions (kept from original useCache)
  // Note: These functions use 'any' because they handle dynamic API responses
  // ============================================================================
  /* eslint-disable @typescript-eslint/no-explicit-any */

  const toUser = (u: any): IUser | undefined => {
    if (u) {
      return asUser(u);
    }
  };

  const toStudent = (rawStudent: any): IStudent | undefined => {
    if (!rawStudent) {
      return undefined;
    }
    // A student is an enrolment: its person is named in `user_uid`.
    const baseUser = asUser({
      ...rawStudent,
      uid: rawStudent.user_uid,
    }) as IStudent;
    const studentItems = new Map<string, IStudentItem>();
    const rawItemsSource =
      rawStudent.student_items ??
      rawStudent.studentItems ??
      rawStudent.items ??
      rawStudent.course_items ??
      rawStudent.student_items_by_uid ??
      rawStudent.studentItemsByUid;
    const rawItems = Array.isArray(rawItemsSource)
      ? rawItemsSource
      : rawItemsSource && typeof rawItemsSource === 'object'
        ? Object.values(rawItemsSource)
        : [];

    rawItems.forEach((studentItem: any) => {
      const itemId = String(studentItem.item_uid ?? '').trim();
      if (!itemId) {
        return;
      }
      const completedRaw =
        studentItem.completed_b ??
        studentItem.completed ??
        studentItem.is_completed_b ??
        studentItem.isCompleted ??
        studentItem.done_b ??
        studentItem.done;
      const completed =
        typeof completedRaw === 'string'
          ? ['true', '1', 'yes'].includes(completedRaw.toLowerCase())
          : Boolean(completedRaw);
      const passRaw =
        studentItem.pass_b ??
        studentItem.pass ??
        studentItem.passed_b ??
        studentItem.passed;
      const pass =
        typeof passRaw === 'string'
          ? ['true', '1', 'yes'].includes(passRaw.toLowerCase())
          : passRaw;
      const mapped: IStudentItem = {
        id: studentItem.uid,
        type: 'student_item',
        itemId,
        itemType:
          studentItem.item_type_s ??
          studentItem.itemType ??
          studentItem.type_s ??
          studentItem.type,
        score:
          studentItem.score_i ??
          studentItem.score_f ??
          studentItem.score ??
          studentItem.total_score_f,
        codeStudent: studentItem.code_student_t ?? studentItem.codeStudent,
        completed,
        pass,
        nbgrades: studentItem.nbgrades ?? studentItem.grades ?? [],
        nbgradesTotalPoints:
          studentItem.nbgrades_total_points_f ??
          studentItem.nbgradesTotalPoints ??
          studentItem.total_points_f ??
          ((studentItem.item_type_s ??
            studentItem.itemType ??
            studentItem.type_s ??
            studentItem.type) === 'assignment'
            ? 0
            : undefined),
        nbgradesTotalScore:
          studentItem.nbgrades_total_score_f ??
          studentItem.nbgradesTotalScore ??
          studentItem.total_score_f ??
          ((studentItem.item_type_s ??
            studentItem.itemType ??
            studentItem.type_s ??
            studentItem.type) === 'assignment'
            ? 0
            : undefined),
      };
      studentItems.set(itemId, mapped);
    });

    baseUser.studentItems = studentItems;
    return baseUser;
  };

  const toOrganization = (org: any): IOrganization => {
    return asOrganization(org);
  };

  const toSpace = (spc: any): IAnySpace => {
    return asSpace(spc);
  };

  const toSecret = (s: any): ISecret | undefined => {
    if (s) {
      return asSecret(s);
    }
  };

  const toToken = (s: any): IIAMToken | undefined => {
    if (s) {
      return asToken(s);
    }
  };

  const toContact = (c: any): IContact | undefined => {
    if (c) {
      return asContact(c);
    }
  };

  const toTeam = (org: unknown, organizationId: string): ITeam => {
    return asTeam(org, organizationId);
  };

  /**
   * Build a minimal {@link IUser} for an item's owner/creator from the
   * raw fields returned by spacer (`creator_uid`/`creator_handle_s`
   * and friends). Returns an empty-but-typed user when no creator info
   * is available so the UI hydration hooks (e.g. `useUsersByUids`) can
   * still fill in display data downstream.
   */
  /**
   * What the library knows about an artifact, on top of what its own service
   * stores: how many people orbit it, whether this visitor does, how often it
   * has been reused, whether it is featured, and what it looks like.
   *
   * Applied in one place — `toItem`, the library and search path — rather than
   * in each mapper: a notebook read from its space has none of this, and
   * inventing zeros there would say "nobody orbits it" where the truth is
   * "this was not the library answering".
   */
  const withLibraryMeta = (raw: any): Record<string, any> => {
    if (!raw || typeof raw !== 'object') {
      return {};
    }
    const meta: Record<string, any> = {};
    if (raw.orbits !== undefined) meta.orbits = Number(raw.orbits) || 0;
    if (raw.orbited !== undefined) meta.orbited = Boolean(raw.orbited);
    if (raw.clones !== undefined) meta.clones = Number(raw.clones) || 0;
    if (raw.instantiations !== undefined)
      meta.instantiations = Number(raw.instantiations) || 0;
    if (raw.featured !== undefined) meta.featured = Boolean(raw.featured);
    if (raw.featuredRank !== undefined)
      meta.featuredRank = Number(raw.featuredRank);
    if (raw.reuse !== undefined) meta.reuse = raw.reuse;
    if (raw.publisher !== undefined) meta.publisher = raw.publisher;
    if (raw.image !== undefined) meta.image = raw.image;
    // A deck's video, made by its owner: `url`, `captionsUrl`, `posterUrl`,
    // `width`, `height`. Absent when it has none.
    if (raw.video) meta.video = raw.video;
    /*
     * Where the artifact can be opened for editing.
     *
     * An item is a nested child of its space and carries no handle of its
     * own, so the library resolves the space when it projects one. Without
     * these two a page can link to the public reading of an artifact and has
     * no way to offer the editable one.
     */
    if (raw.space_handle_s) meta.spaceHandle = raw.space_handle_s;
    if (raw.space_owner_handle_s)
      meta.spaceOwnerHandle = raw.space_owner_handle_s;
    /*
     * The absolute address anyone can read it at.
     *
     * Built by the library, not here, because it needs the host the site is
     * served from and the browser only knows the host it happens to be on —
     * which on a development server is `localhost:3063`, the one address that
     * is no use to whoever the link is being copied for.
     */
    if (raw.publicUrl) meta.publicUrl = raw.publicUrl;
    if (raw.shareCardUrl) meta.shareCardUrl = raw.shareCardUrl;
    if (raw.shareCardVersion) meta.shareCardVersion = raw.shareCardVersion;
    return meta;
  };

  /**
   * A published dataset. Keyed on the dataset it is a publication of, not on
   * the publication: republishing mints a new immutable revision, and the
   * library entry — with the orbits it has collected — is the dataset's.
   */
  const toDataset = (raw: any): any => {
    const owner = toItemOwner(raw);
    return {
      id: raw.uid,
      type: 'dataset',
      name: raw.name_t,
      description: raw.description_t,
      tags: Array.isArray(raw.tags_ss) ? raw.tags_ss : [],
      public: raw.is_public_b ?? true,
      license: raw.license_s,
      fileCount: raw.file_count_i,
      totalSize: raw.total_size_l,
      publicationId: raw.latest_publication_uid,
      revisionId: raw.revision_uid,
      creationDate: raw.creation_ts_dt
        ? new Date(raw.creation_ts_dt)
        : undefined,
      owner,
    };
  };

  /**
   * An agent as a library artifact: published by Datalayer rather than by a
   * user, and reused by instantiating a runtime from its specification rather
   * than by cloning a document. The specification itself lives in the
   * application's own build; this is only what the library shows of it.
   */
  /**
   * A published Data Server: its catalog, never its address.
   *
   * What the library holds is what it answers for — the connector kinds and
   * the relations they name. Reusing one attaches it as a Datasource; there
   * is nothing to copy, because a Data Server is a process somebody runs.
   */
  const toDataserver = (raw: any): any => {
    const owner = toItemOwner(raw);
    return {
      id: raw.uid,
      type: 'dataserver',
      name: raw.name_t,
      description: raw.description_t,
      tags: Array.isArray(raw.tags_ss) ? raw.tags_ss : [],
      public: raw.is_public_b ?? true,
      connectors: Array.isArray(raw.connectors_ss) ? raw.connectors_ss : [],
      relations: Array.isArray(raw.relations_ss) ? raw.relations_ss : [],
      publicationId: raw.latest_publication_uid,
      creationDate: raw.creation_ts_dt
        ? new Date(raw.creation_ts_dt)
        : undefined,
      owner,
    };
  };

  const toAgent = (raw: any): any => {
    return {
      id: raw.uid,
      type: 'agent',
      name: raw.name_t,
      description: raw.description_t,
      tags: Array.isArray(raw.tags_ss) ? raw.tags_ss : [],
      public: raw.is_public_b ?? true,
      domain: raw.domain_s,
      icon: raw.icon_s,
      emoji: raw.emoji_s,
      model: raw.model_s,
      specId: String(raw.uid || '').replace(/^agent:/, ''),
      specVersion: raw.spec_version_s,
      publisher: raw.publisher_s || 'datalayer',
      creationDate: raw.creation_ts_dt
        ? new Date(raw.creation_ts_dt)
        : undefined,
    };
  };

  /**
   * A published benchmark report (B5-01): what it is about and where it
   * stands, and the document it is written in, which the library reads for it
   * and hands over as `model_s` — the field a document's reader looks for.
   */
  const toReport = (raw: any): any => {
    return {
      id: raw.uid,
      type: 'report',
      name: raw.name_t,
      description: raw.description_t,
      tags: Array.isArray(raw.tags_ss) ? raw.tags_ss : [],
      public: raw.is_public_b ?? true,
      state: raw.state_s,
      version: raw.version_i,
      runCount: raw.run_count_i,
      evalsetId: raw.evalset_uid,
      report: raw.report,
      model_s: raw.model_s,
      creationDate: raw.creation_ts_dt
        ? new Date(raw.creation_ts_dt)
        : undefined,
      lastPublicationDate: raw.published_ts_dt
        ? new Date(raw.published_ts_dt)
        : undefined,
      owner: toItemOwner(raw),
    };
  };

  /**
   * A published investigation (B5-01): its scope, where it stands and what was
   * decided, and the document it is written in, as a report's is.
   */
  const toInvestigation = (raw: any): any => {
    return {
      id: raw.uid,
      type: 'investigation',
      name: raw.name_t,
      description: raw.description_t,
      tags: Array.isArray(raw.tags_ss) ? raw.tags_ss : [],
      public: raw.is_public_b ?? true,
      scope: raw.scope_s,
      status: raw.status_s,
      evalsetId: raw.evalset_uid,
      investigation: raw.investigation,
      model_s: raw.model_s,
      creationDate: raw.creation_ts_dt
        ? new Date(raw.creation_ts_dt)
        : undefined,
      lastPublicationDate: raw.published_ts_dt
        ? new Date(raw.published_ts_dt)
        : undefined,
      owner: toItemOwner(raw),
    };
  };

  /**
   * A published agentic UI application: what it answers, and its definition
   * as the library hands it over — `model_s`, the string the Studio reads
   * the definition from, left unparsed because the Studio owns its shape —
   * and its face, its kind and whether it runs live (`libraryAppFieldsOf`),
   * so its card draws it and the gallery opens one that runs live.
   */
  const toApp = (raw: any): any => {
    return {
      ...libraryAppFieldsOf(raw),
      id: raw.uid,
      type: 'app',
      name: raw.name_t,
      description: raw.description_t,
      tags: Array.isArray(raw.tags_ss) ? raw.tags_ss : [],
      public: raw.is_public_b ?? false,
      model_s: raw.model_s,
      creationDate: raw.creation_ts_dt
        ? new Date(raw.creation_ts_dt)
        : undefined,
      lastUpdateDate: raw.last_update_ts_dt
        ? new Date(raw.last_update_ts_dt)
        : undefined,
      lastPublicationDate: raw.published_ts_dt
        ? new Date(raw.published_ts_dt)
        : undefined,
      owner: toItemOwner(raw),
    };
  };

  /** An evaluator of the platform's catalogue (B5-01), published as an agent is. */
  const toEvaluator = (raw: any): any => {
    return {
      id: raw.uid,
      type: 'evaluator',
      name: raw.name_t,
      description: raw.description_t,
      tags: Array.isArray(raw.tags_ss) ? raw.tags_ss : [],
      public: raw.is_public_b ?? true,
      specId: String(raw.uid || '').replace(/^evaluator:/, ''),
      specVersion: raw.spec_version_s,
      publisher: raw.publisher_s || 'datalayer',
      creationDate: raw.creation_ts_dt
        ? new Date(raw.creation_ts_dt)
        : undefined,
    };
  };

  /**
   * A card of the site's own in the featured ribbon — the run the home page is
   * written about, say. The library knows its name and whether it is
   * featured; what it draws and where it leads are in the application's build,
   * keyed by `cardId`.
   */
  const toSiteCard = (raw: any): any => {
    return {
      id: raw.uid,
      type: 'sitecard',
      name: raw.name_t,
      description: raw.description_t,
      tags: Array.isArray(raw.tags_ss) ? raw.tags_ss : [],
      public: raw.is_public_b ?? true,
      cardId: String(raw.uid || '').replace(/^sitecard:/, ''),
      publisher: raw.publisher_s || 'datalayer',
    };
  };

  const toItemOwner = (raw: any): IUser => {
    const uid = String(raw?.creator_uid ?? raw?.owner_uid ?? '').trim();
    const handle = String(
      raw?.creator_handle_s ?? raw?.owner_handle_s ?? '',
    ).trim();
    const firstName = String(
      raw?.creator_first_name_t ?? raw?.first_name_t ?? '',
    ).trim();
    const lastName = String(
      raw?.creator_last_name_t ?? raw?.last_name_t ?? '',
    ).trim();
    const email = String(raw?.creator_email_s ?? raw?.email_s ?? '').trim();
    const displayName =
      firstName || lastName ? asDisplayName(firstName, lastName) : handle;
    /*
     * The face, which the library has been projecting all along and nothing
     * was reading. Without it every published artifact was attributed to a
     * pair of initials, on its own public page as much as anywhere else —
     * the owner is right there in the projection, and this is the one place
     * it was being dropped.
     */
    const avatarUrl = String(
      raw?.creator_avatar_url_s ?? raw?.avatar_url_s ?? '',
    ).trim();
    const avatarIcon = String(
      raw?.creator_avatar_icon_s ?? raw?.avatar_icon_s ?? '',
    ).trim();
    return {
      id: uid,
      uid,
      handle,
      email,
      firstName,
      lastName,
      initials: namesAsInitials(firstName, lastName),
      displayName,
      avatarUrl: avatarUrl || undefined,
      avatarIcon: avatarIcon || undefined,
      roles: [],
      iamProviders: [],
      setRoles: () => {},
      unsubscribedFromOutbounds: false,
      onboarding: BOOTSTRAP_USER_ONBOARDING,
      events: [],
      settings: {} as IUserSettings,
    };
  };

  // Kept for potential future use

  // Kept for potential future use

  const toCell = (cl: any): ICell => {
    const owner = toItemOwner(cl);
    return {
      id: cl.uid,
      type: 'cell',
      name: cl.name_t,
      description: cl.description_t,
      /*
       * The words its owner filed it under.
       *
       * Every artifact type the library holds carries `tags_ss`, and the six
       * space items — notebook, document, cell, lesson, exercise, assignment
       * — were the six that never read it. So a notebook could be published
       * under tags, be found by them in a search, and arrive at the card that
       * shows them with none: the field was dropped here, one layer below
       * anything that could notice.
       */
      tags: Array.isArray(cl.tags_ss) ? cl.tags_ss : [],
      source: cl.source_t,
      creationDate: new Date(cl.creation_ts_dt),
      public: cl.is_public_b ?? false,
      lastPublicationDate: cl.last_publication_ts_dt
        ? new Date(cl.last_publication_ts_dt)
        : undefined,
      outputshotUrl: cl.outputshot_url_s || '',
      outputshotData: OUTPUTSHOT_PLACEHOLDER_DEFAULT_SVG,
      owner,
      space: {
        handle: cl.handle_s,
      },
      organization: {
        id: cl.organization_uid,
        handle: cl.organization_handle_s,
      },
    };
  };

  const toNotebook = (raw_notebook: any): INotebook => {
    const owner = toItemOwner(raw_notebook);
    return {
      id: raw_notebook.uid,
      type: 'notebook',
      name: raw_notebook.name_t,
      description: raw_notebook.description_t,
      tags: Array.isArray(raw_notebook.tags_ss) ? raw_notebook.tags_ss : [],
      nbformat: raw_notebook.model_s
        ? JSON.parse(raw_notebook.model_s)
        : undefined,
      public: raw_notebook.is_public_b ?? false,
      creationDate: new Date(raw_notebook.creation_ts_dt),
      lastUpdateDate: raw_notebook.last_update_ts_dt
        ? new Date(raw_notebook.last_update_ts_dt)
        : undefined,
      lastPublicationDate: raw_notebook.creation_ts_dt
        ? new Date(raw_notebook.creation_ts_dt)
        : undefined,
      datasets: [],
      owner,
      space: {
        handle: raw_notebook.handle_s,
      },
      organization: {
        id: raw_notebook.organization_uid,
        handle: raw_notebook.organization_handle_s,
      },
    };
  };

  /**
   * Put a deck in the detail cache — but only a whole one.
   *
   * A listing answers with the space's items, and an item carries no
   * `model_s`: the specification lives in S3 and only `GET /decks/{uid}`
   * inlines it. Seeding the detail cache from such a row left `useDeck`
   * answering instantly with a deck whose `spec` is undefined — and since
   * these queries stay fresh for five minutes and do not refetch on mount,
   * an editor opened from the table drew nothing until the tab was reloaded.
   * A deck without its specification is not the deck this cache promises.
   */
  const seedDeckDetail = (deck: IDeck): void => {
    if ((deck as any)?.spec) {
      queryClient.setQueryData(queryKeys.decks.detail(deck.id), deck);
    }
  };

  const toDeck = (raw: any): IDeck => {
    const owner = toItemOwner(raw);
    return {
      id: raw.uid,
      type: 'deck',
      name: raw.name_t,
      description: raw.description_t,
      tags: Array.isArray(raw.tags_ss) ? raw.tags_ss : [],
      // YAML, as Spacer stores it (a deck stored as JSON reads the same).
      spec: parseDeckSpec(raw.model_s),
      public: raw.is_public_b ?? false,
      creationDate: new Date(raw.creation_ts_dt),
      lastUpdateDate: raw.last_update_ts_dt
        ? new Date(raw.last_update_ts_dt)
        : undefined,
      lastPublicationDate: raw.creation_ts_dt
        ? new Date(raw.creation_ts_dt)
        : undefined,
      owner,
      space: {
        handle: raw.handle_s,
      },
      organization: {
        id: raw.organization_uid,
        handle: raw.organization_handle_s,
      },
    };
  };

  /** A board in the detail cache, only a whole one: with its specification. */
  const seedBoardDetail = (board: IBoard): void => {
    if ((board as any)?.spec) {
      queryClient.setQueryData(queryKeys.boards.detail(board.id), board);
    }
  };

  const toBoard = (raw: any): IBoard => {
    const owner = toItemOwner(raw);
    return {
      id: raw.uid,
      type: 'board',
      name: raw.name_t,
      description: raw.description_t,
      tags: Array.isArray(raw.tags_ss) ? raw.tags_ss : [],
      // YAML, as Spacer stores it.
      spec: parseBoardSpec(raw.model_s),
      public: raw.is_public_b ?? false,
      creationDate: new Date(raw.creation_ts_dt),
      lastUpdateDate: raw.last_update_ts_dt
        ? new Date(raw.last_update_ts_dt)
        : undefined,
      lastPublicationDate: raw.creation_ts_dt
        ? new Date(raw.creation_ts_dt)
        : undefined,
      owner,
      space: {
        handle: raw.handle_s,
      },
      organization: {
        id: raw.organization_uid,
        handle: raw.organization_handle_s,
      },
    };
  };

  /**
   * A spreadsheet: a space item whose content is a `@datalayer/cells`
   * workbook (`CellsWorkbook`), written through the documents routes the way
   * a Studio app's definition is. `workbook` is the parsed JSON when the
   * answer inlined it (`GET /lexicals/{uid}` does, a listing does not), and
   * `undefined` otherwise — never a guess, so an editor cannot open on a
   * listing's row and draw an empty grid it would then save.
   */
  const toSpreadsheet = (raw: any): any => {
    let workbook: unknown = undefined;
    if (typeof raw.model_s === 'string' && raw.model_s.trim()) {
      workbook = JSON.parse(raw.model_s);
    }
    return {
      id: raw.uid,
      type: 'spreadsheet',
      name: raw.name_t,
      description: raw.description_t,
      tags: Array.isArray(raw.tags_ss) ? raw.tags_ss : [],
      workbook,
      public: raw.is_public_b ?? false,
      creationDate: raw.creation_ts_dt
        ? new Date(raw.creation_ts_dt)
        : undefined,
      lastUpdateDate: raw.last_update_ts_dt
        ? new Date(raw.last_update_ts_dt)
        : undefined,
      lastPublicationDate: raw.published_ts_dt
        ? new Date(raw.published_ts_dt)
        : undefined,
      owner: toItemOwner(raw),
      space: {
        handle: raw.handle_s,
      },
      organization: {
        id: raw.organization_uid,
        handle: raw.organization_handle_s,
      },
    };
  };

  const toDocument = (doc: any): IDocument => {
    const owner = toItemOwner(doc);
    return {
      id: doc.uid,
      type: 'document',
      name: doc.name_t,
      description: doc.description_t,
      tags: Array.isArray(doc.tags_ss) ? doc.tags_ss : [],
      model: doc.model_s ? JSON.parse(doc.model_s) : undefined,
      public: doc.is_public_b ?? false,
      creationDate: new Date(doc.creation_ts_dt),
      lastUpdateDate: doc.last_update_ts_dt
        ? new Date(doc.last_update_ts_dt)
        : undefined,
      lastPublicationDate: doc.creation_ts_dt
        ? new Date(doc.creation_ts_dt)
        : undefined,
      owner,
      space: {
        handle: doc.handle_s,
      },
      organization: {
        id: doc.organization_uid,
        handle: doc.organization_handle_s,
      },
    };
  };

  const toLesson = (raw_lesson: any): ILesson => {
    const owner = toItemOwner(raw_lesson);
    return {
      id: raw_lesson.uid,
      type: 'lesson',
      name: raw_lesson.name_t,
      description: raw_lesson.description_t,
      tags: Array.isArray(raw_lesson.tags_ss) ? raw_lesson.tags_ss : [],
      nbformat: raw_lesson.model_s ? JSON.parse(raw_lesson.model_s) : undefined,
      public: raw_lesson.is_public_b ?? false,
      creationDate: new Date(raw_lesson.creation_ts_dt),
      lastUpdateDate: raw_lesson.last_update_ts_dt
        ? new Date(raw_lesson.last_update_ts_dt)
        : undefined,
      lastPublicationDate: raw_lesson.creation_ts_dt
        ? new Date(raw_lesson.creation_ts_dt)
        : undefined,
      owner,
      space: {
        handle: raw_lesson.handle_s,
      },
      organization: {
        id: raw_lesson.organization_uid,
        handle: raw_lesson.organization_handle_s,
      },
      datasets: [],
    };
  };

  const toExercise = (ex: any): IExercise => {
    const owner = toItemOwner(ex);
    return {
      id: ex.uid,
      type: 'exercise',
      name: ex.name_t,
      description: ex.description_t,
      tags: Array.isArray(ex.tags_ss) ? ex.tags_ss : [],
      help: ex.help_t,
      codePre: ex.code_pre_t,
      codeQuestion: ex.code_question_t,
      codeSolution: ex.code_solution_t,
      codeTest: ex.code_test_t,
      public: ex.is_public_b ?? false,
      creationDate: new Date(ex.creation_ts_dt),
      lastUpdateDate: ex.last_update_ts_dt
        ? new Date(ex.last_update_ts_dt)
        : undefined,
      lastPublicationDate: ex.creation_ts_dt
        ? new Date(ex.creation_ts_dt)
        : undefined,
      owner,
      space: {
        handle: ex.handle_s,
      },
      organization: {
        id: ex.organization_uid,
        handle: ex.organization_handle_s,
      },
      datasets: [],
    };
  };

  const toAssignment = (raw_assignment: any): IAssignment => {
    const owner = toItemOwner(raw_assignment);
    let studentItem: IStudentItem | undefined = undefined;
    if (raw_assignment.student_items) {
      raw_assignment.student_items.forEach((student_item: any) => {
        studentItem = {
          id: student_item.uid,
          type: 'student_item',
          itemId: student_item.item_uid,
          itemType: student_item.item_type_s,
          nbgrades: student_item.nbgrades,
          nbgradesTotalPoints: student_item.nbgrades_total_points_f,
          nbgradesTotalScore: student_item.nbgrades_total_score_f,
        };
      });
    }
    return {
      id: raw_assignment.uid,
      type: 'assignment',
      name: raw_assignment.name_t,
      description: raw_assignment.description_t,
      tags: Array.isArray(raw_assignment.tags_ss) ? raw_assignment.tags_ss : [],
      nbformat: raw_assignment.model_s
        ? JSON.parse(raw_assignment.model_s)
        : undefined,
      public: raw_assignment.is_public_b ?? false,
      creationDate: new Date(raw_assignment.creation_ts_dt),
      lastUpdateDate: raw_assignment.last_update_ts_dt
        ? new Date(raw_assignment.last_update_ts_dt)
        : undefined,
      lastPublicationDate: raw_assignment.creation_ts_dt
        ? new Date(raw_assignment.creation_ts_dt)
        : undefined,
      studentItem,
      datasets: [],
      owner,
      space: {
        handle: raw_assignment.handle_s,
      },
      organization: {
        id: raw_assignment.organization_uid,
        handle: raw_assignment.organization_handle_s,
      },
    };
  };

  const toEnvironment = (env: any): IEnvironment => {
    const owner = toItemOwner(env);
    return {
      id: env.uid,
      type: 'environment',
      name: env.name_t,
      description: env.description_t,
      creationDate: new Date(env.creation_ts_dt),
      public: env.public_b ?? false,
      lastPublicationDate: env.creation_ts_dt
        ? new Date(env.creation_ts_dt)
        : undefined,
      owner,
      space: {
        handle: env.handle_s,
      },
      organization: {
        id: env.organization_uid,
        handle: env.organization_handle_s,
      },
    };
  };

  const toEvalset = (raw_evalset: any): any => {
    const owner = toItemOwner(raw_evalset);
    const numberOrUndefined = (value: any): number | undefined => {
      if (value === null || value === undefined || value === '') {
        return undefined;
      }
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : undefined;
    };
    return {
      id: raw_evalset.uid,
      type: 'evalset',
      name: raw_evalset.name_t,
      description: raw_evalset.description_t,
      public: raw_evalset.is_public_b ?? false,
      creationDate: raw_evalset.creation_ts_dt
        ? new Date(raw_evalset.creation_ts_dt)
        : undefined,
      lastUpdateDate: raw_evalset.last_update_ts_dt
        ? new Date(raw_evalset.last_update_ts_dt)
        : undefined,
      tags: Array.isArray(raw_evalset.tags_ss) ? raw_evalset.tags_ss : [],
      /*
       * What the runs of a benchmark say about it, projected onto its
       * library card whenever a run moves (B2-10 and B1-09).
       *
       * These were dropped here, so a card in the Library or on the home
       * page could show a name and a description and nothing that would
       * help anybody choose between two benchmarks — how big it is, what it
       * has been run on, how well anyone has done, what a run tends to
       * cost. The projection has been writing them all along.
       */
      category: raw_evalset.category_s || undefined,
      caseCount: numberOrUndefined(raw_evalset.case_count_i),
      runCount: numberOrUndefined(raw_evalset.run_count_i),
      latestPassRate: numberOrUndefined(raw_evalset.latest_pass_rate_f),
      bestPassRate: numberOrUndefined(raw_evalset.best_pass_rate_f),
      lastRunStatus: raw_evalset.last_run_status_s || undefined,
      lastRunAt: raw_evalset.last_run_at_dt
        ? new Date(raw_evalset.last_run_at_dt)
        : undefined,
      estimatedCost: numberOrUndefined(raw_evalset.estimated_cost_f),
      environment: raw_evalset.environment_s || undefined,
      subjectRefs: Array.isArray(raw_evalset.subject_refs_ss)
        ? raw_evalset.subject_refs_ss
        : [],
      owner,
    };
  };

  /**
   * A published environment version as a library artifact (E2-16).
   *
   * Keyed on the version uid, so one published version is one card, and read
   * from the publication's immutable snapshot: its name, title, README (the
   * description), the licenses its SBOM names (the tags), its size class and
   * the variants it was built for. Republishing mints a new version — and a
   * new card — rather than moving this one.
   */
  const toEnvironmentArtifact = (raw: any): any => {
    const owner = toItemOwner(raw);
    const numberOrUndefined = (value: any): number | undefined => {
      if (value === null || value === undefined || value === '') {
        return undefined;
      }
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : undefined;
    };
    return {
      id: raw.uid,
      type: 'environment',
      name: raw.name_t,
      title: raw.title_t || undefined,
      description: raw.description_t,
      tags: Array.isArray(raw.tags_ss) ? raw.tags_ss : [],
      licenses: Array.isArray(raw.tags_ss) ? raw.tags_ss : [],
      public: raw.is_public_b ?? true,
      environmentUid: raw.environment_uid || undefined,
      sizeClass: raw.size_class_s || undefined,
      variants: Array.isArray(raw.variants_ss) ? raw.variants_ss : [],
      versionNumber: numberOrUndefined(raw.version_number_i),
      creationDate: raw.creation_ts_dt
        ? new Date(raw.creation_ts_dt)
        : undefined,
      lastUpdateDate: raw.source_update_ts_dt
        ? new Date(raw.source_update_ts_dt)
        : undefined,
      owner,
    };
  };

  const toItem = (item: any): any => {
    if (!item.type_s) {
      console.error('No type_s found on item', item);
      return {};
    }
    // The library answers with the same field names a space item has, plus
    // what only it knows; the type mapper reads the former and
    // `withLibraryMeta` adds the latter, so one artifact has one shape
    // wherever it was searched.
    return { ...toTypedItem(item), ...withLibraryMeta(item) };
  };

  const toTypedItem = (item: any): any => {
    switch (item.type_s) {
      case 'assignment':
        return toAssignment(item);
      case 'cell':
        return toCell(item);
      case 'course':
        return {
          id: item.uid,
          type: 'course',
          name: item.name_t,
          description: item.description_t,
          tags: item.tags_ss ?? [],
          handle: item.handle_s ?? item.handle,
          handle_s: item.handle_s,
          organization_handle_s: item.organization_handle_s,
          owner_handle_s: item.owner_handle_s,
          organization: {
            handle: item.organization_handle_s,
          },
          owner: {
            handle: item.owner_handle_s,
          },
        };
      case 'space': {
        const variant = (item.variant_s ?? item.variant ?? '').toLowerCase();
        return {
          id: item.uid,
          type: variant === 'course' ? 'course' : 'space',
          name: item.name_t,
          description: item.description_t,
          tags: item.tags_ss ?? [],
          variant,
          handle: item.handle_s ?? item.handle,
          handle_s: item.handle_s,
          organization_handle_s: item.organization_handle_s,
          owner_handle_s: item.owner_handle_s,
          organization: {
            handle: item.organization_handle_s,
          },
          owner: {
            handle: item.owner_handle_s,
          },
        };
      }
      // Without this the mapper answered `{}` for a deck: the card then
      // read no type and no name, and drew itself as a nameless notebook.
      case 'deck':
        return toDeck(item);
      case 'board':
        return toBoard(item);
      case 'spreadsheet':
        return toSpreadsheet(item);
      case 'document':
        return toDocument(item);
      case 'exercise':
        return toExercise(item);
      case 'lesson':
        return toLesson(item);
      case 'notebook':
        return toNotebook(item);
      case 'evalset':
        return toEvalset(item);
      case 'environment':
        return toEnvironmentArtifact(item);
      case 'dataset':
        return toDataset(item);
      case 'agent':
        return toAgent(item);
      case 'dataserver':
        return toDataserver(item);
      case 'report':
        return toReport(item);
      case 'investigation':
        return toInvestigation(item);
      case 'evaluator':
        return toEvaluator(item);
      // Without this a published app answered `{}`, as a deck once did: a
      // card with no type and no name.
      case 'app':
        return toApp(item);
      case 'sitecard':
        return toSiteCard(item);
      default:
        return {};
    }
  };

  const toCourse = (raw_course: any): ICourse => {
    const owner = toItemOwner(raw_course);
    let instructor: IUser | undefined = undefined;
    if (raw_course.members) {
      let raw_instructor = raw_course.members;
      if (Array.isArray(raw_instructor)) {
        raw_instructor = raw_instructor[0];
      }
      instructor = {
        id: raw_instructor.user_uid,
        uid: raw_instructor.user_uid,
        handle: raw_instructor.handle_s,
        email: raw_instructor.email_s,
        firstName: raw_instructor.first_name_t,
        lastName: raw_instructor.last_name_t,
        initials: namesAsInitials(
          raw_instructor.to_first_name_t,
          raw_instructor.to_last_name_t,
        ),
        displayName: asDisplayName(
          raw_instructor.first_name_t,
          raw_instructor.last_name_t,
        ),
        roles: [],
        iamProviders: [],
        setRoles: (_roles: string[]) => {},
        unsubscribedFromOutbounds: false,
        onboarding: BOOTSTRAP_USER_ONBOARDING,
        linkedContactId: undefined,
        events: [],
        settings: {},
      };
    }

    let students: Map<string, IStudent> | undefined = undefined;
    if (raw_course.students) {
      students = new Map<string, IStudent>();
      raw_course.students.forEach((raw_stud: any) => {
        const student = toStudent(raw_stud);
        if (student && students) {
          students.set(student.id, student);
        }
      });
    }

    let itemIds = new Array<string>();
    const rawItemUids = raw_course.item_uids_s;
    if (Array.isArray(rawItemUids)) {
      itemIds = Array.from(
        new Set(
          rawItemUids.map(uid => String(uid || '').trim()).filter(Boolean),
        ),
      );
    } else if (typeof rawItemUids === 'string' && rawItemUids !== '()') {
      itemIds = Array.from(
        new Set(
          rawItemUids
            .replace('(', ' ')
            .replace(')', ' ')
            .split(/[\s,]+/g)
            .map(uid => uid.trim())
            .filter(Boolean),
        ),
      );
    }

    const items = new Array<ISpaceItem>();
    if (raw_course.items) {
      raw_course.items.forEach((item: any) => {
        const i = toItem(item);
        items.push(i);
      });
    }

    return {
      id: raw_course.uid,
      handle: raw_course.handle_s,
      type: 'space',
      variant: 'course',
      name: raw_course.name_t,
      description: raw_course.description_t,
      creationDate: new Date(raw_course.creation_ts_dt),
      public: raw_course.public_b ?? false,
      items,
      itemIds,
      instructor,
      students,
      owner,
    };
  };

  /* eslint-enable @typescript-eslint/no-explicit-any */

  // ============================================================================
  // Authentication & Profile Hooks
  // ============================================================================

  /**
   * Login mutation
   * @example
   * ```tsx
   * const login = useLogin();
   * login.mutate({ handle: 'user', password: 'pass' });
   * ```
   */
  const useLogin = () => {
    const iamStore = useIAMStore();
    return useMutation({
      mutationFn: async ({
        handle,
        password,
        mfaCode,
      }: {
        /** The account's handle, or its email. */
        handle: string;
        password: string;
        /** The authenticator app's code, once IAM answered `mfa_required`. */
        mfaCode?: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/login`,
          method: 'POST',
          body: mfaCode
            ? { handle, password, mfa_code: mfaCode }
            : { handle, password },
        });
      },
      onSuccess: async resp => {
        // Set the token in IAM state
        if (resp.token) {
          await iamStore.refreshUserByToken(resp.token);
        }
        // Invalidate all queries on successful login
        queryClient.invalidateQueries();
      },
    });
  };

  /**
   * Logout mutation
   * @example
   * ```tsx
   * const logout = useLogout();
   * logout.mutate();
   * ```
   */
  const useLogout = () => {
    return useMutation({
      mutationFn: async () => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/logout`,
          method: 'GET',
          // The page has signed out already when this is asked.
          acrossSessions: true,
        });
      },
      onSuccess: () => {
        forgetSession(queryClient);
        forgetSessionState();
      },
    });
  };

  /**
   * Get current user profile
   * @example
   * ```tsx
   * const { data: user, isPending } = useMe();
   * ```
   */
  const useMe = (token?: string) => {
    return useQuery({
      queryKey: queryKeys.auth.me(),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/me`,
          method: 'GET',
          token,
        });
        if (resp.me) {
          const me = toUser(resp.me);
          // The full profile — banner and avatar included — feeds the
          // profile store every surface reads.
          profileStore.getState().setProfileFromUser(me);
          return me;
        }
        return null;
      },
      ...DEFAULT_QUERY_OPTIONS,
    });
  };

  /**
   * Update current user profile
   */
  const useUpdateMe = () => {
    return useMutation({
      mutationFn: async ({
        email,
        firstName,
        lastName,
        avatarIcon,
        banner,
        showOrbits,
        emoji,
      }: {
        email: string;
        firstName: string;
        lastName: string;
        avatarIcon?: string;
        banner?: string;
        showOrbits?: boolean;
        /** One emoji, `''` to clear it, absent to leave it. */
        emoji?: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/me`,
          method: 'PUT',
          body: {
            email,
            firstName,
            lastName,
            avatarIcon,
            banner,
            showOrbits,
            emoji,
          },
        });
      },
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: queryKeys.auth.me() });
        // Every cached view of the user — the public profile page, the
        // admin list and detail, the search seeds — is now out of date.
        queryClient.invalidateQueries({ queryKey: queryKeys.users.all() });
      },
    });
  };

  /**
   * Whoami query
   */
  const useWhoami = () => {
    return useQuery({
      queryKey: queryKeys.auth.whoami(),
      queryFn: async () => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/whoami`,
          method: 'GET',
        });
      },
      ...DEFAULT_QUERY_OPTIONS,
    });
  };

  // ============================================================================
  // User Hooks
  // ============================================================================

  /**
   * Get user by ID
   * @param userId - User ID
   * @example
   * ```tsx
   * const { data: user, isPending, isError } = useUser('user-123');
   * ```
   */
  const useUser = (userId: string) => {
    return useQuery({
      queryKey: queryKeys.users.detail(userId),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/users/${userId}`,
          method: 'GET',
        });
        if (resp.success && resp.user) {
          const user = toUser(resp.user);
          // Also populate handle cache if available
          if (user) {
            queryClient.setQueryData(
              queryKeys.users.byHandle(user.handle),
              user,
            );
          }
          return user;
        }
        throw new Error(resp.message || 'Failed to fetch user');
      },
      ...DEFAULT_QUERY_OPTIONS,
      enabled: !!userId,
    });
  };

  /**
   * Get user by handle
   * @param handle - User handle
   */
  const useUserByHandle = (handle: string) => {
    return useQuery({
      queryKey: queryKeys.users.byHandle(handle),
      queryFn: async () => {
        // Implementation depends on your API
        // For now, using search as workaround
        const resp = await requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/users/search`,
          method: 'POST',
          body: { namingPattern: handle },
        });
        if (resp.success && resp.users) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const users = resp.users.map((u: any) => toUser(u));
          const user = users.find((u: IUser) => u.handle === handle);
          if (user) {
            // Populate ID cache
            queryClient.setQueryData(queryKeys.users.detail(user.uid), user);
          }
          return user;
        }
        return null;
      },
      ...DEFAULT_QUERY_OPTIONS,
      enabled: !!handle,
    });
  };

  /**
   * Get enriched public user profile by handle.
   */
  const useUserPublicProfileByHandle = (handle: string) => {
    return useQuery({
      queryKey: queryKeys.users.publicProfileByHandle(handle),
      queryFn: async () => {
        const normalizedHandle = String(handle || '').trim();
        if (!normalizedHandle) {
          return null;
        }

        const resp = await requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/users/public/${encodeURIComponent(normalizedHandle)}`,
          method: 'GET',
        });

        if (resp.success) {
          const profile = (resp as any).profile || null;
          if (profile?.uid && profile?.handle) {
            const mappedUser = toUser({
              uid: profile.uid,
              handle_s: profile.handle,
              first_name_t: profile.first_name,
              last_name_t: profile.last_name,
              avatar_url_s: profile.avatar_url,
              avatar_icon_s: profile.avatar_icon_s,
              banner_s: profile.banner_s,
              emoji_s: profile.emoji,
              origin_s: profile.origin,
            });
            // Stale seeding (updatedAt: 0): the public profile is a partial
            // shape, and a fresh-marked seed would overwrite a richer detail
            // entry and be served as the whole truth for the staleTime.
            if (mappedUser) {
              queryClient.setQueryData(
                queryKeys.users.detail(mappedUser.uid),
                mappedUser,
                { updatedAt: 0 },
              );
              queryClient.setQueryData(
                queryKeys.users.byHandle(mappedUser.handle),
                mappedUser,
                { updatedAt: 0 },
              );
            }
          }
          return profile;
        }

        return null;
      },
      ...DEFAULT_QUERY_OPTIONS,
      enabled: !!handle,
    });
  };

  /**
   * Search users by naming pattern
   */
  const useSearchUsers = (namingPattern: string) => {
    return useQuery({
      queryKey: queryKeys.users.search(namingPattern),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/users/search`,
          method: 'POST',
          body: { namingPattern },
        });
        if (resp.success && resp.users) {
          const users = resp.users.map((u: unknown) => {
            const user = toUser(u);
            // Pre-populate individual caches so a detail view renders
            // instantly — but as STALE data (updatedAt: 0): a search answer
            // can be a partial shape (a member's search has no email or
            // settings), and a fresh-marked partial would be served as the
            // whole truth for the staleTime. Stale renders and revalidates.
            if (user) {
              queryClient.setQueryData(queryKeys.users.detail(user.uid), user, {
                updatedAt: 0,
              });
              queryClient.setQueryData(
                queryKeys.users.byHandle(user.handle),
                user,
                { updatedAt: 0 },
              );
            }
            return user;
          });
          return users.filter(Boolean) as IUser[];
        }
        return [];
      },
      ...DEFAULT_QUERY_OPTIONS,
      enabled: namingPattern !== undefined && namingPattern !== null,
    });
  };

  /**
   * The users registered per UTC day, over every user (a platform admin's):
   * counted by IAM, not drawn from the user search, which answers at most
   * 2,000 users. A refusal or failure is the query's error.
   */
  const useUserRegistrations = () => {
    return useQuery({
      queryKey: queryKeys.users.registrations(),
      queryFn: async (): Promise<UserRegistrations> => {
        const resp = await requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/users/registrations`,
          method: 'GET',
        });
        if (!resp.success || !Array.isArray(resp.days)) {
          throw new Error(
            resp.message || 'The registrations per day could not be read.',
          );
        }
        return {
          days: resp.days.map((d: { day: string; count: number }) => ({
            day: String(d.day),
            count: Number(d.count),
          })),
          total: Number(resp.total),
          undated: Number(resp.undated),
        };
      },
      ...DEFAULT_QUERY_OPTIONS,
    });
  };

  /**
   * Get multiple users by UIDs in one request.
   */
  const useUsersByUids = (userIds: string[]) => {
    const normalizedUserIds = Array.from(
      new Set(
        (userIds || [])
          .map(userId => String(userId || '').trim())
          .filter(Boolean),
      ),
    );
    const idsKey = normalizedUserIds.join(',');

    return useQuery({
      queryKey: queryKeys.users.bulk(idsKey),
      queryFn: async () => {
        if (normalizedUserIds.length === 0) {
          return [] as IUser[];
        }

        const resp = await requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/users/bulk`,
          method: 'POST',
          body: { userIds: normalizedUserIds },
        });

        if (resp.success && resp.users) {
          const users = resp.users
            .map((u: unknown) => {
              const user = toUser(u);
              // Stale seeding, as in useSearchUsers: the bulk answer may be
              // a partial shape, so it renders but revalidates.
              if (user) {
                queryClient.setQueryData(
                  queryKeys.users.detail(user.uid),
                  user,
                  { updatedAt: 0 },
                );
                queryClient.setQueryData(
                  queryKeys.users.byHandle(user.handle),
                  user,
                  { updatedAt: 0 },
                );
              }
              return user;
            })
            .filter(Boolean) as IUser[];
          return users;
        }

        return [] as IUser[];
      },
      ...DEFAULT_QUERY_OPTIONS,
      enabled: normalizedUserIds.length > 0,
    });
  };

  /**
   * Update user onboarding
   */
  const useUpdateUserOnboarding = () => {
    return useMutation({
      mutationFn: async (onboarding: IUserOnboarding) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/onboardings`,
          method: 'PUT',
          body: { onboarding },
        });
      },
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: queryKeys.auth.me() });
      },
    });
  };

  /**
   * Update user settings
   */
  const useUpdateUserSettings = () => {
    return useMutation({
      mutationFn: async ({
        userId,
        settings,
      }: {
        userId: string;
        settings: IUserSettings;
      }) => {
        // Only the keys the caller actually set. IAM merges what it
        // receives into the settings document, so sending a key means
        // changing it — an undefined one is dropped by `JSON.stringify`
        // and leaves the stored value alone.
        const body: Record<string, unknown> = {};
        if (settings.aiAgentsUrl !== undefined) {
          body.aiAgents_url_s = settings.aiAgentsUrl;
        }
        if (settings.canInvite !== undefined) {
          body.can_invite_b = settings.canInvite;
        }
        if (settings.docsInPlace !== undefined) {
          body.docs_in_place_b = settings.docsInPlace;
        }
        if (settings.showAdvanced !== undefined) {
          body.show_advanced_b = settings.showAdvanced;
        }
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/users/${userId}/settings`,
          method: 'PUT',
          body,
        });
      },
      onSuccess: (_, variables) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.users.detail(variables.userId),
        });
        // The signed-in user carries these settings, and the application
        // shell reads them from there.
        queryClient.invalidateQueries({ queryKey: queryKeys.auth.me() });
      },
    });
  };

  // ============================================================================
  // Organization Hooks
  // ============================================================================

  /**
   * Get organization by ID
   */
  const useOrganization = (organizationId: string) => {
    return useQuery({
      queryKey: queryKeys.organizations.detail(organizationId),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/organizations/${organizationId}`,
          method: 'GET',
        });
        if (resp.success && resp.organization) {
          const org = toOrganization(resp.organization);
          // Also populate handle cache
          queryClient.setQueryData(
            queryKeys.organizations.byHandle(org.handle),
            org,
          );
          return org;
        }
        throw new Error(resp.message || 'Failed to fetch organization');
      },
      ...DEFAULT_QUERY_OPTIONS,
      enabled: !!organizationId && !!user,
    });
  };

  /**
   * Get organization by handle
   */
  const useOrganizationByHandle = (handle: string) => {
    return useQuery({
      queryKey: queryKeys.organizations.byHandle(handle),
      queryFn: async () => {
        // Fetch via account endpoint
        const resp = await requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/accounts/${handle}`,
          method: 'GET',
        });
        if (resp.success && resp.organization) {
          const org = toOrganization(resp.organization);
          // Populate ID cache
          queryClient.setQueryData(queryKeys.organizations.detail(org.id), org);
          return org;
        }
        return null;
      },
      ...DEFAULT_QUERY_OPTIONS,
      enabled: !!handle,
    });
  };

  /**
   * Get enriched public organization profile by handle.
   */
  const useOrganizationPublicProfileByHandle = (handle: string) => {
    return useQuery({
      queryKey: queryKeys.organizations.publicProfileByHandle(handle),
      queryFn: async () => {
        const normalizedHandle = String(handle || '').trim();
        if (!normalizedHandle) {
          return null;
        }

        const resp = await requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/organizations/public/${encodeURIComponent(normalizedHandle)}`,
          method: 'GET',
        });

        if (resp.success) {
          return (resp as any).organization || null;
        }
        return null;
      },
      ...DEFAULT_QUERY_OPTIONS,
      enabled: !!handle,
    });
  };

  /**
   * Get user's organizations
   */
  const useUserOrganizations = () => {
    return useQuery({
      queryKey: queryKeys.organizations.userOrgs(),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/organizations`,
          method: 'GET',
        });
        if (resp.success && resp.organizations) {
          const orgs = resp.organizations.map((org: any) => {
            const organization = toOrganization(org);
            // Pre-populate caches
            queryClient.setQueryData(
              queryKeys.organizations.detail(organization.id),
              organization,
            );
            queryClient.setQueryData(
              queryKeys.organizations.byHandle(organization.handle),
              organization,
            );
            return organization;
          });
          return orgs.filter((org: IAnyOrganization) =>
            user ? checkIsOrganizationMember(user, org) : false,
          );
        }
        return [];
      },
      ...DEFAULT_QUERY_OPTIONS,
      enabled: !!user,
    });
  };

  /**
   * Create organization
   */
  const useCreateOrganization = () => {
    return useMutation({
      mutationFn: async (organization: Partial<IOrganization>) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/organizations`,
          method: 'POST',
          body: {
            handle: organization.handle,
            name: organization.name,
            description: organization.description,
          },
        });
      },
      onSuccess: resp => {
        if (resp.organization) {
          const org = toOrganization(resp.organization);
          // Set detail cache
          queryClient.setQueryData(queryKeys.organizations.detail(org.id), org);
          // Invalidate all organization queries
          queryClient.invalidateQueries({
            queryKey: queryKeys.organizations.all(),
          });
        }
      },
    });
  };

  /**
   * Update organization with optimistic update
   */
  const useUpdateOrganization = () => {
    return useMutation({
      mutationFn: async (organization: Partial<IAnyOrganization>) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/organizations/${organization.id}`,
          method: 'PUT',
          body: {
            name: organization.name,
            description: organization.description,
            avatarIcon: organization.avatarIcon,
            banner: organization.banner,
          },
        });
      },
      onSuccess: (_, organization) => {
        const orgId = organization.id ?? '';
        // Invalidate detail cache
        queryClient.invalidateQueries({
          queryKey: queryKeys.organizations.detail(orgId),
        });
        // Invalidate all organization queries
        queryClient.invalidateQueries({
          queryKey: queryKeys.organizations.all(),
        });
      },
    });
  };

  // ============================================================================
  // Team Hooks
  // ============================================================================

  /**
   * Get team by ID
   */
  const useTeam = (teamId: string, organizationId: string) => {
    return useQuery({
      queryKey: queryKeys.teams.detail(teamId),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/teams/${teamId}`,
          method: 'GET',
        });
        if (resp.success && resp.team) {
          const team = toTeam(resp.team, organizationId);
          queryClient.setQueryData(queryKeys.teams.byHandle(team.handle), team);
          return team;
        }
        throw new Error(resp.message || 'Failed to fetch team');
      },
      ...DEFAULT_QUERY_OPTIONS,
      enabled: !!teamId && !!organizationId,
    });
  };

  /**
   * Get teams by organization
   */
  const useTeamsByOrganization = (organizationId: string) => {
    return useQuery({
      queryKey: queryKeys.teams.byOrganization(organizationId),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/organizations/${organizationId}/teams`,
          method: 'GET',
        });
        if (resp.success && resp.teams) {
          const teams = resp.teams.map((t: unknown) => {
            const team = toTeam(t, organizationId);
            // Pre-populate caches
            queryClient.setQueryData(queryKeys.teams.detail(team.id), team);
            queryClient.setQueryData(
              queryKeys.teams.byHandle(team.handle),
              team,
            );
            return team;
          });
          return teams;
        }
        return [];
      },
      ...DEFAULT_QUERY_OPTIONS,
      enabled: !!organizationId,
    });
  };

  /**
   * Create team
   */
  const useCreateTeam = () => {
    return useMutation({
      mutationFn: async ({
        team,
        organization,
      }: {
        team: Partial<ITeam>;
        organization: IAnyOrganization;
      }) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/teams`,
          method: 'POST',
          body: {
            handle: team.handle,
            name: team.name,
            description: team.description,
            organizationId: organization.id,
          },
        });
      },
      onSuccess: (resp, _variables) => {
        if (resp.team) {
          const team = toTeam(resp.team, _variables.organization.id);
          // Set detail cache
          queryClient.setQueryData(queryKeys.teams.detail(team.id), team);
          // Invalidate all team queries
          queryClient.invalidateQueries({
            queryKey: queryKeys.teams.all(),
          });
        }
      },
    });
  };

  /**
   * Update team
   */
  const useUpdateTeam = () => {
    return useMutation({
      mutationFn: async (team: Partial<ITeam>) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/teams/${team.id}`,
          method: 'PUT',
          body: {
            name: team.name,
            description: team.description,
            avatarIcon: team.avatarIcon,
            banner: team.banner,
          },
        });
      },
      onSuccess: (_, team) => {
        // Invalidate detail cache
        queryClient.invalidateQueries({
          queryKey: queryKeys.teams.detail(team.id ?? ''),
        });
        // Invalidate all team queries
        queryClient.invalidateQueries({
          queryKey: queryKeys.teams.all(),
        });
      },
    });
  };

  // ============================================================================
  // Space Hooks
  // ============================================================================

  /**
   * Get space by ID
   */
  const useSpace = (spaceId: string) => {
    return useQuery({
      queryKey: queryKeys.spaces.detail(spaceId),
      queryFn: async () => {
        // Note: This might need organization context
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/${spaceId}`,
          method: 'GET',
        });
        if (resp.success && resp.space) {
          const space = toSpace(resp.space);
          queryClient.setQueryData(
            queryKeys.spaces.byHandle(space.handle),
            space,
          );
          return space;
        }
        if ((resp as any)?.code === 'FORBIDDEN') {
          throw new Error(
            resp.message || 'Not authorized to access this space',
          );
        }
        throw new Error(resp.message || 'Failed to fetch space');
      },
      ...DEFAULT_QUERY_OPTIONS,
      enabled: !!spaceId,
    });
  };

  /**
   * Get organization space
   */
  const useOrganizationSpace = (organizationId: string, spaceId: string) => {
    return useQuery({
      queryKey: queryKeys.spaces.detail(spaceId),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/${spaceId}/organizations/${organizationId}`,
          method: 'GET',
        });
        if (resp.success && resp.space) {
          return toSpace(resp.space);
        }
        if ((resp as any)?.code === 'FORBIDDEN') {
          throw new Error(
            resp.message || 'Not authorized to access this space',
          );
        }
        throw new Error(resp.message || 'Failed to fetch space');
      },
      ...DEFAULT_QUERY_OPTIONS,
      enabled: !!spaceId && !!organizationId,
    });
  };

  /**
   * Get spaces by organization
   */
  const useOrganizationSpaces = (organizationId: string) => {
    return useQuery({
      queryKey: queryKeys.spaces.byOrganization(organizationId),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/organizations/${organizationId}`,
          method: 'GET',
        });
        if (resp.success && resp.spaces) {
          const spaces = resp.spaces.map((spc: unknown) => {
            const space = toSpace(spc);
            queryClient.setQueryData(queryKeys.spaces.detail(space.id), space);
            return space;
          });
          return spaces;
        }
        return [];
      },
      ...DEFAULT_QUERY_OPTIONS,
      enabled: !!organizationId,
    });
  };

  /**
   * Get user spaces
   */
  const useUserSpaces = (scope?: {
    selectedPrincipalUid?: string;
    selectedPrincipalKind?: 'personal' | 'organization' | 'team';
  }) => {
    return useQuery({
      queryKey: [
        ...queryKeys.spaces.userSpaces(),
        scope?.selectedPrincipalUid || '',
        scope?.selectedPrincipalKind || '',
      ],
      queryFn: async () => {
        const params = new URLSearchParams();
        if (scope?.selectedPrincipalUid) {
          params.set('selected_principal_uid', scope.selectedPrincipalUid);
        }
        if (scope?.selectedPrincipalKind) {
          params.set('selected_principal_kind', scope.selectedPrincipalKind);
        }
        const query = params.toString();
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/users/me${query ? `?${query}` : ''}`,
          method: 'GET',
        });
        if (resp.success && resp.spaces) {
          const spaces = resp.spaces.map((spc: unknown) => {
            const space = toSpace(spc);
            queryClient.setQueryData(queryKeys.spaces.detail(space.id), space);
            queryClient.setQueryData(
              queryKeys.spaces.byHandle(space.handle),
              space,
            );
            return space;
          });
          return spaces;
        }
        return [];
      },
      ...DEFAULT_QUERY_OPTIONS,
      enabled: !!user,
    });
  };

  /**
   * What other people shared with the caller: the spaces, and the notebooks,
   * documents, decks and spreadsheets — shared one by one or held by a shared
   * space — page by page, newest first. Each row says how it reached the
   * caller and their role, as the service computed them.
   *
   * Kept per type and text: a revisit shows what was listed at once, and
   * asks again behind it.
   */
  const useSharedWithMe = (scope: SharedWithMeScope = {}) => {
    const type = scope.type ?? '';
    const text = (scope.text ?? '').trim();
    return useInfiniteQuery({
      queryKey: queryKeys.items.sharedWithMe(type, text),
      queryFn: async ({ pageParam }): Promise<SharedWithMePage> => {
        const params = new URLSearchParams();
        if (type) {
          params.set('type', type);
        }
        if (text) {
          params.set('q', text);
        }
        if (scope.limit) {
          params.set('limit', String(scope.limit));
        }
        if (pageParam) {
          params.set('cursor', pageParam);
        }
        const query = params.toString();
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/sharing/shared-with-me${query ? `?${query}` : ''}`,
          method: 'GET',
        });
        if (!resp.success) {
          throw new Error(
            resp.message || 'What is shared with you could not be listed.',
          );
        }
        return {
          items: resp.items,
          spaces: resp.spaces,
          nextCursor: resp.nextCursor ?? null,
          counts: resp.counts,
        };
      },
      initialPageParam: '',
      getNextPageParam: (last: SharedWithMePage) =>
        last.nextCursor ?? undefined,
      ...DEFAULT_QUERY_OPTIONS,
      // Somebody may have shared something since: what is kept is shown at
      // once, and read again behind it.
      staleTime: 30 * 1000,
      refetchOnMount: true,
      enabled: !!user,
    });
  };

  /**
   * Create space
   */
  const useCreateSpace = () => {
    return useMutation({
      mutationFn: async ({
        space,
        organization,
        team,
      }: {
        space: Partial<IAnySpace>;
        organization?: IAnyOrganization;
        team?: {
          id?: string;
          handle?: string;
        };
      }) => {
        const seedSpaceId =
          space.variant === 'course'
            ? (space as ICourse).seedSpace?.id
            : undefined;
        const resp = await requestDatalayer<any>({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces`,
          method: 'POST',
          body: {
            name: space.name,
            description: space.description,
            variant: space.variant,
            public: space.public,
            spaceHandle: space.handle,
            organizationId: organization?.id,
            organizationHandle: organization?.handle,
            teamId: team?.id,
            teamHandle: team?.handle,
            seedSpaceId,
          },
        });

        if (
          (resp as any)?.success === false ||
          (resp as any)?.sucess === false
        ) {
          throw new Error((resp as any)?.message || 'Failed to create space');
        }

        if (!(resp as any)?.space) {
          throw new Error((resp as any)?.message || 'Failed to create space');
        }

        return resp;
      },
      onSuccess: async (resp, _variables) => {
        if (resp.space) {
          const space = toSpace(resp.space);
          // Set detail cache
          queryClient.setQueryData(queryKeys.spaces.detail(space.id), space);
          // Refetch every space list, and wait for it: the caller selects the
          // new space and opens it, and a space picker reading a list without
          // it would put the space selected before back (the user, 21 December 2026).
          await queryClient.invalidateQueries({
            queryKey: queryKeys.spaces.all(),
          });
        }
      },
    });
  };

  /**
   * Update space with optimistic update.
   * Any extra fields (e.g. attached_agent_runtime_name_s) are forwarded to the backend.
   */
  const useUpdateSpace = () => {
    return useMutation({
      mutationFn: async (
        space: Partial<IAnySpace> & Record<string, unknown>,
      ) => {
        const { id, name, description, ...extraFields } = space as any;
        return requestDatalayer({
          // Use the canonical space update route. This keeps project runtime
          // assignment cleanup resilient when stale runtime links must be cleared.
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/${id}`,
          method: 'PUT',
          body: {
            name,
            description,
            ...extraFields,
          },
        });
      },
      onSuccess: (_, space) => {
        const spaceId = space.id ?? '';
        // Invalidate detail cache
        queryClient.invalidateQueries({
          queryKey: queryKeys.spaces.detail(spaceId),
        });
        // Invalidate all space queries
        queryClient.invalidateQueries({
          queryKey: queryKeys.spaces.all(),
        });
      },
    });
  };

  /**
   * Delete a space and all its contents.
   */
  const useDeleteSpace = () => {
    return useMutation({
      mutationFn: async (spaceUid: string) => {
        return requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/${spaceUid}`,
          method: 'DELETE',
        });
      },
      onSuccess: (_resp, deletedSpaceUid) => {
        const deletedUid = String(deletedSpaceUid || '').trim();

        // Invalidate deleted space detail cache and all list queries.
        queryClient.removeQueries({
          queryKey: queryKeys.spaces.detail(deletedUid),
        });
        // Invalidate all space queries
        queryClient.invalidateQueries({
          queryKey: queryKeys.spaces.all(),
        });
      },
    });
  };

  // ============================================================================
  // Notebook Hooks
  // ============================================================================

  /**
   * Get notebook by ID
   */
  const useNotebook = (notebookId: string) => {
    return useQuery({
      queryKey: queryKeys.notebooks.detail(notebookId),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/notebooks/${notebookId}`,
          method: 'GET',
        });
        if (resp.success && resp.notebook) {
          return toNotebook(resp.notebook);
        }
        if ((resp as any)?.code === 'FORBIDDEN') {
          throw new Error(
            resp.message || 'Not authorized to access this notebook',
          );
        }
        throw new Error(resp.message || 'Failed to fetch notebook');
      },
      ...DEFAULT_QUERY_OPTIONS,
      enabled: !!notebookId,
    });
  };

  /**
   * Get notebooks by space
   */
  const useNotebooksBySpace = (spaceId: string) => {
    return useQuery({
      queryKey: queryKeys.notebooks.bySpace(spaceId),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/${spaceId}/items/types/notebook`,
          method: 'GET',
        });
        if (resp.success && resp.items) {
          const notebooks = resp.items.map((n: unknown) => {
            const notebook = toNotebook(n);
            queryClient.setQueryData(
              queryKeys.notebooks.detail(notebook.id),
              notebook,
            );
            return notebook;
          });
          return notebooks;
        }
        return [];
      },
      ...LIST_QUERY_OPTIONS,
      enabled: !!spaceId,
    });
  };

  /**
   * Create notebook
   */
  const useCreateNotebook = () => {
    return useMutation({
      mutationFn: async ({
        spaceId,
        name,
        description,
        notebookType = 'notebook',
        file,
      }: {
        spaceId: string;
        name: string;
        description?: string;
        notebookType?: string;
        file?: File;
      }) => {
        const formData = new FormData();
        formData.append('space_id', spaceId);
        // The spacer reads `spaceId` on some routes, `space_id` on others.
        formData.append('spaceId', spaceId);
        formData.append('notebookType', notebookType);
        formData.append('name', name);
        formData.append('description', description || '');
        if (file) {
          formData.append('file', file);
        }

        const resp = await uploadNotebook(formData);
        return resp;
      },
      onSuccess: (resp, _variables) => {
        if (resp.success && resp.notebook) {
          const notebook = toNotebook(resp.notebook);
          // Set detail cache
          queryClient.setQueryData(
            queryKeys.notebooks.detail(notebook.id),
            notebook,
          );
          // Refetch all notebook queries immediately (including bySpace)
          queryClient.refetchQueries({
            queryKey: queryKeys.notebooks.all(),
          });
          // Refetch space items lists immediately
          queryClient.refetchQueries({ queryKey: queryKeys.items.all() });
        }
      },
    });
  };

  /**
   * Update notebook with optimistic update
   */
  const useUpdateNotebook = () => {
    return useMutation({
      mutationFn: async ({
        id,
        name,
        description,
      }: {
        id: string;
        name: string;
        description: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/notebooks/${id}`,
          method: 'PUT',
          body: { name, description },
        });
      },
      onSuccess: resp => {
        if (resp.success) {
          refreshRenamedArtifact(queryClient, queryKeys.notebooks.all());
        }
      },
    });
  };

  /**
   * Update notebook model
   */
  const useUpdateNotebookModel = () => {
    return useMutation({
      mutationFn: async ({
        notebookId,
        nbformat,
      }: {
        notebookId: string;
        nbformat: unknown;
      }) => {
        return requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/notebooks/${notebookId}/model`,
          method: 'PUT',
          body: { nbformat },
        });
      },
      onSuccess: (_, variables) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.notebooks.detail(variables.notebookId),
        });
        queryClient.invalidateQueries({
          queryKey: queryKeys.notebooks.model(variables.notebookId),
        });
        queryClient.invalidateQueries({
          queryKey: queryKeys.notebooks.all(),
        });
      },
    });
  };

  /**
   * Get a deck by id, its specification inlined as `spec`.
   */
  const useDeck = (deckId: string) => {
    return useQuery({
      queryKey: queryKeys.decks.detail(deckId),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/decks/${deckId}`,
          method: 'GET',
        });
        if (resp.success && resp.deck) {
          return toDeck(resp.deck);
        }
        if ((resp as any)?.code === 'FORBIDDEN') {
          throw new Error(resp.message || 'Not authorized to access this deck');
        }
        throw new Error(resp.message || 'Failed to fetch deck');
      },
      ...DEFAULT_QUERY_OPTIONS,
      enabled: !!deckId,
    });
  };

  /**
   * Get decks by space
   */
  const useDecksBySpace = (spaceId: string) => {
    return useQuery({
      queryKey: queryKeys.decks.bySpace(spaceId),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/${spaceId}/items/types/deck`,
          method: 'GET',
        });
        if (resp.success && resp.items) {
          return resp.items.map((raw: unknown) => {
            const deck = toDeck(raw);
            seedDeckDetail(deck);
            return deck;
          });
        }
        return [];
      },
      ...LIST_QUERY_OPTIONS,
      enabled: !!spaceId,
    });
  };

  /**
   * Create a deck — from an uploaded specification, or the starter one.
   */
  const useCreateDeck = () => {
    return useMutation({
      mutationFn: async ({
        spaceId,
        name,
        description,
        deckType = 'deck',
        file,
      }: {
        spaceId: string;
        name: string;
        description?: string;
        deckType?: string;
        file?: File;
      }) => {
        const formData = new FormData();
        formData.append('space_id', spaceId);
        // The spacer reads `spaceId` on some routes, `space_id` on others.
        formData.append('spaceId', spaceId);
        formData.append('deckType', deckType);
        formData.append('name', name);
        formData.append('description', description || '');
        if (file) {
          formData.append('file', file);
        }
        return uploadDeck(formData);
      },
      onSuccess: resp => {
        if (resp.success && resp.deck) {
          const deck = toDeck(resp.deck);
          seedDeckDetail(deck);
          queryClient.refetchQueries({ queryKey: queryKeys.decks.all() });
          queryClient.refetchQueries({ queryKey: queryKeys.items.all() });
        }
      },
    });
  };

  /**
   * Update a deck's name and description
   */
  const useUpdateDeck = () => {
    return useMutation({
      mutationFn: async ({
        id,
        name,
        description,
      }: {
        id: string;
        name: string;
        description: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/decks/${id}`,
          method: 'PUT',
          body: { name, description },
        });
      },
      onSuccess: resp => {
        if (resp.success) {
          refreshRenamedArtifact(queryClient, queryKeys.decks.all());
        }
      },
    });
  };

  /**
   * Replace a deck's specification, whole, sent as YAML.
   */
  const useUpdateDeckModel = () => {
    return useMutation({
      mutationFn: async ({
        deckId,
        spec,
      }: {
        deckId: string;
        spec: unknown;
      }) => {
        return requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/decks/${deckId}/model`,
          method: 'PUT',
          // YAML, as Spacer keeps it: it refuses any other type.
          body: stringifyDeckSpec(spec),
          headers: { 'Content-Type': DECK_SPEC_CONTENT_TYPE },
        });
      },
      onSuccess: (_, variables) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.decks.detail(variables.deckId),
        });
        queryClient.invalidateQueries({
          queryKey: queryKeys.decks.model(variables.deckId),
        });
        queryClient.invalidateQueries({ queryKey: queryKeys.decks.all() });
      },
    });
  };

  /**
   * Clone a deck into the caller's library (or a space they may change).
   * The spacer writes the specification again under the new uid.
   */
  const useCloneDeck = () => {
    return useMutation({
      mutationFn: async (deckId: string) => {
        return requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/decks/${deckId}/clone`,
          method: 'POST',
        });
      },
      onSuccess: resp => {
        if (resp.success && resp.deck) {
          const deck = toDeck(resp.deck);
          seedDeckDetail(deck);
          queryClient.refetchQueries({ queryKey: queryKeys.decks.all() });
          queryClient.refetchQueries({ queryKey: queryKeys.items.all() });
        }
      },
    });
  };

  /**
   * Get a board by id, its specification inlined as `spec`.
   */
  const useBoard = (boardId: string) => {
    return useQuery({
      queryKey: queryKeys.boards.detail(boardId),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/boards/${boardId}`,
          method: 'GET',
        });
        if (resp.success && resp.board) {
          return toBoard(resp.board);
        }
        if ((resp as any)?.code === 'FORBIDDEN') {
          throw new Error(
            resp.message || 'Not authorized to access this board',
          );
        }
        throw new Error(resp.message || 'Failed to fetch board');
      },
      ...DEFAULT_QUERY_OPTIONS,
      enabled: !!boardId,
    });
  };

  /**
   * Get boards by space
   */
  const useBoardsBySpace = (spaceId: string) => {
    return useQuery({
      queryKey: queryKeys.boards.bySpace(spaceId),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/${spaceId}/items/types/board`,
          method: 'GET',
        });
        if (resp.success && resp.items) {
          return resp.items.map((raw: unknown) => {
            const board = toBoard(raw);
            seedBoardDetail(board);
            return board;
          });
        }
        return [];
      },
      ...LIST_QUERY_OPTIONS,
      enabled: !!spaceId,
    });
  };

  /**
   * Create a board — from an uploaded specification, or the starter one.
   */
  const useCreateBoard = () => {
    return useMutation({
      mutationFn: async ({
        spaceId,
        name,
        description,
        boardType = 'board',
        file,
      }: {
        spaceId: string;
        name: string;
        description?: string;
        boardType?: string;
        file?: File;
      }) => {
        const formData = new FormData();
        formData.append('space_id', spaceId);
        // The spacer reads `spaceId` on some routes, `space_id` on others.
        formData.append('spaceId', spaceId);
        formData.append('boardType', boardType);
        formData.append('name', name);
        formData.append('description', description || '');
        if (file) {
          formData.append('file', file);
        }
        return uploadBoard(formData);
      },
      onSuccess: resp => {
        if (resp.success && resp.board) {
          const board = toBoard(resp.board);
          seedBoardDetail(board);
          queryClient.refetchQueries({ queryKey: queryKeys.boards.all() });
          queryClient.refetchQueries({ queryKey: queryKeys.items.all() });
        }
      },
    });
  };

  /**
   * Update a board's name and description
   */
  const useUpdateBoard = () => {
    return useMutation({
      mutationFn: async ({
        id,
        name,
        description,
      }: {
        id: string;
        name: string;
        description: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/boards/${id}`,
          method: 'PUT',
          body: { name, description },
        });
      },
      onSuccess: resp => {
        if (resp.success) {
          refreshRenamedArtifact(queryClient, queryKeys.boards.all());
        }
      },
    });
  };

  /**
   * Replace a board's specification, whole, sent as YAML.
   */
  const useUpdateBoardModel = () => {
    return useMutation({
      mutationFn: async ({
        boardId,
        spec,
      }: {
        boardId: string;
        spec: unknown;
      }) => {
        return requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/boards/${boardId}/model`,
          method: 'PUT',
          // YAML, as Spacer keeps it: it refuses any other type.
          body: stringifyBoardSpec(spec),
          headers: { 'Content-Type': BOARD_SPEC_CONTENT_TYPE },
        });
      },
      onSuccess: (_, variables) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.boards.detail(variables.boardId),
        });
        queryClient.invalidateQueries({
          queryKey: queryKeys.boards.model(variables.boardId),
        });
        queryClient.invalidateQueries({ queryKey: queryKeys.boards.all() });
      },
    });
  };

  /**
   * Clone a board into the caller's library (or a space they may change).
   * The spacer writes the specification again under the new uid.
   */
  const useCloneBoard = () => {
    return useMutation({
      mutationFn: async (boardId: string) => {
        return requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/boards/${boardId}/clone`,
          method: 'POST',
        });
      },
      onSuccess: resp => {
        if (resp.success && resp.board) {
          const board = toBoard(resp.board);
          seedBoardDetail(board);
          queryClient.refetchQueries({ queryKey: queryKeys.boards.all() });
          queryClient.refetchQueries({ queryKey: queryKeys.items.all() });
        }
      },
    });
  };

  /**
   * The video saved with a deck in its space, or `null` when it has none.
   *
   * Signed URLs that read it for a few hours (`url`, `posterUrl`, and
   * `downloadUrl`, an attachment named after the deck), its captions inline
   * (WebVTT), its size, when it was made, and `stale` — the deck has been
   * edited since: its spec is not the one the video was made from.
   */
  const useSavedDeckVideo = (deckId: string) => {
    return useQuery({
      queryKey: queryKeys.decks.video(deckId),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/decks/${encodeURIComponent(deckId)}/video`,
          method: 'GET',
        });
        if (!resp.success) {
          throw new Error(resp.message || 'Failed to read the deck video');
        }
        return (resp.video ?? null) as SavedDeckVideo | null;
      },
      ...DEFAULT_QUERY_OPTIONS,
      enabled: !!deckId,
    });
  };

  /**
   * Keep the video the deck engine made of a deck with the deck, in its
   * space, replacing the one it had: the MP4, its WebVTT captions, its
   * poster, and the spec it was made from.
   */
  const useSaveDeckVideo = () => {
    return useMutation({
      mutationFn: async ({
        deckId,
        video,
        captions,
        poster,
        spec,
      }: {
        deckId: string;
        video: Blob;
        captions: string;
        poster: Blob;
        spec: unknown;
      }) => {
        const body = new FormData();
        body.append('video', video, 'video.mp4');
        body.append(
          'captions',
          new Blob([captions], { type: 'text/vtt' }),
          'captions.vtt',
        );
        body.append('poster', poster, 'poster.png');
        body.append('spec', JSON.stringify(spec));
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/decks/${encodeURIComponent(deckId)}/video`,
          method: 'PUT',
          body,
        });
        if (!resp.success) {
          throw new Error(resp.message || 'Failed to save the video');
        }
        return resp.video as SavedDeckVideo;
      },
      onSuccess: (video, { deckId }) => {
        queryClient.setQueryData(queryKeys.decks.video(deckId), video);
      },
    });
  };

  /** The deck without its saved video. */
  const useDeleteDeckVideo = () => {
    return useMutation({
      mutationFn: async (deckId: string) => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/decks/${encodeURIComponent(deckId)}/video`,
          method: 'DELETE',
        });
        if (!resp.success) {
          throw new Error(resp.message || 'Failed to remove the video');
        }
        return resp;
      },
      onSuccess: (_, deckId) => {
        queryClient.setQueryData(queryKeys.decks.video(deckId), null);
      },
    });
  };

  /**
   * Clone notebook
   */
  const useCloneNotebook = () => {
    return useMutation({
      mutationFn: async (notebookId: string) => {
        return requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/notebooks/${notebookId}/clone`,
          method: 'POST',
        });
      },
      onSuccess: resp => {
        if (resp.success && resp.notebook) {
          const notebook = toNotebook(resp.notebook);
          // Set detail cache
          queryClient.setQueryData(
            queryKeys.notebooks.detail(notebook.id),
            notebook,
          );
          // Refetch all notebook queries immediately
          queryClient.refetchQueries({
            queryKey: queryKeys.notebooks.all(),
          });
          // Refetch space items lists immediately
          queryClient.refetchQueries({ queryKey: queryKeys.items.all() });
        }
      },
    });
  };

  // ============================================================================
  // Spreadsheet Hooks
  // ============================================================================
  //
  // A spreadsheet is a space item of type `spreadsheet` whose content is a
  // `@datalayer/cells` workbook. It has no routes of its own: it is created,
  // read, renamed, saved and cloned through the documents routes
  // (`/lexicals`, `documentType=spreadsheet`), as a Studio app is, and Spacer
  // refuses a body that is not a workbook.

  /**
   * Get a spreadsheet by id, its workbook inlined as `workbook`.
   */
  const useSpreadsheet = (spreadsheetId: string) => {
    return useQuery({
      queryKey: queryKeys.spreadsheets.detail(spreadsheetId),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/lexicals/${spreadsheetId}`,
          method: 'GET',
        });
        if (resp.success && resp.document) {
          if (resp.document.type_s !== 'spreadsheet') {
            throw new Error('This item is not a spreadsheet.');
          }
          return toSpreadsheet(resp.document);
        }
        if ((resp as any)?.code === 'FORBIDDEN') {
          throw new Error(
            resp.message || 'Not authorized to access this spreadsheet',
          );
        }
        throw new Error(resp.message || 'Failed to fetch spreadsheet');
      },
      ...DEFAULT_QUERY_OPTIONS,
      enabled: !!spreadsheetId,
    });
  };

  /**
   * Get the spreadsheets of a space. A row carries no workbook: the detail
   * cache is not seeded from it.
   */
  const useSpreadsheetsBySpace = (spaceId: string) => {
    return useQuery({
      queryKey: queryKeys.spreadsheets.bySpace(spaceId),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/${spaceId}/items/types/spreadsheet`,
          method: 'GET',
        });
        if (resp.success && resp.items) {
          return resp.items.map((raw: unknown) => toSpreadsheet(raw));
        }
        return [];
      },
      ...LIST_QUERY_OPTIONS,
      enabled: !!spaceId,
    });
  };

  /**
   * Create a spreadsheet from a workbook: the starter one, or one the
   * person brings. Sent as the uploaded file, which Spacer checks.
   */
  const useCreateSpreadsheet = () => {
    return useMutation({
      mutationFn: async ({
        spaceId,
        name,
        description,
        workbook,
      }: {
        spaceId: string;
        name: string;
        description?: string;
        workbook: unknown;
      }) => {
        const formData = new FormData();
        formData.append('spaceId', spaceId);
        formData.append('documentType', 'spreadsheet');
        formData.append('name', name);
        formData.append('description', description || '');
        formData.append(
          'file',
          new File([JSON.stringify(workbook)], `${name}.cells.json`, {
            type: 'application/json',
          }),
        );
        return uploadDocument(formData);
      },
      onSuccess: resp => {
        if (resp.success && resp.document) {
          // The answer carries no model: the editor reads the spreadsheet
          // from the server rather than from a seeded, empty detail.
          queryClient.invalidateQueries({
            queryKey: queryKeys.spreadsheets.detail(resp.document.uid),
          });
          queryClient.refetchQueries({
            queryKey: queryKeys.spreadsheets.all(),
          });
          queryClient.refetchQueries({ queryKey: queryKeys.items.all() });
        }
      },
    });
  };

  /**
   * Update a spreadsheet's name and description.
   */
  const useUpdateSpreadsheet = () => {
    return useMutation({
      mutationFn: async ({
        id,
        name,
        description,
      }: {
        id: string;
        name: string;
        description: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/lexicals/${id}`,
          method: 'PUT',
          body: { name, description },
        });
      },
      onSuccess: resp => {
        if (resp.success) {
          refreshRenamedArtifact(queryClient, queryKeys.spreadsheets.all());
        }
      },
    });
  };

  /**
   * Replace a spreadsheet's workbook, whole. A refusal (a workbook Spacer
   * does not accept) is thrown, not answered as a success.
   */
  const useUpdateSpreadsheetModel = () => {
    return useMutation({
      mutationFn: async ({
        id,
        workbook,
      }: {
        id: string;
        workbook: unknown;
      }) => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/lexicals/${id}/model`,
          method: 'PUT',
          body: { model: workbook },
        });
        if (!resp.success) {
          throw new Error(resp.message || 'The spreadsheet was not saved.');
        }
        return resp;
      },
      onSuccess: (_, variables) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.spreadsheets.detail(variables.id),
        });
        queryClient.invalidateQueries({
          queryKey: queryKeys.spreadsheets.all(),
        });
      },
    });
  };

  /**
   * Clone a spreadsheet into the caller's library: the reuse the library
   * counts for a published one.
   */
  const useCloneSpreadsheet = () => {
    return useMutation({
      mutationFn: async (spreadsheetId: string) => {
        return requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/lexicals/${spreadsheetId}/clone`,
          method: 'POST',
        });
      },
      onSuccess: resp => {
        if (resp.success && resp.document) {
          queryClient.refetchQueries({
            queryKey: queryKeys.spreadsheets.all(),
          });
          queryClient.refetchQueries({ queryKey: queryKeys.items.all() });
        }
      },
    });
  };

  // ============================================================================
  // Document Hooks
  // ============================================================================

  /**
   * Get document by ID
   */
  const useDocument = (documentId: string) => {
    return useQuery({
      queryKey: queryKeys.documents.detail(documentId),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/lexicals/${documentId}`,
          method: 'GET',
        });
        if (resp.success && resp.document) {
          return toDocument(resp.document);
        }
        if ((resp as any)?.code === 'FORBIDDEN') {
          throw new Error(
            resp.message || 'Not authorized to access this document',
          );
        }
        throw new Error(resp.message || 'Failed to fetch document');
      },
      ...DEFAULT_QUERY_OPTIONS,
      enabled: !!documentId,
    });
  };

  /**
   * Get documents by space
   */
  const useDocumentsBySpace = (spaceId: string) => {
    return useQuery({
      queryKey: queryKeys.documents.bySpace(spaceId),
      queryFn: async () => {
        if (!spaceId) {
          return [];
        }
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/${spaceId}/items/types/document`,
          method: 'GET',
        });
        if (resp.success && resp.items) {
          const documents = resp.items.map((d: unknown) => {
            const doc = toDocument(d);
            queryClient.setQueryData(queryKeys.documents.detail(doc.id), doc);
            return doc;
          });
          return documents;
        }
        return [];
      },
      ...LIST_QUERY_OPTIONS,
      enabled: !!spaceId,
    });
  };

  /**
   * Update document
   */
  const useUpdateDocument = () => {
    return useMutation({
      mutationFn: async ({
        id,
        name,
        description,
      }: {
        id: string;
        name: string;
        description: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/lexicals/${id}`,
          method: 'PUT',
          body: { name, description },
        });
      },
      onSuccess: resp => {
        if (resp.success) {
          refreshRenamedArtifact(queryClient, queryKeys.documents.all());
        }
      },
    });
  };

  /**
   * Update document model
   */
  const useUpdateDocumentModel = () => {
    return useMutation({
      mutationFn: async ({ id, model }: { id: string; model: unknown }) => {
        return requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/lexicals/${id}/model`,
          method: 'PUT',
          body: { model },
        });
      },
      onSuccess: (_, variables) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.documents.detail(variables.id),
        });
        queryClient.invalidateQueries({
          queryKey: queryKeys.documents.all(),
        });
      },
    });
  };

  /**
   * Create document
   */
  const useCreateDocument = () => {
    return useMutation({
      mutationFn: async ({
        spaceId,
        name,
        description,
        documentType = 'document',
        file,
      }: {
        spaceId: string;
        name: string;
        description?: string;
        documentType?: string;
        file?: File;
      }) => {
        const formData = new FormData();
        formData.append('spaceId', spaceId);
        formData.append('documentType', documentType);
        formData.append('name', name);
        formData.append('description', description || '');
        if (file) {
          formData.append('file', file);
        }

        const resp = await uploadDocument(formData);
        return resp;
      },
      onSuccess: (resp, _variables) => {
        if (resp.success && resp.document) {
          const document = toDocument(resp.document);
          /*
           * The creation answer carries no model — the spacer keeps the
           * model with the content, and only the GET of a document answers
           * with it. Seeding the detail cache here would hand the editor a
           * document without a model, shown as a blank page: the cache is
           * invalidated instead, so an editor opening on the creation reads
           * the document from the server, model included.
           */
          queryClient.invalidateQueries({
            queryKey: queryKeys.documents.detail(document.id),
          });
          // Refetch all document queries immediately (including bySpace)
          queryClient.refetchQueries({
            queryKey: queryKeys.documents.all(),
          });
          // Refetch space items lists immediately
          queryClient.refetchQueries({ queryKey: queryKeys.items.all() });
        }
      },
    });
  };

  /**
   * Clone document
   */
  const useCloneDocument = () => {
    return useMutation({
      mutationFn: async (documentId: string) => {
        return requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/lexicals/${documentId}/clone`,
          method: 'POST',
        });
      },
      onSuccess: resp => {
        if (resp.success && resp.document) {
          const doc = toDocument(resp.document);
          // Set detail cache
          queryClient.setQueryData(queryKeys.documents.detail(doc.id), doc);
          // Refetch all document queries immediately
          queryClient.refetchQueries({
            queryKey: queryKeys.documents.all(),
          });
          // Refetch space items lists immediately
          queryClient.refetchQueries({ queryKey: queryKeys.items.all() });
        }
      },
    });
  };

  // ============================================================================
  // Page Hooks
  // ============================================================================

  // ============================================================================
  // Secret, Token Hooks
  // ============================================================================

  type PrincipalScopeOptions = {
    principalUid?: string;
    principalKind?: 'personal' | 'organization' | 'team';
  };

  /**
   * Get all secrets
   */
  // TODO: Previously this hook pre-populated individual secret caches with setQueryData,
  // but this prevented useSecret from fetching fresh data (e.g., the value field).
  // Consider re-adding cache pre-population if the list endpoint returns full secret data,
  // or use a different query key pattern for partial vs full secret data.
  const useSecrets = (
    options?: PrincipalScopeOptions & {
      /**
       * `false` reads nothing: a page a visitor opens signed out, whose 401
       * would otherwise send them to the sign-in.
       */
      enabled?: boolean;
    },
  ) => {
    const principalUid = options?.principalUid;
    const principalKind = options?.principalKind;
    return useQuery({
      queryKey: [
        ...queryKeys.secrets.all(),
        principalUid || 'self',
        principalKind || '',
      ],
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: withAccountUidQuery(
            `${configuration.iamUrl}/api/iam/v1/secrets`,
            principalUid,
            principalKind,
          ),
          method: 'GET',
        });
        if (resp.success && resp.secrets) {
          const secrets = resp.secrets
            .map((s: unknown) => toSecret(s))
            .filter(Boolean);
          return secrets;
        }
        return [];
      },
      ...DEFAULT_QUERY_OPTIONS,
      refetchOnMount: true, // Override to refetch when stale after invalidation
      enabled: options?.enabled ?? true,
    });
  };

  /**
   * Create secret
   */
  const useCreateSecret = (options?: PrincipalScopeOptions) => {
    const principalUid = options?.principalUid;
    const principalKind = options?.principalKind;
    return useMutation({
      mutationFn: async (secret: Omit<ISecret, 'id'>) => {
        return requestDatalayer({
          url: withAccountUidQuery(
            `${configuration.iamUrl}/api/iam/v1/secrets`,
            principalUid,
            principalKind,
          ),
          method: 'POST',
          body: { ...secret },
        });
      },
      onSuccess: resp => {
        if (resp.success && resp.secret) {
          const sec = toSecret(resp.secret);
          if (sec) {
            queryClient.setQueryData(queryKeys.secrets.detail(sec.id), sec);
          }
        }
        queryClient.invalidateQueries({ queryKey: queryKeys.secrets.all() });
      },
    });
  };

  /**
   * Delete secret
   */
  const useDeleteSecret = (options?: PrincipalScopeOptions) => {
    const principalUid = options?.principalUid;
    const principalKind = options?.principalKind;
    return useMutation({
      mutationFn: async (secretId: string) => {
        return requestDatalayer({
          url: withAccountUidQuery(
            `${configuration.iamUrl}/api/iam/v1/secrets/${secretId}`,
            principalUid,
            principalKind,
          ),
          method: 'DELETE',
        });
      },
      onSuccess: (_, secretId) => {
        queryClient.removeQueries({
          queryKey: queryKeys.secrets.detail(secretId),
        });
        queryClient.invalidateQueries({ queryKey: queryKeys.secrets.all() });
      },
    });
  };

  /**
   * Get all tokens
   */
  const useTokens = () => {
    return useQuery({
      queryKey: queryKeys.tokens.all(),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/api-keys`,
          method: 'GET',
        });
        const tokenItems = asArray(
          resp?.apiKeys ?? resp?.api_keys ?? resp?.tokens,
        );
        if (resp.success && tokenItems.length > 0) {
          const tokens = tokenItems
            .map((t: unknown) => {
              const token = toToken(t);
              if (token) {
                queryClient.setQueryData(
                  queryKeys.tokens.detail(token.id),
                  token,
                );
              }
              return token;
            })
            .filter(Boolean);
          return tokens;
        }
        return [];
      },
      ...DEFAULT_QUERY_OPTIONS,
      refetchOnMount: true, // Override to refetch when stale after invalidation
    });
  };

  /**
   * Create token
   */
  const useCreateToken = () => {
    return useMutation({
      mutationFn: async (token: Omit<IIAMToken, 'id' | 'value'>) => {
        const resp = await requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/api-keys`,
          method: 'POST',
          body: {
            ...token,
            expirationDate: token.expirationDate.getTime(),
          },
        });
        // Transform the token in the response
        const tokenPayload = resp?.apiKey ?? resp?.api_key ?? resp?.token;
        if (resp.success && tokenPayload) {
          resp.token = toToken(tokenPayload);
        }
        return resp;
      },
      onSuccess: resp => {
        if (resp.success && resp.token) {
          queryClient.setQueryData(
            queryKeys.tokens.detail(resp.token.id),
            resp.token,
          );
        }
        queryClient.invalidateQueries({ queryKey: queryKeys.tokens.all() });
      },
    });
  };

  // ============================================================================
  // Contact Hooks
  // ============================================================================

  /**
   * Get contact by ID
   */
  const useContact = (contactId: string, options?: { enabled?: boolean }) => {
    return useQuery({
      queryKey: queryKeys.contacts.detail(contactId),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.growthUrl}/api/growth/v1/contacts/${contactId}`,
          method: 'GET',
        });
        if (resp.success && resp.contact) {
          const contact = toContact(resp.contact);
          if (contact) {
            queryClient.setQueryData(
              queryKeys.contacts.byHandle(contact.handle),
              contact,
            );
          }
          return contact;
        }
        throw new Error(resp.message || 'Failed to fetch contact');
      },
      ...DEFAULT_QUERY_OPTIONS,
      enabled: options?.enabled ?? !!contactId,
    });
  };

  /**
   * Search contacts
   */
  const useSearchContacts = (query: string) => {
    return useQuery({
      queryKey: queryKeys.contacts.search(query),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.growthUrl}/api/growth/v1/contacts/search`,
          method: 'POST',
          body: { query },
        });
        if (resp.success && resp.contacts) {
          const contacts = resp.contacts
            .map((c: unknown) => {
              const contact = toContact(c);
              if (contact) {
                queryClient.setQueryData(
                  queryKeys.contacts.detail(contact.id),
                  contact,
                );
                queryClient.setQueryData(
                  queryKeys.contacts.byHandle(contact.handle),
                  contact,
                );
              }
              return contact;
            })
            .filter(Boolean);
          return contacts;
        }
        return [];
      },
      ...DEFAULT_QUERY_OPTIONS,
      enabled: !!query && query.length > 0,
    });
  };

  /**
   * Create contact
   */
  const useCreateContact = () => {
    return useMutation({
      mutationFn: async (contact: IContact) => {
        return requestDatalayer({
          url: `${configuration.growthUrl}/api/growth/v1/contacts`,
          method: 'POST',
          body: { contact },
        });
      },
      onSuccess: resp => {
        if (resp.success && resp.contact) {
          const contact = toContact(resp.contact);
          if (contact) {
            // Set detail cache
            queryClient.setQueryData(
              queryKeys.contacts.detail(contact.id),
              contact,
            );
            // Invalidate all contact queries
            queryClient.invalidateQueries({
              queryKey: queryKeys.contacts.all(),
            });
          }
        }
      },
    });
  };

  /**
   * Update contact
   */
  const useUpdateContact = () => {
    return useMutation({
      mutationFn: async ({
        contactId,
        contact,
      }: {
        contactId: string;
        contact: IContact;
      }) => {
        return requestDatalayer({
          url: `${configuration.growthUrl}/api/growth/v1/contacts/${contactId}`,
          method: 'PUT',
          body: { contact },
        });
      },
      onSuccess: (_, variables) => {
        // Invalidate detail cache
        queryClient.invalidateQueries({
          queryKey: queryKeys.contacts.detail(variables.contactId),
        });
        // Invalidate contact list queries (avoid re-fetching deleted detail)
        queryClient.invalidateQueries({
          queryKey: queryKeys.contacts.lists(),
        });
      },
    });
  };

  /**
   * Delete contact
   */
  const useDeleteContact = () => {
    return useMutation({
      mutationFn: async (contactId: string) => {
        return requestDatalayer({
          url: `${configuration.growthUrl}/api/growth/v1/contacts/${contactId}`,
          method: 'DELETE',
        });
      },
      onSuccess: (_, contactId) => {
        // The deleted contact's queries go, never fetched again.
        queryClient.removeQueries({
          queryKey: queryKeys.contacts.detail(contactId),
        });
        // The others are marked stale, not refetched now: the deleted contact's page
        // is still mounted until it navigates, and a refetch now would ask for the
        // contact that is gone ("the contact can not be found").
        // The list is fetched again by the page that shows it.
        queryClient.invalidateQueries({
          queryKey: queryKeys.contacts.all(),
          refetchType: 'none',
        });
      },
    });
  };

  // ============================================================================
  // Delete Item Hook (generic)
  // ============================================================================

  /**
   * Delete any item (notebook, document, cell, etc.)
   */
  const useDeleteItem = () => {
    return useMutation({
      mutationFn: async (itemId: string) => {
        return requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/items/${itemId}`,
          method: 'DELETE',
        });
      },
      onSuccess: (_, itemId) => {
        // Remove from all possible item caches
        queryClient.removeQueries({
          queryKey: queryKeys.notebooks.detail(itemId),
        });
        queryClient.removeQueries({
          queryKey: queryKeys.documents.detail(itemId),
        });
        queryClient.removeQueries({ queryKey: queryKeys.decks.detail(itemId) });
        queryClient.removeQueries({
          queryKey: queryKeys.boards.detail(itemId),
        });
        queryClient.removeQueries({
          queryKey: queryKeys.spreadsheets.detail(itemId),
        });
        queryClient.removeQueries({ queryKey: queryKeys.cells.detail(itemId) });
        queryClient.removeQueries({
          queryKey: queryKeys.lessons.detail(itemId),
        });
        queryClient.removeQueries({
          queryKey: queryKeys.exercises.detail(itemId),
        });
        queryClient.removeQueries({
          queryKey: queryKeys.assignments.detail(itemId),
        });

        // Invalidate all artifact type queries
        queryClient.invalidateQueries({ queryKey: queryKeys.notebooks.all() });
        queryClient.invalidateQueries({ queryKey: queryKeys.documents.all() });
        queryClient.invalidateQueries({ queryKey: queryKeys.decks.all() });
        queryClient.invalidateQueries({ queryKey: queryKeys.boards.all() });
        queryClient.invalidateQueries({
          queryKey: queryKeys.spreadsheets.all(),
        });
        queryClient.invalidateQueries({ queryKey: queryKeys.cells.all() });
        queryClient.invalidateQueries({ queryKey: queryKeys.lessons.all() });
        queryClient.invalidateQueries({ queryKey: queryKeys.exercises.all() });
        queryClient.invalidateQueries({
          queryKey: queryKeys.assignments.all(),
        });
        // Invalidate space items lists
        queryClient.invalidateQueries({ queryKey: queryKeys.items.all() });
      },
    });
  };

  // ============================================================================
  // Core CRUD Operations - Refresh & Get Methods
  // ============================================================================

  /**
   * Get single secret by ID
   */
  const useSecret = (
    secretId: string,
    options?: {
      principalUid?: string;
      principalKind?: 'personal' | 'organization' | 'team';
      enabled?: boolean;
      refetchOnMount?: boolean | 'always';
      staleTime?: number;
      gcTime?: number;
    },
  ) => {
    const principalUid = options?.principalUid;
    const principalKind = options?.principalKind;
    return useQuery({
      queryKey: [
        ...queryKeys.secrets.detail(secretId),
        principalUid || 'self',
        principalKind || '',
      ],
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: withAccountUidQuery(
            `${configuration.iamUrl}/api/iam/v1/secrets/${secretId}`,
            principalUid,
            principalKind,
          ),
          method: 'GET',
        });
        if (resp.success && resp.secret) {
          return toSecret(resp.secret);
        }
        return null;
      },
      ...DEFAULT_QUERY_OPTIONS,
      enabled: options?.enabled ?? !!secretId,
      refetchOnMount:
        options?.refetchOnMount ?? DEFAULT_QUERY_OPTIONS.refetchOnMount,
      staleTime: options?.staleTime ?? DEFAULT_QUERY_OPTIONS.staleTime,
      gcTime: options?.gcTime ?? DEFAULT_QUERY_OPTIONS.gcTime,
    });
  };

  /**
   * Update secret
   */
  const useUpdateSecret = (options?: PrincipalScopeOptions) => {
    const principalUid = options?.principalUid;
    const principalKind = options?.principalKind;
    return useMutation({
      mutationFn: async (secret: ISecret) => {
        return requestDatalayer({
          url: withAccountUidQuery(
            `${configuration.iamUrl}/api/iam/v1/secrets/${secret.id}`,
            principalUid,
            principalKind,
          ),
          method: 'PUT',
          body: { ...secret },
        });
      },
      onSuccess: resp => {
        if (resp.success && resp.secret) {
          const sec = toSecret(resp.secret);
          if (sec) {
            queryClient.setQueryData(queryKeys.secrets.detail(sec.id), sec);
          }
        }
        queryClient.invalidateQueries({ queryKey: queryKeys.secrets.all() });
      },
    });
  };

  /**
   * Get single token by ID
   */
  const useToken = (tokenId: string) => {
    return useQuery({
      queryKey: queryKeys.tokens.detail(tokenId),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/api-keys/${tokenId}`,
          method: 'GET',
        });
        const tokenPayload = resp?.apiKey ?? resp?.api_key ?? resp?.token;
        if (resp.success && tokenPayload) {
          return toToken(tokenPayload);
        }
        return null;
      },
      ...DEFAULT_QUERY_OPTIONS,
      enabled: !!tokenId,
    });
  };

  /**
   * Reveal a token's value, on demand.
   *
   * A mutation, not a query: the value is fetched only when the person asks
   * (reveal or copy), never on a page's load, and never kept in the query
   * cache. IAM answers it to the key's owner from a browser session only; an
   * API-key caller is refused with 403.
   */
  const useTokenValue = () => {
    return useMutation({
      mutationFn: async (tokenId: string): Promise<string> => {
        const resp = await requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/api-keys/${tokenId}/value`,
          method: 'GET',
          // The page says why in its own words, the server's sentence first.
          notifyOnError: false,
        });
        if (!resp?.success || typeof resp.value !== 'string' || !resp.value) {
          // A 404 carries the server's sentence (an unknown key, or one
          // whose value was not kept at its creation), shown as it is.
          throw Object.assign(
            new Error(resp?.message || 'The API key value is not available.'),
            { status: resp?.status },
          );
        }
        return resp.value;
      },
      // The value is not kept in the mutation cache once the page is left.
      gcTime: 0,
    });
  };

  /**
   * Update token
   */
  const useUpdateToken = () => {
    return useMutation({
      mutationFn: async (token: IIAMToken) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/api-keys/${token.id}`,
          method: 'PUT',
          body: { ...token },
        });
      },
      onSuccess: resp => {
        const tokenPayload = resp?.apiKey ?? resp?.api_key ?? resp?.token;
        if (resp.success && tokenPayload) {
          const tok = toToken(tokenPayload);
          if (tok) {
            queryClient.setQueryData(queryKeys.tokens.detail(tok.id), tok);
          }
        }
        queryClient.invalidateQueries({ queryKey: queryKeys.tokens.all() });
      },
    });
  };

  /**
   * Delete token by ID
   */
  const useDeleteToken = () => {
    return useMutation({
      mutationFn: async (tokenId: string) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/api-keys/${tokenId}`,
          method: 'DELETE',
        });
      },
      onSuccess: (_, tokenId) => {
        queryClient.removeQueries({
          queryKey: queryKeys.tokens.detail(tokenId),
        });
        queryClient.invalidateQueries({ queryKey: queryKeys.tokens.all() });
      },
    });
  };

  /**
   * Get contact by handle
   */
  const useContactByHandle = (handle: string) => {
    return useQuery({
      queryKey: queryKeys.contacts.byHandle(handle),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.growthUrl}/api/growth/v1/contacts/handle/${handle}`,
          method: 'GET',
        });
        if (resp.success && resp.contact) {
          const contact = toContact(resp.contact);
          if (contact) {
            queryClient.setQueryData(
              queryKeys.contacts.detail(contact.id),
              contact,
            );
          }
          return contact;
        }
        return null;
      },
      ...DEFAULT_QUERY_OPTIONS,
      enabled: !!handle,
    });
  };

  /**
   * Get team by handle
   */
  const useTeamByHandle = (handle: string) => {
    return useQuery({
      queryKey: queryKeys.teams.byHandle(handle),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/teams/handle/${handle}`,
          method: 'GET',
        });
        if (resp.success && resp.team) {
          const team = toTeam(resp.team, resp.team.organization_uid);
          if (team) {
            queryClient.setQueryData(queryKeys.teams.detail(team.id), team);
          }
          return team;
        }
        return null;
      },
      ...DEFAULT_QUERY_OPTIONS,
      enabled: !!handle,
    });
  };

  /**
   * Get organization space by handle
   */
  const useOrganizationSpaceByHandle = (
    organizationId: string,
    handle: string,
  ) => {
    return useQuery({
      queryKey: queryKeys.spaces.orgSpaceByHandle(organizationId, handle),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/organizations/${organizationId}/spaces/handle/${handle}`,
          method: 'GET',
        });
        if (resp.success && resp.space) {
          const space = toSpace(resp.space);
          if (space) {
            queryClient.setQueryData(queryKeys.spaces.detail(space.id), space);
          }
          return space;
        }
        if ((resp as any)?.code === 'FORBIDDEN') {
          throw new Error(
            resp.message || 'Not authorized to access this space',
          );
        }
        return null;
      },
      ...DEFAULT_QUERY_OPTIONS,
      enabled: !!organizationId && !!handle,
    });
  };

  /**
   * Get user space (personal space)
   */
  const useUserSpace = (spaceId: string) => {
    return useQuery({
      queryKey: queryKeys.spaces.detail(spaceId),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/${spaceId}`,
          method: 'GET',
        });
        if (resp.success && resp.space) {
          return toSpace(resp.space);
        }
        return null;
      },
      ...DEFAULT_QUERY_OPTIONS,
      enabled: !!spaceId,
    });
  };

  /**
   * Get user space by handle (personal space)
   * This reads from the cache populated by useUserSpaces()
   */
  const useUserSpaceByHandle = (handle: string) => {
    return useQuery({
      queryKey: queryKeys.spaces.byHandle(handle),
      queryFn: async () => {
        // First check if we have it in the cache from useUserSpaces()
        const cached = queryClient.getQueryData(
          queryKeys.spaces.byHandle(handle),
        );
        if (cached) {
          return cached;
        }

        // If not in cache, fetch all user spaces which will populate it
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/users/me`,
          method: 'GET',
        });

        if (resp.success && resp.spaces) {
          let targetSpace: IAnySpace | null = null;
          resp.spaces.forEach((spc: unknown) => {
            const space = toSpace(spc);
            if (space) {
              queryClient.setQueryData(
                queryKeys.spaces.detail(space.id),
                space,
              );
              queryClient.setQueryData(
                queryKeys.spaces.byHandle(space.handle),
                space,
              );
              if (space.handle === handle) {
                targetSpace = space;
              }
            }
          });
          return targetSpace;
        }
        if ((resp as any)?.code === 'FORBIDDEN') {
          throw new Error(
            resp.message || 'Not authorized to access this space',
          );
        }
        return null;
      },
      ...DEFAULT_QUERY_OPTIONS,
      enabled: !!handle && !!user,
    });
  };

  /**
   * Update organization space
   */
  const useUpdateOrganizationSpace = () => {
    return useMutation({
      mutationFn: async ({
        organizationId,
        spaceId,
        updates,
      }: {
        organizationId: string;
        spaceId: string;
        updates: Partial<IAnySpace>;
      }) => {
        return requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/organizations/${organizationId}/spaces/${spaceId}`,
          method: 'PUT',
          body: updates,
        });
      },
      onSuccess: (_, { spaceId }) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.spaces.detail(spaceId),
        });
        queryClient.invalidateQueries({
          queryKey: queryKeys.spaces.all(),
        });
      },
    });
  };

  // ============================================================================
  // Member Management & User Extensions
  // ============================================================================

  /**
   * Refresh user data by ID (re-fetch from API)
   */
  const useRefreshUser = () => {
    return useMutation({
      mutationFn: async (userId: string) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/users/${userId}`,
          method: 'GET',
        });
      },
      onSuccess: (resp, userId) => {
        if (resp.success && resp.user) {
          const user = toUser(resp.user);
          if (user) {
            queryClient.setQueryData(queryKeys.users.detail(userId), user);
            if (user.handle) {
              queryClient.setQueryData(
                queryKeys.users.byHandle(user.handle),
                user,
              );
            }
          }
        }
        queryClient.invalidateQueries({ queryKey: queryKeys.users.all() });
      },
    });
  };

  /**
   * Get user credits
   */
  const useUserCredits = (userId: string) => {
    return useQuery({
      queryKey: [...queryKeys.users.detail(userId), 'credits'] as const,
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/usage/credits/users/${userId}`,
          method: 'GET',
        });
        if (resp.success) {
          return resp.credits || 0;
        }
        return 0;
      },
      ...DEFAULT_QUERY_OPTIONS,
      enabled: !!userId,
    });
  };

  /**
   * Update user credits
   */
  const useUpdateUserCredits = () => {
    return useMutation({
      mutationFn: async ({
        userId,
        credits,
        brand,
      }: {
        userId: string;
        credits: number;
        brand?: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/usage/credits/users/${userId}`,
          method: 'PUT',
          body: { credits, brand },
        });
      },
      onSuccess: (_, { userId }) => {
        queryClient.invalidateQueries({
          queryKey: [...queryKeys.users.detail(userId), 'credits'],
        });
      },
    });
  };

  /**
   * Add member to organization
   */
  const useAddMemberToOrganization = () => {
    return useMutation({
      mutationFn: async ({
        organizationId,
        userId,
      }: {
        organizationId: string;
        userId: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/organizations/${organizationId}/members/${userId}`,
          method: 'POST',
        });
      },
      onSuccess: (_, { organizationId }) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.organizations.members(organizationId),
        });
        queryClient.invalidateQueries({
          queryKey: queryKeys.organizations.detail(organizationId),
        });
      },
    });
  };

  /**
   * Remove member from organization
   */
  const useRemoveMemberFromOrganization = () => {
    return useMutation({
      mutationFn: async ({
        organizationId,
        userId,
      }: {
        organizationId: string;
        userId: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/organizations/${organizationId}/members/${userId}`,
          method: 'DELETE',
        });
      },
      onSuccess: (_, { organizationId }) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.organizations.members(organizationId),
        });
        queryClient.invalidateQueries({
          queryKey: queryKeys.organizations.detail(organizationId),
        });
      },
    });
  };

  /**
   * Add role to organization member
   */
  const useAddRoleToOrganizationMember = () => {
    return useMutation({
      mutationFn: async ({
        organizationId,
        userId,
        roleName,
      }: {
        organizationId: string;
        userId: string;
        roleName: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/organizations/${organizationId}/members/${userId}/roles/${roleName}`,
          method: 'POST',
        });
      },
      onSuccess: (_, { organizationId }) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.organizations.members(organizationId),
        });
      },
    });
  };

  /**
   * Remove role from organization member
   */
  const useRemoveRoleFromOrganizationMember = () => {
    return useMutation({
      mutationFn: async ({
        organizationId,
        userId,
        roleName,
      }: {
        organizationId: string;
        userId: string;
        roleName: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/organizations/${organizationId}/members/${userId}/roles/${roleName}`,
          method: 'DELETE',
        });
      },
      onSuccess: (_, { organizationId }) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.organizations.members(organizationId),
        });
      },
    });
  };

  /**
   * Add member to team
   */
  const useAddMemberToTeam = () => {
    return useMutation({
      mutationFn: async ({
        teamId,
        userId,
      }: {
        teamId: string;
        userId: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/teams/${teamId}/members/${userId}`,
          method: 'POST',
        });
      },
      onSuccess: (_, { teamId }) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.teams.members(teamId),
        });
        queryClient.invalidateQueries({
          queryKey: queryKeys.teams.detail(teamId),
        });
      },
    });
  };

  /**
   * Remove member from team
   */
  const useRemoveMemberFromTeam = () => {
    return useMutation({
      mutationFn: async ({
        teamId,
        userId,
      }: {
        teamId: string;
        userId: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/teams/${teamId}/members/${userId}`,
          method: 'DELETE',
        });
      },
      onSuccess: (_, { teamId }) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.teams.members(teamId),
        });
        queryClient.invalidateQueries({
          queryKey: queryKeys.teams.detail(teamId),
        });
      },
    });
  };

  /**
   * Add role to team member
   */
  const useAddRoleToTeamMember = () => {
    return useMutation({
      mutationFn: async ({
        teamId,
        userId,
        roleName,
      }: {
        teamId: string;
        userId: string;
        roleName: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/teams/${teamId}/members/${userId}/roles/${roleName}`,
          method: 'POST',
        });
      },
      onSuccess: (_, { teamId }) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.teams.members(teamId),
        });
      },
    });
  };

  /**
   * Remove role from team member
   */
  const useRemoveRoleFromTeamMember = () => {
    return useMutation({
      mutationFn: async ({
        teamId,
        userId,
        roleName,
      }: {
        teamId: string;
        userId: string;
        roleName: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/teams/${teamId}/members/${userId}/roles/${roleName}`,
          method: 'DELETE',
        });
      },
      onSuccess: (_, { teamId }) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.teams.members(teamId),
        });
      },
    });
  };

  /**
   * Add member to organization space
   */
  const useAddMemberToOrganizationSpace = () => {
    return useMutation({
      mutationFn: async ({
        organizationId,
        spaceId,
        accountId,
      }: {
        organizationId: string;
        spaceId: string;
        accountId: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/${spaceId}/organizations/${organizationId}/members/${accountId}`,
          method: 'POST',
        });
      },
      onSuccess: (_, { spaceId }) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.spaces.members(spaceId),
        });
        queryClient.invalidateQueries({
          queryKey: queryKeys.spaces.detail(spaceId),
        });
      },
    });
  };

  /**
   * Remove member from organization space
   */
  const useRemoveMemberFromOrganizationSpace = () => {
    return useMutation({
      mutationFn: async ({
        organizationId,
        spaceId,
        accountId,
      }: {
        organizationId: string;
        spaceId: string;
        accountId: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/${spaceId}/organizations/${organizationId}/members/${accountId}`,
          method: 'DELETE',
        });
      },
      onSuccess: (_, { spaceId }) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.spaces.members(spaceId),
        });
        queryClient.invalidateQueries({
          queryKey: queryKeys.spaces.detail(spaceId),
        });
      },
    });
  };

  /**
   * Make space public
   */
  const useMakeSpacePublic = () => {
    return useMutation({
      mutationFn: async (spaceId: string) => {
        return requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/${spaceId}/public`,
          method: 'PUT',
        });
      },
      onSuccess: (_, spaceId) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.spaces.detail(spaceId),
        });
      },
    });
  };

  /**
   * Make space private
   */
  const useMakeSpacePrivate = () => {
    return useMutation({
      mutationFn: async (spaceId: string) => {
        return requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/${spaceId}/private`,
          method: 'PUT',
        });
      },
      onSuccess: (_, spaceId) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.spaces.detail(spaceId),
        });
      },
    });
  };

  // ============================================================================
  // Authentication, Roles, Schools, and Refresh Methods
  // ============================================================================

  /**
   * Change user password
   */
  const useChangePassword = () => {
    return useMutation({
      mutationFn: async ({
        handle,
        password,
        passwordConfirm,
      }: {
        handle: string;
        password: string;
        passwordConfirm: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/password`,
          method: 'PUT',
          body: { handle, password, passwordConfirm },
        });
      },
    });
  };

  /**
   * Request email update
   */
  const useRequestEmailUpdate = () => {
    return useMutation({
      mutationFn: async (email: string) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/me/email`,
          method: 'PUT',
          body: { email },
        });
      },
    });
  };

  /**
   * Confirm email update with token
   */
  const useConfirmEmailUpdate = () => {
    return useMutation({
      mutationFn: async (token: string) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/me/email`,
          method: 'POST',
          body: { token },
        });
      },
      onSuccess: () => {
        // Invalidate current user cache
        queryClient.invalidateQueries({ queryKey: queryKeys.auth.me() });
      },
    });
  };

  /**
   * Assign role to user
   */
  const useAssignRoleToUser = () => {
    return useMutation({
      mutationFn: async ({
        userId,
        roleName,
      }: {
        userId: string;
        roleName: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/users/${userId}/roles/${roleName}`,
          method: 'POST',
        });
      },
      onSuccess: (_, { userId }) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.users.detail(userId),
        });
      },
    });
  };

  /**
   * Unassign role from user
   */
  const useUnassignRoleFromUser = () => {
    return useMutation({
      mutationFn: async ({
        userId,
        roleName,
      }: {
        userId: string;
        roleName: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/users/${userId}/roles/${roleName}`,
          method: 'DELETE',
        });
      },
      onSuccess: (_, { userId }) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.users.detail(userId),
        });
      },
    });
  };

  /**
   * Get all schools
   */
  const useSchools = () => {
    return useQuery({
      queryKey: ['schools'] as const,
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/organizations/schools`,
          method: 'GET',
        });
        if (resp.success && resp.orgs) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const schools: ISchool[] = resp.orgs.map((s: any) => ({
            id: s.uid,
            type: 'school' as const,
            handle: s.handle_s,
            name: s.name_t,
            description: s.description_t,
            dean: undefined,
            members: [] as IOrganizationMember[],
            students: [],
            courses: [],
            public: s.public_b,
            creationDate: new Date(s.creation_ts_dt),
            setMembers(members: IOrganizationMember[]) {
              this.members = members;
            },
          }));
          return schools;
        }
        return [];
      },
      ...DEFAULT_QUERY_OPTIONS,
    });
  };

  /**
   * Refresh organization data
   */
  const useRefreshOrganization = () => {
    return useMutation({
      mutationFn: async (organizationId: string) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/organizations/${organizationId}`,
          method: 'GET',
        });
      },
      onSuccess: (resp, organizationId) => {
        if (resp.success && resp.organization) {
          const org = toOrganization(resp.organization);
          if (org) {
            queryClient.setQueryData(
              queryKeys.organizations.detail(organizationId),
              org,
            );
            if (org.handle) {
              queryClient.setQueryData(
                queryKeys.organizations.byHandle(org.handle),
                org,
              );
            }
          }
        }
        queryClient.invalidateQueries({
          queryKey: queryKeys.organizations.all(),
        });
      },
    });
  };

  /**
   * Refresh user organizations
   */
  const useRefreshUserOrganizations = () => {
    return useMutation({
      mutationFn: async () => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/organizations`,
          method: 'GET',
        });
      },
      onSuccess: resp => {
        if (resp.success && resp.organizations) {
          resp.organizations.forEach((org: unknown) => {
            const organization = toOrganization(org);
            if (organization) {
              queryClient.setQueryData(
                queryKeys.organizations.detail(organization.id),
                organization,
              );
              if (organization.handle) {
                queryClient.setQueryData(
                  queryKeys.organizations.byHandle(organization.handle),
                  organization,
                );
              }
            }
          });
        }
        queryClient.invalidateQueries({
          queryKey: queryKeys.organizations.userOrgs(),
        });
      },
    });
  };

  /**
   * Refresh team data
   */
  const useRefreshTeam = () => {
    return useMutation({
      mutationFn: async ({
        teamId,
        organizationId: _organizationId,
      }: {
        teamId: string;
        organizationId: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/teams/${teamId}`,
          method: 'GET',
        });
      },
      onSuccess: (resp, { teamId, organizationId }) => {
        if (resp.success && resp.team) {
          const team = toTeam(resp.team, organizationId);
          if (team) {
            queryClient.setQueryData(queryKeys.teams.detail(teamId), team);
            if (team.handle) {
              queryClient.setQueryData(
                queryKeys.teams.byHandle(team.handle),
                team,
              );
            }
          }
        }
        queryClient.invalidateQueries({
          queryKey: queryKeys.teams.byOrganization(organizationId),
        });
      },
    });
  };

  /**
   * Refresh teams for organization
   */
  const useRefreshTeams = () => {
    return useMutation({
      mutationFn: async (organizationId: string) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/organizations/${organizationId}/teams`,
          method: 'GET',
        });
      },
      onSuccess: (resp, organizationId) => {
        if (resp.success && resp.teams) {
          resp.teams.forEach((t: unknown) => {
            const team = toTeam(t, organizationId);
            if (team) {
              queryClient.setQueryData(queryKeys.teams.detail(team.id), team);
              if (team.handle) {
                queryClient.setQueryData(
                  queryKeys.teams.byHandle(team.handle),
                  team,
                );
              }
            }
          });
        }
        queryClient.invalidateQueries({
          queryKey: queryKeys.teams.byOrganization(organizationId),
        });
      },
    });
  };

  /**
   * Refresh organization space
   */
  const useRefreshOrganizationSpace = () => {
    return useMutation({
      mutationFn: async ({
        organizationId,
        spaceId,
      }: {
        organizationId: string;
        spaceId: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/organizations/${organizationId}/spaces/${spaceId}`,
          method: 'GET',
        });
      },
      onSuccess: (resp, { organizationId, spaceId }) => {
        if (resp.success && resp.space) {
          const space = toSpace(resp.space);
          if (space) {
            queryClient.setQueryData(queryKeys.spaces.detail(spaceId), space);
          }
        }
        queryClient.invalidateQueries({
          queryKey: queryKeys.spaces.byOrganization(organizationId),
        });
      },
    });
  };

  /**
   * Refresh organization spaces
   */
  const useRefreshOrganizationSpaces = () => {
    return useMutation({
      mutationFn: async (organizationId: string) => {
        return requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/organizations/${organizationId}`,
          method: 'GET',
        });
      },
      onSuccess: (resp, organizationId) => {
        if (resp.success && resp.spaces) {
          resp.spaces.forEach((s: unknown) => {
            const space = toSpace(s);
            if (space) {
              queryClient.setQueryData(
                queryKeys.spaces.detail(space.id),
                space,
              );
            }
          });
        }
        queryClient.invalidateQueries({
          queryKey: queryKeys.spaces.byOrganization(organizationId),
        });
      },
    });
  };

  /**
   * Refresh user spaces
   */
  const useRefreshUserSpaces = () => {
    return useMutation({
      mutationFn: async () => {
        return requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/users/me`,
          method: 'GET',
        });
      },
      onSuccess: resp => {
        if (resp.success && resp.spaces) {
          resp.spaces.forEach((s: unknown) => {
            const space = toSpace(s);
            if (space) {
              queryClient.setQueryData(
                queryKeys.spaces.detail(space.id),
                space,
              );
            }
          });
        }
        queryClient.invalidateQueries({
          queryKey: queryKeys.spaces.userSpaces(),
        });
      },
    });
  };

  // ============================================================================
  // Courses, Space Items, and Advanced Features
  // ============================================================================

  /**
   * Get course by ID
   */
  const useCourse = (courseId: string) => {
    return useQuery({
      queryKey: ['courses', 'detail', courseId] as const,
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/courses/${courseId}`,
          method: 'GET',
        });
        if (resp.success && resp.course) {
          return toCourse(resp.course);
        }
        return undefined;
      },
      enabled: !!courseId,
      ...DEFAULT_QUERY_OPTIONS,
    });
  };

  /**
   * Update course
   */
  const useUpdateCourse = () => {
    return useMutation({
      mutationFn: async ({
        courseId,
        name,
        description,
      }: {
        courseId: string;
        name: string;
        description: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/courses/${courseId}`,
          method: 'PUT',
          body: { name, description },
        });
      },
      onSuccess: (_, { courseId }) => {
        // Invalidate detail cache
        queryClient.invalidateQueries({
          queryKey: ['courses', 'detail', courseId],
        });
        // Invalidate all course queries
        queryClient.invalidateQueries({
          queryKey: ['courses'],
        });
      },
    });
  };

  /**
   * Get instructor courses
   */
  const useInstructorCourses = (userId?: string) => {
    return useQuery({
      queryKey: ['courses', 'instructor', userId] as const,
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/instructors/${userId}/courses`,
          method: 'GET',
        });
        if (resp.success && resp.courses) {
          return resp.courses.map((course: unknown) => toCourse(course));
        }
        return [];
      },
      enabled: !!userId,
      ...DEFAULT_QUERY_OPTIONS,
    });
  };

  /**
   * Get course enrollments for current user
   */
  const useCourseEnrollments = () => {
    return useQuery({
      queryKey: ['courses', 'enrollments', 'me'] as const,
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/courses/enrollments/me`,
          method: 'GET',
        });
        if (resp.success && resp.enrollments) {
          return resp.enrollments.map((enrollment: unknown) =>
            toCourse(enrollment),
          );
        }
        return [];
      },
      ...DEFAULT_QUERY_OPTIONS,
    });
  };

  /**
   * Enroll student to course
   */
  const useEnrollStudentToCourse = () => {
    return useMutation({
      mutationFn: async ({
        courseId,
        studentId,
      }: {
        courseId: string;
        studentId: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/courses/${courseId}/enrollments/students/${studentId}`,
          method: 'POST',
        });
      },
      onSuccess: (_, { courseId, studentId }) => {
        // Optimistically add the student to the cached course so enrollment
        // dependent UI (e.g. the Progress tab) updates immediately. The Solr
        // read model is eventually consistent, so an immediate refetch would
        // return stale data; mark the detail query stale without refetching and
        // let it reconcile on the next natural fetch.
        const detailKey = ['courses', 'detail', courseId];
        const cached = queryClient.getQueryData(detailKey) as any;
        if (cached) {
          const nextStudents =
            cached.students instanceof Map
              ? new Map(cached.students)
              : new Map();
          if (!nextStudents.has(studentId)) {
            nextStudents.set(studentId, { id: studentId });
          }
          queryClient.setQueryData(detailKey, {
            ...cached,
            students: nextStudents,
          });
        }
        queryClient.invalidateQueries({
          queryKey: detailKey,
          refetchType: 'none',
        });
        queryClient.invalidateQueries({
          queryKey: ['courses', 'enrollments'],
        });
      },
    });
  };

  /**
   * Remove student from course
   */
  const useRemoveStudentFromCourse = () => {
    return useMutation({
      mutationFn: async ({
        courseId,
        studentId,
      }: {
        courseId: string;
        studentId: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/courses/${courseId}/enrollments/students/${studentId}`,
          method: 'DELETE',
        });
      },
      onSuccess: (_, { courseId, studentId }) => {
        // Optimistically remove the student from the cached course so
        // enrollment dependent UI (e.g. the Progress tab) updates immediately.
        // The Solr read model is eventually consistent, so an immediate refetch
        // would return stale data; mark the detail query stale without
        // refetching and let it reconcile on the next natural fetch.
        const detailKey = ['courses', 'detail', courseId];
        const cached = queryClient.getQueryData(detailKey) as any;
        if (cached && cached.students instanceof Map) {
          const nextStudents = new Map(cached.students);
          nextStudents.delete(studentId);
          queryClient.setQueryData(detailKey, {
            ...cached,
            students: nextStudents,
          });
        }
        queryClient.invalidateQueries({
          queryKey: detailKey,
          refetchType: 'none',
        });
        queryClient.invalidateQueries({
          queryKey: ['courses', 'enrollments'],
        });
      },
    });
  };

  /**
   * Get space items
   */
  const useSpaceItems = (spaceId: string) => {
    return useQuery({
      queryKey: ['spaces', spaceId, 'items'] as const,
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/${spaceId}/items`,
          method: 'GET',
        });
        if (resp.success && resp.items) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          return asArray(resp.items).map((itm: any) => toItem(itm));
        }
        return [];
      },
      enabled: !!spaceId,
      ...LIST_QUERY_OPTIONS,
    });
  };

  /**
   * Get default items (notebook UID & document UID) for a space / project.
   * Calls `GET /api/spacer/v1/spaces/:spaceId/default-items`
   */
  const useSpaceDefaultItems = (spaceId: string | undefined) => {
    return useQuery({
      queryKey: ['spaces', spaceId, 'default-items'] as const,
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/${spaceId}/default-items`,
          method: 'GET',
        });
        if (resp.success) {
          return {
            defaultNotebookUid: resp.default_notebook_uid as string | null,
            defaultDocumentUid: resp.default_document_uid as string | null,
          };
        }
        throw new Error(resp.message || 'Failed to fetch default items');
      },
      enabled: !!spaceId,
      ...DEFAULT_QUERY_OPTIONS,
    });
  };

  /**
   * Make item public
   */
  const useMakeItemPublic = () => {
    return useMutation({
      mutationFn: async (itemId: string) => {
        return requestDatalayer({
          url: `${configuration.libraryUrl}/api/library/v1/items/${itemId}/public`,
          method: 'PATCH',
          body: { is_public: true },
        });
      },
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: ['spaces'] });
      },
    });
  };

  /**
   * Make item private
   */
  const useMakeItemPrivate = () => {
    return useMutation({
      mutationFn: async (itemId: string) => {
        return requestDatalayer({
          url: `${configuration.libraryUrl}/api/library/v1/items/${itemId}/public`,
          method: 'PATCH',
          body: { is_public: false },
        });
      },
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: ['spaces'] });
      },
    });
  };

  /**
   * Get user organization by ID (helper method)
   */
  const useUserOrganizationById = (organizationId: string) => {
    const { data: userOrganizations } = useUserOrganizations();
    return userOrganizations?.find(org => org.id === organizationId);
  };

  /**
   * Refresh layout (loads user, organization, and space data)
   */
  const useRefreshLayout = () => {
    return useMutation({
      mutationFn: async ({
        accountHandle,
        teamHandle,
        spaceHandle,
      }: {
        accountHandle: string;
        teamHandle?: string;
        spaceHandle?: string;
      }) => {
        let path = `/api/spacer/v1/layouts/accounts/${accountHandle}`;
        if (teamHandle !== undefined && spaceHandle !== undefined) {
          path += `/teams/${teamHandle}/spaces/${spaceHandle}`;
        } else if (spaceHandle !== undefined) {
          path += `/spaces/${spaceHandle}`;
        }
        return requestDatalayer({
          url: `${configuration.spacerUrl}${path}`,
          method: 'GET',
        });
      },
      onSuccess: (resp, variables) => {
        if (resp.success) {
          // Transform raw API data to typed models
          const transformedUser = resp.user ? toUser(resp.user) : undefined;
          const transformedOrganization = resp.organization
            ? toOrganization(resp.organization)
            : undefined;
          const transformedTeam =
            resp.team && transformedOrganization
              ? toTeam(resp.team, transformedOrganization.id)
              : undefined;
          const transformedSpace = resp.space ? toSpace(resp.space) : undefined;

          // Set data directly into cache instead of just invalidating
          if (transformedUser) {
            queryClient.setQueryData(
              queryKeys.users.byHandle(variables.accountHandle),
              transformedUser,
            );
            queryClient.invalidateQueries({ queryKey: queryKeys.users.all() });
          }
          if (transformedOrganization) {
            queryClient.setQueryData(
              queryKeys.organizations.byHandle(variables.accountHandle),
              transformedOrganization,
            );
            queryClient.invalidateQueries({
              queryKey: queryKeys.organizations.all(),
            });
          }
          if (transformedTeam) {
            if (transformedTeam.id) {
              queryClient.setQueryData(
                queryKeys.teams.detail(transformedTeam.id),
                transformedTeam,
              );
            }
            if (variables.teamHandle) {
              queryClient.setQueryData(
                queryKeys.teams.byHandle(variables.teamHandle),
                transformedTeam,
              );
            }
            queryClient.invalidateQueries({ queryKey: queryKeys.teams.all() });
          }
          if (transformedSpace) {
            // Set both user and org space queries based on which type it is
            if (transformedUser && variables.spaceHandle) {
              queryClient.setQueryData(
                queryKeys.spaces.byHandle(variables.spaceHandle),
                transformedSpace,
              );
            }
            if (transformedOrganization && variables.spaceHandle) {
              queryClient.setQueryData(
                queryKeys.spaces.orgSpaceByHandle(
                  transformedOrganization.id,
                  variables.spaceHandle,
                ),
                transformedSpace,
              );
            }
            queryClient.invalidateQueries({ queryKey: queryKeys.spaces.all() });
          }
        }
      },
    });
  };

  /**
   * Export space
   */
  const useExportSpace = () => {
    return useMutation({
      mutationFn: async (spaceId: string) => {
        return requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/${spaceId}/export`,
          method: 'GET',
        });
      },
    });
  };

  // ============================================================================
  // Cells, Datasets, Environments, and Lessons
  // ============================================================================

  /**
   * Get cell by ID
   */
  const useCell = (cellId: string) => {
    return useQuery({
      queryKey: queryKeys.cells.detail(cellId),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/items/${cellId}`,
          method: 'GET',
        });
        if (resp.success && resp.item) {
          return toCell(resp.item);
        }
        if ((resp as any)?.code === 'FORBIDDEN') {
          throw new Error(resp.message || 'Not authorized to access this cell');
        }
        return undefined;
      },
      enabled: !!cellId,
      ...DEFAULT_QUERY_OPTIONS,
    });
  };

  /**
   * Get cells by space
   */
  const useCellsBySpace = (spaceId: string) => {
    return useQuery({
      queryKey: queryKeys.cells.bySpace(spaceId),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/${spaceId}/items/types/cell`,
          method: 'GET',
        });
        if (resp.success && resp.items) {
          return resp.items.map((item: unknown) => toCell(item));
        }
        return [];
      },
      enabled: !!spaceId,
      ...LIST_QUERY_OPTIONS,
    });
  };

  /**
   * Update cell
   */
  const useUpdateCell = () => {
    return useMutation({
      mutationFn: async (cell: {
        id: string;
        name: string;
        description: string;
        source: string;
        outputshotUrl?: string;
        outputshotData?: string;
        spaceId: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/cells/${cell.id}`,
          method: 'PUT',
          body: cell,
        });
      },
      onSuccess: (resp, cell) => {
        if (resp.success) {
          // Invalidate detail and list queries
          queryClient.invalidateQueries({
            queryKey: queryKeys.cells.detail(cell.id),
          });
          queryClient.invalidateQueries({
            queryKey: queryKeys.cells.bySpace(cell.spaceId),
          });
        }
      },
    });
  };

  /**
   * Clone cell
   */
  const useCloneCell = () => {
    return useMutation({
      mutationFn: async (cellId: string) => {
        return requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/cells/${cellId}/clone`,
          method: 'POST',
        });
      },
      onSuccess: (resp, _cellId) => {
        if (resp.success && resp.cell) {
          const cell = toCell(resp.cell);
          // Set detail cache
          queryClient.setQueryData(queryKeys.cells.detail(cell.id), cell);
          // Refetch all cell queries immediately
          queryClient.refetchQueries({
            queryKey: queryKeys.cells.all(),
          });
          // Refetch space items lists immediately
          queryClient.refetchQueries({ queryKey: queryKeys.items.all() });
        }
      },
    });
  };

  /**
   * Get environment by ID
   */
  const useEnvironment = (environmentId: string) => {
    return useQuery({
      queryKey: queryKeys.environments.detail(environmentId),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/items/${environmentId}`,
          method: 'GET',
        });
        if (resp.success && resp.item) {
          return toEnvironment(resp.item);
        }
        return undefined;
      },
      enabled: !!environmentId,
      ...DEFAULT_QUERY_OPTIONS,
    });
  };

  /**
   * Get environments by space
   */
  const useEnvironmentsBySpace = (spaceId: string) => {
    return useQuery({
      queryKey: queryKeys.environments.bySpace(spaceId),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/${spaceId}/items/types/environment`,
          method: 'GET',
        });
        if (resp.success && resp.items) {
          return resp.items.map((item: unknown) => toEnvironment(item));
        }
        return [];
      },
      enabled: !!spaceId,
      ...LIST_QUERY_OPTIONS,
    });
  };

  /**
   * Get lesson by ID
   */
  const useLesson = (lessonId: string) => {
    return useQuery({
      queryKey: queryKeys.lessons.detail(lessonId),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/lessons/${lessonId}`,
          method: 'GET',
        });
        if (resp.success && resp.lesson) {
          return toLesson(resp.lesson);
        }
        return undefined;
      },
      enabled: !!lessonId,
      ...DEFAULT_QUERY_OPTIONS,
    });
  };

  /**
   * Get lessons by space
   */
  const useLessonsBySpace = (spaceId: string) => {
    return useQuery({
      queryKey: queryKeys.lessons.bySpace(spaceId),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/${spaceId}/items/types/lesson`,
          method: 'GET',
        });
        if (resp.success && resp.items) {
          return resp.items.map((item: unknown) => toLesson(item));
        }
        return [];
      },
      enabled: !!spaceId,
      ...LIST_QUERY_OPTIONS,
    });
  };

  /**
   * Clone lesson
   */
  const useCloneLesson = () => {
    return useMutation({
      mutationFn: async (lessonId: string) => {
        return requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/notebooks/${lessonId}/clone`,
          method: 'POST',
        });
      },
      onSuccess: (resp, _lessonId) => {
        if (resp.success && resp.notebook) {
          const lesson = toLesson(resp.notebook);
          // Set detail cache
          queryClient.setQueryData(queryKeys.lessons.detail(lesson.id), lesson);
          // Refetch all lesson queries immediately
          queryClient.refetchQueries({
            queryKey: queryKeys.lessons.all(),
          });
          // Refetch space items lists immediately
          queryClient.refetchQueries({ queryKey: queryKeys.items.all() });
        }
      },
    });
  };

  // ============================================================================
  // Exercises, Assignments, Invites, and Contacts
  // ============================================================================

  /**
   * Get exercise by ID
   */
  const useExercise = (exerciseId: string) => {
    return useQuery({
      queryKey: queryKeys.exercises.detail(exerciseId),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/items/${exerciseId}`,
          method: 'GET',
        });
        if (resp.success && resp.item) {
          return toExercise(resp.item);
        }
        return undefined;
      },
      enabled: !!exerciseId,
      ...DEFAULT_QUERY_OPTIONS,
    });
  };

  /**
   * Get exercises by space
   */
  const useExercisesBySpace = (spaceId: string) => {
    return useQuery({
      queryKey: queryKeys.exercises.bySpace(spaceId),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/${spaceId}/items/types/exercise`,
          method: 'GET',
        });
        if (resp.success && resp.items) {
          return resp.items.map((item: unknown) => toExercise(item));
        }
        return [];
      },
      enabled: !!spaceId,
      ...LIST_QUERY_OPTIONS,
    });
  };

  /**
   * Update exercise
   */
  const useUpdateExercise = () => {
    return useMutation({
      mutationFn: async ({
        id,
        name,
        description,
        help,
        codePre,
        codeSolution,
        codeQuestion,
        codeTest,
      }: {
        id: string;
        name: string;
        description: string;
        help?: string;
        codePre?: string;
        codeSolution?: string;
        codeQuestion?: string;
        codeTest?: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/exercises/${id}`,
          method: 'PUT',
          body: {
            name,
            description,
            help,
            codePre,
            codeSolution,
            codeQuestion,
            codeTest,
          },
        });
      },
      onSuccess: (_, { id }) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.exercises.detail(id),
        });
        queryClient.invalidateQueries({ queryKey: queryKeys.exercises.all() });
      },
    });
  };

  /**
   * Clone exercise
   */
  const useCloneExercise = () => {
    return useMutation({
      mutationFn: async (exerciseId: string) => {
        return requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/exercises/${exerciseId}/clone`,
          method: 'POST',
        });
      },
      onSuccess: resp => {
        if (resp.success && resp.exercise) {
          const exercise = toExercise(resp.exercise);
          // Set detail cache
          queryClient.setQueryData(
            queryKeys.exercises.detail(exercise.id),
            exercise,
          );
          // Refetch all exercise queries immediately
          queryClient.refetchQueries({
            queryKey: queryKeys.exercises.all(),
          });
          // Refetch space items lists immediately
          queryClient.refetchQueries({ queryKey: queryKeys.items.all() });
        }
      },
    });
  };

  /**
   * Get assignment by ID
   */
  const useAssignment = (assignmentId: string) => {
    return useQuery({
      queryKey: queryKeys.assignments.detail(assignmentId),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/assignments/${assignmentId}`,
          method: 'GET',
        });
        if (resp.success && resp.assignment) {
          return toAssignment(resp.assignment);
        }
        return undefined;
      },
      enabled: !!assignmentId,
      ...DEFAULT_QUERY_OPTIONS,
    });
  };

  /**
   * Get assignments by space
   */
  const useAssignmentsBySpace = (spaceId: string) => {
    return useQuery({
      queryKey: queryKeys.assignments.bySpace(spaceId),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/${spaceId}/items/types/assignment`,
          method: 'GET',
        });
        if (resp.success && resp.items) {
          return resp.items.map((item: unknown) => toAssignment(item));
        }
        return [];
      },
      enabled: !!spaceId,
      ...LIST_QUERY_OPTIONS,
    });
  };

  /**
   * Clone assignment
   */
  const useCloneAssignment = () => {
    return useMutation({
      mutationFn: async (assignmentId: string) => {
        return requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/notebooks/${assignmentId}/clone`,
          method: 'POST',
        });
      },
      onSuccess: resp => {
        if (resp.success && resp.notebook) {
          const assignment = toAssignment(resp.notebook);
          // Set detail cache
          queryClient.setQueryData(
            queryKeys.assignments.detail(assignment.id),
            assignment,
          );
          // Refetch all assignment queries immediately
          queryClient.refetchQueries({
            queryKey: queryKeys.assignments.all(),
          });
          // Refetch space items lists immediately
          queryClient.refetchQueries({ queryKey: queryKeys.items.all() });
        }
      },
    });
  };

  /**
   * Get invite by token
   */
  const useInvite = (token: string) => {
    return useQuery({
      queryKey: ['invites', 'token', token] as const,
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.growthUrl}/api/growth/v1/invites/tokens/${token}`,
          method: 'GET',
        });
        if (resp.success && resp.invite) {
          return asInvite(resp.invite);
        }
        return undefined;
      },
      enabled: !!token,
      ...DEFAULT_QUERY_OPTIONS,
    });
  };

  /**
   * Get invites for user
   */
  const useInvitesByUser = (accountId: string) => {
    return useQuery({
      queryKey: ['invites', 'user', accountId] as const,
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.growthUrl}/api/growth/v1/invites/users/${accountId}`,
          method: 'GET',
        });
        if (resp.success && resp.invites) {
          return resp.invites.map((i: unknown) => asInvite(i));
        }
        return [];
      },
      enabled: !!accountId,
      ...DEFAULT_QUERY_OPTIONS,
    });
  };

  /**
   * Accept/put invite
   */
  const usePutInvite = () => {
    return useMutation({
      mutationFn: async (token: string) => {
        return requestDatalayer({
          url: `${configuration.growthUrl}/api/growth/v1/invites/tokens/${token}`,
          method: 'PUT',
        });
      },
      onSuccess: (_, token) => {
        queryClient.invalidateQueries({
          queryKey: ['invites', 'token', token],
        });
        queryClient.invalidateQueries({ queryKey: ['invites', 'user'] });
      },
    });
  };

  // ============================================================================
  // Assignment Student Operations
  // ============================================================================

  /**
   * Fetch assignment from student perspective with enrollment data
   */
  const useAssignmentForStudent = (
    assignmentId: string,
    courseId: string,
    userId: string,
    options?: Omit<UseQueryOptions<unknown>, 'queryKey' | 'queryFn'>,
  ) => {
    return useQuery({
      queryKey: ['assignments', 'student', assignmentId, courseId, userId],
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/assignments/${assignmentId}/courses/${courseId}/students/${userId}`,
          method: 'GET',
        });
        if (!resp.success) {
          throw new Error(
            resp.message || 'Failed to fetch assignment for student',
          );
        }
        return resp.assignment;
      },
      ...options,
    });
  };

  /**
   * Reset assignment for a student (clear their progress)
   */
  const useResetAssignmentForStudent = () => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async ({
        assignmentId,
        courseId: _courseId,
        userId: _userId,
      }: {
        assignmentId: string;
        courseId: string;
        userId: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/assignments/${assignmentId}/reset`,
          method: 'POST',
        });
      },
      onSuccess: (_, { assignmentId, courseId, userId }) => {
        queryClient.invalidateQueries({
          queryKey: ['assignments', 'student', assignmentId, courseId, userId],
        });
        queryClient.invalidateQueries({
          queryKey: ['assignments', assignmentId],
        });
        queryClient.invalidateQueries({
          queryKey: ['courses', 'detail', courseId],
        });
        queryClient.invalidateQueries({
          queryKey: ['courses', courseId, 'students'],
        });
      },
    });
  };

  /**
   * Grade an assignment for a student
   */
  const useGradeAssignmentForStudent = () => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async ({
        assignmentId,
        courseId: _courseId,
        userId,
        model,
      }: {
        assignmentId: string;
        courseId: string;
        userId: string;
        model: unknown;
      }) => {
        return requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/assignments/${assignmentId}/students/${userId}/grade`,
          method: 'PUT',
          body: { model },
        });
      },
      onSuccess: (_, { assignmentId, courseId, userId }) => {
        queryClient.invalidateQueries({
          queryKey: ['assignments', 'student', assignmentId, courseId, userId],
        });
        queryClient.invalidateQueries({
          queryKey: ['assignments', assignmentId],
        });
        queryClient.invalidateQueries({
          queryKey: ['courses', 'detail', courseId],
        });
        queryClient.invalidateQueries({
          queryKey: ['courses', courseId, 'students'],
        });
      },
    });
  };

  /**
   * Get student version of assignment (submission view)
   */
  const useAssignmentStudentVersion = (
    assignmentId: string,
    options?: Omit<UseQueryOptions<unknown>, 'queryKey' | 'queryFn'>,
  ) => {
    return useQuery({
      queryKey: ['assignments', 'studentVersion', assignmentId],
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/assignments/${assignmentId}/student_version`,
          method: 'GET',
        });
        return resp;
      },
      ...options,
    });
  };

  // ============================================================================
  // Exercise Grading
  // ============================================================================

  /**
   * Grade an exercise by assigning a score to student code
   */
  const useUpdateExerciseScore = () => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async ({
        exerciseId,
        codeStudent,
        score,
        courseId,
      }: {
        exerciseId: string;
        codeStudent: string;
        score: number;
        courseId?: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/exercises/${exerciseId}/score`,
          method: 'PUT',
          body: { codeStudent, score, courseId },
        });
      },
      onSuccess: (_, { exerciseId }) => {
        queryClient.invalidateQueries({
          queryKey: ['exercises', exerciseId],
        });
        queryClient.invalidateQueries({
          queryKey: queryKeys.exercises.all(),
        });
      },
    });
  };

  // ============================================================================
  // Course Student & Course Items
  // ============================================================================

  /**
   * Get a student in a course
   */
  const useStudent = (
    courseId: string,
    studentId: string,
    options?: Omit<UseQueryOptions<unknown>, 'queryKey' | 'queryFn'>,
  ) => {
    return useQuery({
      queryKey: ['courses', courseId, 'students', studentId],
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/courses/${courseId}/enrollments/students/${studentId}`,
          method: 'GET',
        });
        if (!resp.success) {
          throw new Error(resp.message || 'Failed to fetch student');
        }
        return toStudent(resp.student);
      },
      enabled: !!courseId && !!studentId,
      ...options,
    });
  };

  /**
   * Hydrate multiple students (with their student items) for a course.
   *
   * The course payload only carries the public member projection of each
   * student (uid/handle/name) and intentionally omits the nested
   * `student_items`. To compute per-item progress (e.g. in the course report)
   * each student must be fetched individually through the enrollment endpoint,
   * which returns the deep student document including its items.
   */
  const useStudents = (courseId: string, studentIds: Array<string>) => {
    const uniqueStudentIds = Array.from(
      new Set(
        (studentIds || []).map(id => String(id || '').trim()).filter(Boolean),
      ),
    );
    return useQueries({
      queries: uniqueStudentIds.map(studentId => ({
        queryKey: ['courses', courseId, 'students', studentId],
        queryFn: async () => {
          const resp = await requestDatalayer({
            url: `${configuration.spacerUrl}/api/spacer/v1/courses/${courseId}/enrollments/students/${studentId}`,
            method: 'GET',
          });
          if (!resp.success) {
            throw new Error(resp.message || 'Failed to fetch student');
          }
          return toStudent(resp.student);
        },
        enabled: !!courseId && !!studentId,
      })),
    });
  };

  /**
   * Mark a course item as completed
   */
  const useConfirmCourseItemCompletion = () => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async ({
        courseId,
        itemType,
        itemId,
        completed,
      }: {
        courseId: string;
        itemType: string;
        itemId: string;
        completed: boolean;
      }) => {
        return requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/assignments/${courseId}/types/${itemType}/items/${itemId}/complete`,
          method: 'PUT',
          body: { completed },
        });
      },
      onSuccess: (_, { courseId, itemId: _itemId }) => {
        queryClient.invalidateQueries({
          queryKey: ['courses', courseId],
        });
        queryClient.invalidateQueries({
          queryKey: ['courses', courseId, 'items'],
        });
        queryClient.invalidateQueries({
          queryKey: ['courses', courseId, 'students'],
        });
      },
    });
  };

  /**
   * Set the curriculum items for a course
   */
  const useSetCourseItems = () => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async ({
        courseId,
        itemIds,
      }: {
        courseId: string;
        itemIds: string[];
      }) => {
        return requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/courses/${courseId}/items`,
          method: 'PUT',
          body: { itemIds },
        });
      },
      onSuccess: (_, { courseId }) => {
        queryClient.invalidateQueries({
          queryKey: ['courses', courseId],
        });
        queryClient.invalidateQueries({
          queryKey: ['courses', courseId, 'items'],
        });
      },
    });
  };

  // ============================================================================
  // Inbounds & Outbounds
  // ============================================================================

  /**
   * Get all inbound leads
   */
  const useInbounds = (
    options?: Omit<UseQueryOptions<unknown[]>, 'queryKey' | 'queryFn'>,
  ) => {
    return useQuery({
      queryKey: ['inbounds'],
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.inboundsUrl}/api/inbounds/v1/inbounds`,
          method: 'GET',
        });
        if (!resp.success) {
          throw new Error(resp.message || 'Failed to fetch inbounds');
        }
        return resp.inbounds;
      },
      ...options,
    });
  };

  /**
   * Get a specific outbound by ID
   */
  const useOutbound = (
    outboundId: string,
    options?: Omit<UseQueryOptions<unknown>, 'queryKey' | 'queryFn'>,
  ) => {
    return useQuery({
      queryKey: ['outbounds', outboundId],
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.growthUrl}/api/growth/v1/outbounds/${outboundId}`,
          method: 'GET',
        });
        if (!resp.success) {
          throw new Error(resp.message || 'Failed to fetch outbound');
        }
        return resp.outbound;
      },
      enabled: !!outboundId,
      ...options,
    });
  };

  /**
   * Get all outbound campaigns
   */
  const useOutbounds = (
    options?: Omit<UseQueryOptions<unknown[]>, 'queryKey' | 'queryFn'>,
  ) => {
    return useQuery({
      queryKey: ['outbounds'],
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.growthUrl}/api/growth/v1/outbounds`,
          method: 'GET',
        });
        if (!resp.success) {
          throw new Error(resp.message || 'Failed to fetch outbounds');
        }
        return resp.outbounds;
      },
      ...options,
    });
  };

  /**
   * Draft bulk emails for outbound campaign
   */
  const useDraftBulkEmailsOutbounds = () => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async (params: unknown) => {
        return requestDatalayer({
          url: `${configuration.growthUrl}/api/growth/v1/outbounds/emails/bulk/draft`,
          method: 'POST',
          body: params,
        });
      },
      onSuccess: () => {
        queryClient.invalidateQueries({
          queryKey: ['outbounds'],
          refetchType: 'inactive',
        });
      },
    });
  };

  // ============================================================================
  // Advanced Outbound Operations
  // ============================================================================

  /**
   * Try bulk emails (test mode) for outbound campaign
   */
  const useTryBulkEmailsOutbounds = () => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async (outboundId: string) => {
        return requestDatalayer({
          url: `${configuration.growthUrl}/api/growth/v1/outbounds/${outboundId}/try`,
          method: 'POST',
          body: {},
        });
      },
      onSuccess: (_, outboundId) => {
        queryClient.invalidateQueries({
          queryKey: ['outbounds', outboundId],
          refetchType: 'inactive',
        });
      },
    });
  };

  /**
   * Launch bulk emails for outbound campaign (production mode)
   */
  /**
   * Mark an outbound as launched without sending — for launches that
   * happened outside the browser (curl, the CLI).
   */
  const useMarkOutboundLaunched = () => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async (outboundId: string) => {
        return requestDatalayer({
          url: `${configuration.growthUrl}/api/growth/v1/outbounds/${outboundId}/mark-launched`,
          method: 'POST',
          body: {},
        });
      },
      onSuccess: (_, outboundId) => {
        queryClient.removeQueries({
          queryKey: ['outbounds', outboundId],
        });
        queryClient.invalidateQueries({
          queryKey: ['outbounds'],
          refetchType: 'inactive',
        });
      },
    });
  };

  const useLaunchBulkEmailsOutbounds = () => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async (outboundId: string) => {
        return requestDatalayer({
          url: `${configuration.growthUrl}/api/growth/v1/outbounds/${outboundId}/launch`,
          method: 'POST',
          body: {},
        });
      },
      onSuccess: (_, outboundId) => {
        queryClient.removeQueries({
          queryKey: ['outbounds', outboundId],
        });
        queryClient.invalidateQueries({
          queryKey: ['outbounds'],
          refetchType: 'inactive',
        });
      },
    });
  };

  /**
   * Send individual outbound email to a user
   */
  const useSendOutboundEmailToUser = () => {
    return useMutation({
      mutationFn: async ({
        userId,
        recipient,
        subject,
        htmlContent,
        content,
      }: {
        userId: string;
        recipient: string;
        subject: string;
        htmlContent?: string;
        content: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.growthUrl}/api/growth/v1/outbounds/email`,
          method: 'POST',
          body: {
            userId,
            recipient,
            subject,
            content,
            htmlContent: htmlContent || content,
          },
        });
      },
    });
  };

  /**
   * Delete an outbound campaign
   */
  const useDeleteOutbound = () => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async (outboundId: string) => {
        return requestDatalayer({
          url: `${configuration.growthUrl}/api/growth/v1/outbounds/${outboundId}`,
          method: 'DELETE',
        });
      },
      onSuccess: (_, outboundId) => {
        queryClient.removeQueries({
          queryKey: ['outbounds', outboundId],
        });
        queryClient.invalidateQueries({
          queryKey: ['outbounds'],
          refetchType: 'inactive',
        });
      },
    });
  };

  // ============================================================================
  // Outbound Subscriptions
  // ============================================================================

  /**
   * Subscribe a user to outbound communications
   */
  const useSubscribeUserToOutbounds = () => {
    return useMutation({
      mutationFn: async (userId: string) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/outbounds/users/${userId}`,
          method: 'PUT',
        });
      },
    });
  };

  /**
   * Unsubscribe a user from outbound communications
   */
  const useUnsubscribeUserFromOutbounds = () => {
    return useMutation({
      mutationFn: async (userId: string) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/outbounds/users/${userId}`,
          method: 'DELETE',
        });
      },
    });
  };

  /**
   * Unsubscribe a contact from outbound communications
   */
  const useUnsubscribeContactFromOutbounds = () => {
    return useMutation({
      mutationFn: async (contactId: string) => {
        return requestDatalayer({
          url: `${configuration.growthUrl}/api/growth/v1/contacts/unsubscribe/${contactId}`,
          method: 'GET',
        });
      },
    });
  };

  /**
   * Unsubscribe an invitee from outbound communications
   */
  const useUnsubscribeInviteeFromOutbounds = () => {
    return useMutation({
      mutationFn: async (token: string) => {
        return requestDatalayer({
          url: `${configuration.growthUrl}/api/growth/v1/outbounds/unsubscribe/${token}`,
          method: 'GET',
        });
      },
    });
  };

  // ============================================================================
  // MFA (Multi-Factor Authentication)
  // ============================================================================

  /**
   * The signed-in person's second factor (an authenticator app): whether it
   * is on and since when. IAM never answers the secret here.
   */
  const useMFA = () => {
    return useQuery({
      queryKey: ['me', 'mfa'],
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/mfa`,
          method: 'GET',
        });
        return (resp?.mfa ?? null) as IMFAStatus | null;
      },
    });
  };

  /**
   * Start the enrolment: IAM makes the secret and answers it this once, to
   * add to the authenticator app. Takes the account's `password`: a session
   * alone changes nothing on the second factor. An account already enrolled
   * sends its current `code` as well to replace its authenticator.
   */
  const useStartMFAEnrolment = () => {
    return useMutation({
      mutationFn: async ({
        password,
        code,
      }: {
        password: string;
        code?: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/mfa/enrolment`,
          method: 'POST',
          body: { password, code: code ?? '' },
        });
      },
    });
  };

  /**
   * Confirm the enrolment with the account's `password` and a code the
   * authenticator app made from the secret: only then does the secret count
   * at sign-in.
   */
  const useConfirmMFAEnrolment = () => {
    const queryClient = useQueryClient();
    return useMutation({
      mutationFn: async ({
        password,
        code,
      }: {
        password: string;
        code: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/mfa/enrolment/confirm`,
          method: 'POST',
          body: { password, code },
        });
      },
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: ['me', 'mfa'] });
      },
    });
  };

  /**
   * How an account signs in, for its page in the administration: its
   * providers, whether it has a password of its own, its second factor.
   * A platform administrator's.
   */
  const useUserSignIn = (userUid: string | undefined) => {
    return useQuery({
      queryKey: ['users', userUid, 'sign-in'],
      enabled: Boolean(userUid),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/users/${userUid}/sign-in`,
          method: 'GET',
        });
        return (resp?.signIn ?? null) as IUserSignIn | null;
      },
    });
  };

  /**
   * The person turns their own second factor off, on the account's
   * `password` and a code of it: the password alone signs in again.
   */
  const useRemoveMFA = () => {
    const queryClient = useQueryClient();
    return useMutation({
      mutationFn: async ({
        password,
        code,
      }: {
        password: string;
        code: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/mfa/removal`,
          method: 'POST',
          body: { password, code },
        });
      },
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: ['me', 'mfa'] });
      },
    });
  };

  /**
   * A platform administrator turns an account's second factor off (a lost
   * phone): the password alone signs in, and the person turns it on again in
   * Settings.
   */
  const useTurnOffUserMFA = () => {
    const queryClient = useQueryClient();
    return useMutation({
      mutationFn: async ({ userUid }: { userUid: string }) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/users/${userUid}/mfa`,
          method: 'DELETE',
        });
      },
      onSuccess: (_resp, { userUid }) => {
        queryClient.invalidateQueries({
          queryKey: ['users', userUid, 'sign-in'],
        });
      },
    });
  };

  /**
   * A platform administrator unlinks a provider from somebody's account, the
   * one it was created with included. IAM refuses (409) when nothing would be
   * left to sign in with, and mails the link to choose a password to an
   * account left with none of its own.
   */
  const useUnlinkUserProvider = () => {
    const queryClient = useQueryClient();
    return useMutation({
      mutationFn: async ({
        userUid,
        provider,
      }: {
        userUid: string;
        provider: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/users/${userUid}/providers/${provider}`,
          method: 'DELETE',
        });
      },
      onSuccess: (_resp, { userUid }) => {
        queryClient.invalidateQueries({
          queryKey: ['users', userUid, 'sign-in'],
        });
      },
    });
  };

  // ============================================================================
  // Checkout & Credits
  // ============================================================================

  /**
   * Get Stripe top-up pricing information
   */
  type SubscriptionScopeOptions = {
    accountUid?: string;
  };

  const withAccountUidQuery = (
    url: string,
    accountUid?: string,
    accountKind?: string,
  ) => {
    if (!accountUid) {
      return url;
    }
    const separator = url.includes('?') ? '&' : '?';
    const parts = [`billing_entity_uid=${encodeURIComponent(accountUid)}`];
    if (accountKind) {
      parts.push(`billing_entity_kind=${encodeURIComponent(accountKind)}`);
    }
    return `${url}${separator}${parts.join('&')}`;
  };

  const useTopUpPrices = (
    options?: Omit<UseQueryOptions<unknown[]>, 'queryKey' | 'queryFn'>,
  ) => {
    return useQuery({
      queryKey: ['stripe', 'plans', 'prices'],
      queryFn: async () => {
        const normalizeTopUpPrices = (raw: unknown[]): unknown[] => {
          const prices = raw.map((item: any) => ({
            ...item,
            default: item?.default === true,
          }));

          const explicitDefaultIndex = prices.findIndex(
            item => item.default === true,
          );
          if (explicitDefaultIndex >= 0) {
            return prices.map((item, index) => ({
              ...item,
              default: index === explicitDefaultIndex,
            }));
          }

          if (prices.length === 0) {
            return prices;
          }

          let fallbackDefaultIndex = 0;
          let fallbackDefaultAmount = Number(prices[0]?.amount || 0);
          for (let index = 1; index < prices.length; index += 1) {
            const amount = Number(prices[index]?.amount || 0);
            if (amount > fallbackDefaultAmount) {
              fallbackDefaultAmount = amount;
              fallbackDefaultIndex = index;
            }
          }

          return prices.map((item, index) => ({
            ...item,
            default: index === fallbackDefaultIndex,
          }));
        };

        const resp = await requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/stripe/v1/plans/prices`,
          method: 'GET',
        });

        if (resp?.success === false) {
          throw new Error(
            resp?.message || 'Unable to fetch available top-up products.',
          );
        }

        if (Array.isArray(resp?.prices)) {
          return normalizeTopUpPrices(resp.prices);
        }

        if (Array.isArray(resp)) {
          return normalizeTopUpPrices(resp);
        }

        if (resp && Object.keys(resp).length === 0) {
          return [];
        }

        throw new Error('Unable to fetch available top-up products.');
      },
      ...options,
    });
  };

  /**
   * Create Stripe top-up payment intent client secret
   */
  const useCreateTopUpPaymentIntent = (scope?: SubscriptionScopeOptions) => {
    return useMutation({
      mutationFn: async ({
        product,
      }: {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        product: any;
      }) => {
        const resp = await requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/stripe/v1/topup/payment-intent`,
          method: 'POST',
          body: {
            price_id: product?.id,
            ...(scope?.accountUid ? { account_uid: scope.accountUid } : {}),
          },
        });
        return resp.client_secret;
      },
    });
  };

  /**
   * Get available monthly subscription plans.
   */
  const useSubscriptionPlans = (
    scope?: SubscriptionScopeOptions,
    options?: Omit<UseQueryOptions<unknown[]>, 'queryKey' | 'queryFn'>,
  ) => {
    return useQuery({
      queryKey: ['subscription', 'plans', scope?.accountUid ?? 'self'],
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: withAccountUidQuery(
            `${configuration.iamUrl}/api/iam/v1/plans/catalog`,
            scope?.accountUid,
          ),
          method: 'GET',
        });
        return resp.plans || [];
      },
      ...options,
    });
  };

  /**
   * Create Stripe monthly subscription payment intent client secret.
   */
  const useCreateSubscriptionPaymentIntent = (
    scope?: SubscriptionScopeOptions,
  ) => {
    return useMutation({
      mutationFn: async ({
        plan,
      }: {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        plan: any;
      }) => {
        const resp = await requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/stripe/v1/subscription/payment-intent`,
          method: 'POST',
          body: {
            price_id: plan?.id,
            ...(scope?.accountUid ? { account_uid: scope.accountUid } : {}),
          },
        });
        return resp.client_secret;
      },
    });
  };

  /**
   * Create Stripe SetupIntent client secret to update card before resuming.
   */
  const useCreateResumeSetupIntent = (scope?: SubscriptionScopeOptions) => {
    return useMutation({
      mutationFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/stripe/v1/subscription/resume/setup-intent`,
          method: 'POST',
          body: scope?.accountUid ? { account_uid: scope.accountUid } : {},
        });
        return resp.client_secret;
      },
    });
  };

  /**
   * Get authenticated user subscription details.
   */
  const useSubscriptionStatus = (
    scope?: SubscriptionScopeOptions,
    options?: Omit<UseQueryOptions<any>, 'queryKey' | 'queryFn'>,
  ) => {
    return useQuery({
      queryKey: ['subscription', 'status', scope?.accountUid ?? 'self'],
      queryFn: async () => {
        return requestDatalayer({
          url: withAccountUidQuery(
            `${configuration.iamUrl}/api/iam/v1/plans`,
            scope?.accountUid,
          ),
          method: 'GET',
        });
      },
      ...options,
    });
  };

  /**
   * Get accounts (personal + organizations) eligible for subscription-backed workloads.
   */
  const useEligibleSubscriptionAccounts = (
    options?: Omit<UseQueryOptions<any[]>, 'queryKey' | 'queryFn'>,
  ) => {
    return useQuery({
      queryKey: ['subscription', 'eligible-accounts'],
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/plans/eligible-accounts`,
          method: 'GET',
        });
        return resp.accounts || [];
      },
      ...options,
    });
  };

  /**
   * Get subscription details + eligibility for a batch of account UIDs.
   */
  const useSubscriptionAccountsDetails = (
    accountUids: string[],
    options?: Omit<UseQueryOptions<any[]>, 'queryKey' | 'queryFn' | 'enabled'>,
  ) => {
    const normalizedAccountUids = Array.from(
      new Set(
        (accountUids || [])
          .map(uid => String(uid || '').trim())
          .filter(Boolean),
      ),
    );

    return useQuery({
      queryKey: ['subscription', 'accounts-details', normalizedAccountUids],
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/plans/accounts/details`,
          method: 'POST',
          body: {
            account_uids: normalizedAccountUids,
          },
        });
        return resp.accounts || [];
      },
      enabled: normalizedAccountUids.length > 0,
      ...options,
    });
  };

  /**
   * Request cancellation portal for the current subscription.
   */
  const useCancelSubscription = (scope?: SubscriptionScopeOptions) => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async () => {
        return requestDatalayer({
          url: withAccountUidQuery(
            `${configuration.iamUrl}/api/iam/v1/plans/cancel`,
            scope?.accountUid,
          ),
          method: 'POST',
        });
      },
      onSuccess: () => {
        queryClient.invalidateQueries({
          queryKey: ['subscription', 'status', scope?.accountUid ?? 'self'],
        });
      },
    });
  };

  /**
   * Resume a subscription already scheduled for cancellation.
   */
  const useResumeSubscription = (scope?: SubscriptionScopeOptions) => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async () => {
        return requestDatalayer({
          url: withAccountUidQuery(
            `${configuration.iamUrl}/api/iam/v1/plans/resume`,
            scope?.accountUid,
          ),
          method: 'POST',
        });
      },
      onSuccess: () => {
        queryClient.invalidateQueries({
          queryKey: ['subscription', 'status', scope?.accountUid ?? 'self'],
        });
      },
    });
  };

  /**
   * Get subscription details for an arbitrary user (platform_admin only).
   */
  const useUserSubscription = (
    userId: string | undefined,
    options?: Omit<UseQueryOptions<any>, 'queryKey' | 'queryFn'>,
  ) => {
    return useQuery({
      queryKey: ['subscription', 'admin', userId],
      queryFn: async () => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/plans/admin/${userId}`,
          method: 'GET',
        });
      },
      enabled: Boolean(userId),
      ...options,
    });
  };

  /**
   * Force-reset a user's subscription (platform_admin only).
   */
  const useResetUserSubscription = () => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async (userId: string) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/plans/admin/${userId}/reset`,
          method: 'POST',
        });
      },
      onSuccess: (_data, userId) => {
        queryClient.invalidateQueries({
          queryKey: ['subscription', 'admin', userId],
        });
      },
    });
  };

  /**
   * Burn user credits (deduct from balance)
   */
  const useBurnCredit = () => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async (credits: number) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/usage/credits`,
          method: 'DELETE',
          body: { credits },
        });
      },
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: ['users', 'credits'] });
      },
    });
  };

  // ============================================================================
  // Support & Surveys
  // ============================================================================

  /**
   * Request platform support (first form)
   */
  const useRequestPlatformSupport = () => {
    return useMutation({
      mutationFn: async ({
        subject,
        message,
        email,
        brand,
      }: {
        subject: string;
        message: string;
        email: string;
        brand: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.supportUrl}/api/support/v1/support/request`,
          method: 'POST',
          body: { subject, message, email, brand },
        });
      },
    });
  };

  /**
   * Request platform support (second form with more details)
   */
  const useRequestPlatformSupport2 = () => {
    return useMutation({
      mutationFn: async ({
        accountHandle,
        firstName,
        lastName,
        email,
        message,
      }: {
        accountHandle: string;
        firstName: string;
        lastName: string;
        email: string;
        message: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.supportUrl}/api/support/v1/support/request2`,
          method: 'POST',
          body: { accountHandle, firstName, lastName, email, message },
        });
      },
    });
  };

  /**
   * Get user surveys
   */
  const useUserSurveys = (
    userId: string,
    options?: Omit<UseQueryOptions<unknown>, 'queryKey' | 'queryFn'>,
  ) => {
    return useQuery({
      queryKey: ['users', userId, 'surveys'],
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.growthUrl}/api/growth/v1/surveys/users/${userId}`,
          method: 'GET',
        });
        if (!resp.success) {
          throw new Error(resp.message || 'Failed to fetch surveys');
        }
        return {
          surveys: resp.surveys || [],
          surveysMap: resp.surveysMap,
        };
      },
      enabled: !!userId,
      ...options,
    });
  };

  // ============================================================================
  // Join & Registration
  // ============================================================================

  /**
   * Request to join platform (standard registration)
   */
  const useRequestJoin = () => {
    return useMutation({
      mutationFn: async ({
        handle,
        email,
        firstName,
        lastName,
        password,
        passwordConfirm,
      }: {
        handle: string;
        email: string;
        firstName: string;
        lastName: string;
        password: string;
        passwordConfirm: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/join/request`,
          method: 'POST',
          body: {
            handle,
            email,
            firstName,
            lastName,
            password,
            passwordConfirm,
          },
        });
      },
    });
  };

  /**
   * Request to join with token (token-based registration)
   */
  const useRequestJoinToken = () => {
    return useMutation({
      mutationFn: async ({
        handle,
        email,
        firstName,
        lastName,
        password,
        passwordConfirm,
      }: {
        handle: string;
        email: string;
        firstName: string;
        lastName: string;
        password: string;
        passwordConfirm: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/join/request/token`,
          method: 'POST',
          body: {
            handle,
            email,
            firstName,
            lastName,
            password,
            passwordConfirm,
          },
        });
      },
    });
  };

  /**
   * Join platform with invite token
   */
  const useJoinWithInvite = () => {
    return useMutation({
      mutationFn: async ({
        formValues,
        token,
      }: {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        formValues: any;
        token: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/join/invites/token`,
          method: 'POST',
          body: { ...formValues, token },
        });
      },
    });
  };

  /**
   * Confirm join with token
   */
  const useConfirmJoinWithToken = () => {
    return useMutation({
      mutationFn: async ({
        userHandle,
        token,
      }: {
        userHandle: string;
        token: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/join/users/${userHandle}/tokens/${token}`,
          method: 'GET',
        });
      },
    });
  };

  // ============================================================================
  // Password Recovery
  // ============================================================================

  /**
   * Create token for password change
   */
  const useCreateTokenForPasswordChange = () => {
    return useMutation({
      mutationFn: async ({
        handle,
        password,
        passwordConfirm,
      }: {
        handle: string;
        password: string;
        passwordConfirm: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/password/token`,
          method: 'POST',
          body: { handle, password, passwordConfirm },
        });
      },
    });
  };

  /**
   * Create URL for password change (sends clickable link via email)
   */
  const useCreateUrlForPasswordChange = () => {
    return useMutation({
      mutationFn: async ({
        handle,
        password,
        passwordConfirm,
      }: {
        handle: string;
        password: string;
        passwordConfirm: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/password`,
          method: 'PUT',
          body: { handle, password, passwordConfirm },
        });
      },
    });
  };

  /**
   * Confirm password change with the token the reset email carried. The
   * handle and token travel in the body, never in the URL: paths are written
   * to access logs. `password` and `passwordConfirm`: only for a link that
   * asks to choose the password (`choose=1`), which a reset IAM started at
   * sign-in mails.
   */
  const useConfirmPasswordWithToken = () => {
    return useMutation({
      mutationFn: async ({
        userHandle,
        token,
        password,
        passwordConfirm,
      }: {
        userHandle: string;
        token: string;
        password?: string;
        passwordConfirm?: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/password-reset/confirm`,
          method: 'POST',
          body:
            password === undefined
              ? { handle: userHandle, token }
              : { handle: userHandle, token, password, passwordConfirm },
        });
      },
    });
  };

  // ============================================================================
  // OAuth2 Authentication
  // ============================================================================

  /**
   * Get OAuth2 authorization URL
   */
  const useOAuth2AuthorizationURL = () => {
    return useMutation({
      mutationFn: async (queryArgs: Record<string, string>) => {
        const queryString = Object.entries(queryArgs)
          .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
          .join('&');
        const resp = await requestDatalayer<{
          success: boolean;
          autorization_url: string;
        }>({
          url: `${configuration.iamUrl}/api/iam/v1/oauth2/authz/url?${queryString}`,
          notifyOnError: false,
        });
        return resp.autorization_url;
      },
    });
  };

  /**
   * Get OAuth2 authorization link URL
   */
  const useOAuth2AuthorizationLinkURL = () => {
    return useMutation({
      mutationFn: async (queryArgs: Record<string, string>) => {
        const queryString = Object.entries(queryArgs)
          .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
          .join('&');
        const resp = await requestDatalayer<{
          success: boolean;
          autorization_url: string;
        }>({
          url: `${configuration.iamUrl}/api/iam/v1/oauth2/authz/url/link?${queryString}`,
        });
        return resp;
      },
    });
  };

  // ============================================================================
  // Contact Enrichment & Tagging
  // ============================================================================

  /**
   * Assign tag to contact
   */
  const useAssignTagToContact = () => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async ({
        contactId,
        tagName,
      }: {
        contactId: string;
        tagName: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.growthUrl}/api/growth/v1/contacts/${contactId}/tags/${tagName}`,
          method: 'POST',
        });
      },
      onSuccess: (_, { contactId }) => {
        queryClient.invalidateQueries({
          queryKey: ['contacts', contactId],
        });
        queryClient.invalidateQueries({ queryKey: ['contacts'] });
      },
    });
  };

  /**
   * Remove tag from contact
   */
  const useUnassignTagFromContact = () => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async ({
        contactId,
        tagName,
      }: {
        contactId: string;
        tagName: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.growthUrl}/api/growth/v1/contacts/${contactId}/tags/${tagName}`,
          method: 'DELETE',
        });
      },
      onSuccess: (_, { contactId }) => {
        queryClient.invalidateQueries({
          queryKey: ['contacts', contactId],
        });
        queryClient.invalidateQueries({ queryKey: ['contacts'] });
      },
    });
  };

  /**
   * Send invite to contact
   */
  const useSendInviteToContact = () => {
    return useMutation({
      mutationFn: async ({
        contactId,
        message,
      }: {
        contactId: string;
        message: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.growthUrl}/api/growth/v1/contacts/invites`,
          method: 'POST',
          body: { contactId, message },
        });
      },
    });
  };

  /**
   * Enrich contact with email data
   */
  const useEnrichContactEmail = () => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async ({
        contactId,
        useDomain,
      }: {
        contactId: string;
        useDomain: boolean;
      }) => {
        return requestDatalayer({
          url: `${configuration.growthUrl}/api/growth/v1/contacts/${contactId}/enrich/email?useDomain=${useDomain}`,
          method: 'GET',
        });
      },
      onSuccess: (_, { contactId }) => {
        queryClient.invalidateQueries({
          queryKey: ['contacts', contactId],
        });
      },
    });
  };

  /**
   * Enrich contact with LinkedIn data
   */
  const useEnrichContactLinkedin = () => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async (contactId: string) => {
        return requestDatalayer({
          url: `${configuration.growthUrl}/api/growth/v1/contacts/${contactId}/enrich/linkedin`,
          method: 'GET',
        });
      },
      onSuccess: (_, contactId) => {
        queryClient.invalidateQueries({
          queryKey: ['contacts', contactId],
        });
      },
    });
  };

  /**
   * Send LinkedIn connection request to contact
   */
  const useSendLinkedinConnectionRequest = () => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async ({
        contactId,
        message,
      }: {
        contactId: string;
        message: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.growthUrl}/api/growth/v1/contacts/${contactId}/connect/linkedin`,
          method: 'POST',
          body: { message },
        });
      },
      onSuccess: (_, { contactId }) => {
        queryClient.invalidateQueries({
          queryKey: ['contacts', contactId],
        });
      },
    });
  };

  // ============================================================================
  // Contact-User Linking
  // ============================================================================

  /**
   * Link user with contact
   */
  const useLinkUserWithContact = () => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async ({
        userId,
        contactId,
      }: {
        userId: string;
        contactId: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.growthUrl}/api/growth/v1/users/${userId}/contacts/${contactId}/link`,
          method: 'POST',
        });
      },
      onSuccess: (_, { userId, contactId }) => {
        queryClient.invalidateQueries({
          queryKey: ['users', userId],
        });
        queryClient.invalidateQueries({
          queryKey: ['contacts', contactId],
        });
      },
    });
  };

  /**
   * Unlink user from contact
   */
  const useUnlinkUserFromContact = () => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async ({
        userId,
        contactId,
      }: {
        userId: string;
        contactId: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.growthUrl}/api/growth/v1/users/${userId}/contacts/${contactId}/link`,
          method: 'DELETE',
        });
      },
      onSuccess: (_, { userId, contactId }) => {
        queryClient.invalidateQueries({
          queryKey: ['users', userId],
        });
        queryClient.invalidateQueries({
          queryKey: ['contacts', contactId],
        });
      },
    });
  };

  // ============================================================================
  // Credits Quota & Usage
  // ============================================================================

  /**
   * Get organization/team balances for allocation workflows
   */
  const useOrganizationAllocationOverview = (organizationUid: string) => {
    return useQuery({
      queryKey: queryKeys.credits.organizationOverview(organizationUid),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/usage/credits/allocations/organizations/${organizationUid}/overview`,
          method: 'GET',
        });
        return resp.overview ?? { organization: null, teams: [] };
      },
      ...DEFAULT_QUERY_OPTIONS,
      enabled: !!organizationUid,
    });
  };

  /**
   * Get team/member balances for allocation workflows
   */
  const useTeamAllocationOverview = (teamUid: string) => {
    return useQuery({
      queryKey: queryKeys.credits.teamOverview(teamUid),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/usage/credits/allocations/teams/${teamUid}/overview`,
          method: 'GET',
        });
        return resp.overview ?? { team: null, members: [] };
      },
      ...DEFAULT_QUERY_OPTIONS,
      enabled: !!teamUid,
    });
  };

  /**
   * Get organization allocation history
   */
  const useOrganizationAllocationHistory = (organizationUid: string) => {
    return useQuery({
      queryKey: queryKeys.credits.organizationHistory(organizationUid),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/usage/credits/allocations/organizations/${organizationUid}/history`,
          method: 'GET',
        });
        return (
          resp.history ?? { organization_uid: organizationUid, events: [] }
        );
      },
      ...DEFAULT_QUERY_OPTIONS,
      enabled: !!organizationUid,
    });
  };

  /**
   * Get team allocation history
   */
  const useTeamAllocationHistory = (teamUid: string) => {
    return useQuery({
      queryKey: queryKeys.credits.teamHistory(teamUid),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/usage/credits/allocations/teams/${teamUid}/history`,
          method: 'GET',
        });
        return resp.history ?? { team_uid: teamUid, events: [] };
      },
      ...DEFAULT_QUERY_OPTIONS,
      enabled: !!teamUid,
    });
  };

  /**
   * Allocate credits from organization to team
   */
  const useAllocateOrganizationCreditsToTeam = () => {
    return useMutation({
      mutationFn: async ({
        organizationUid,
        teamUid,
        amount,
      }: {
        organizationUid: string;
        teamUid: string;
        amount: number;
      }) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/usage/credits/allocations/organizations/${organizationUid}/teams/${teamUid}`,
          method: 'POST',
          body: { amount },
        });
      },
      onSuccess: (_, { organizationUid, teamUid }) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.credits.organizationOverview(organizationUid),
        });
        queryClient.invalidateQueries({
          queryKey: queryKeys.credits.organizationHistory(organizationUid),
        });
        queryClient.invalidateQueries({
          queryKey: queryKeys.credits.teamOverview(teamUid),
        });
        queryClient.invalidateQueries({
          queryKey: queryKeys.credits.teamHistory(teamUid),
        });
      },
    });
  };

  /**
   * Allocate credits from team to member
   */
  const useAllocateTeamCreditsToMember = () => {
    return useMutation({
      mutationFn: async ({
        teamUid,
        memberUid,
        amount,
      }: {
        teamUid: string;
        memberUid: string;
        amount: number;
      }) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/usage/credits/allocations/teams/${teamUid}/members/${memberUid}`,
          method: 'POST',
          body: { amount },
        });
      },
      onSuccess: (_, { teamUid }) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.credits.teamOverview(teamUid),
        });
        queryClient.invalidateQueries({
          queryKey: queryKeys.credits.teamHistory(teamUid),
        });
      },
    });
  };

  /**
   * Revoke credits from team back to organization
   */
  const useRevokeOrganizationCreditsFromTeam = () => {
    return useMutation({
      mutationFn: async ({
        organizationUid,
        teamUid,
        amount,
      }: {
        organizationUid: string;
        teamUid: string;
        amount: number;
      }) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/usage/credits/allocations/organizations/${organizationUid}/teams/${teamUid}/revoke`,
          method: 'POST',
          body: { amount },
        });
      },
      onSuccess: (_, { organizationUid, teamUid }) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.credits.organizationOverview(organizationUid),
        });
        queryClient.invalidateQueries({
          queryKey: queryKeys.credits.organizationHistory(organizationUid),
        });
        queryClient.invalidateQueries({
          queryKey: queryKeys.credits.teamOverview(teamUid),
        });
        queryClient.invalidateQueries({
          queryKey: queryKeys.credits.teamHistory(teamUid),
        });
      },
    });
  };

  /**
   * Revoke credits from member back to team
   */
  const useRevokeTeamCreditsFromMember = () => {
    return useMutation({
      mutationFn: async ({
        teamUid,
        memberUid,
        amount,
      }: {
        teamUid: string;
        memberUid: string;
        amount: number;
      }) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/usage/credits/allocations/teams/${teamUid}/members/${memberUid}/revoke`,
          method: 'POST',
          body: { amount },
        });
      },
      onSuccess: (_, { teamUid }) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.credits.teamOverview(teamUid),
        });
        queryClient.invalidateQueries({
          queryKey: queryKeys.credits.teamHistory(teamUid),
        });
      },
    });
  };

  /**
   * Update user credits quota
   */
  const useUpdateUserCreditsQuota = () => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async ({
        userId,
        quota,
      }: {
        userId: string;
        quota?: number;
      }) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/usage/quota`,
          method: 'PUT',
          body: {
            user_uid: userId,
            quota,
            reset: '0',
          },
        });
      },
      onSuccess: (_, { userId }) => {
        queryClient.invalidateQueries({
          queryKey: ['users', userId, 'credits'],
        });
      },
    });
  };

  /**
   * Get current user's usage data
   */
  const useUsages = (
    scopeOrOptions?:
      | SubscriptionScopeOptions
      | Omit<UseQueryOptions<unknown[]>, 'queryKey' | 'queryFn'>,
    options?: Omit<UseQueryOptions<unknown[]>, 'queryKey' | 'queryFn'>,
  ) => {
    const hasScope =
      !!scopeOrOptions &&
      typeof scopeOrOptions === 'object' &&
      'accountUid' in scopeOrOptions;
    const scope = (hasScope ? scopeOrOptions : undefined) as
      SubscriptionScopeOptions | undefined;
    const queryOptions = (hasScope ? options : scopeOrOptions) as
      Omit<UseQueryOptions<unknown[]>, 'queryKey' | 'queryFn'> | undefined;

    return useQuery({
      queryKey: ['usage', 'me', scope?.accountUid ?? 'self'],
      queryFn: async () => {
        const parseUsageDate = (value: unknown): Date | undefined => {
          if (!value) {
            return undefined;
          }
          const date =
            value instanceof Date ? value : new Date(value as string);
          return Number.isNaN(date.getTime()) ? undefined : date;
        };

        const asUsage = (u: any) => {
          const metadata = new Map(Object.entries(u.metadata || {}));
          const usagePeriodKey = u.usage_period_key;
          const usagePeriodLabel = u.usage_period_label;
          const usagePeriodStart = u.usage_period_start;
          const usagePeriodEnd = u.usage_period_end;

          if (usagePeriodKey) {
            metadata.set('usage_period_key', String(usagePeriodKey));
          }
          if (usagePeriodLabel) {
            metadata.set('usage_period_label', String(usagePeriodLabel));
          }
          if (usagePeriodStart) {
            metadata.set('usage_period_start', String(usagePeriodStart));
          }
          if (usagePeriodEnd) {
            metadata.set('usage_period_end', String(usagePeriodEnd));
          }

          const endDate = parseUsageDate(u.end_date);
          const updatedAt =
            parseUsageDate(u.updated_at) || endDate || new Date();
          const rawStartDate = parseUsageDate(u.start_date);

          let startDate = rawStartDate || endDate || updatedAt;
          if (endDate && startDate && startDate.getTime() > endDate.getTime()) {
            startDate =
              updatedAt.getTime() <= endDate.getTime() ? updatedAt : endDate;
          }

          return {
            id: u.resource_uid,
            accountId: u.account_uid,
            type: u.resource_type,
            burningRate: u.burning_rate,
            credits: u.credits,
            creditsLimit: u.credits_limit,
            startDate,
            updatedAt,
            endDate,
            givenName: u.given_name || u.resource_given_name || '',
            resourceState: u.resource_state,
            resources: u.pod_resources,
            usagePeriodKey,
            usagePeriodLabel,
            usagePeriodStart: parseUsageDate(usagePeriodStart),
            usagePeriodEnd: parseUsageDate(usagePeriodEnd),
            metadata,
          };
        };

        const resp = await requestDatalayer({
          url: withAccountUidQuery(
            `${configuration.iamUrl}/api/iam/v1/usage/user`,
            scope?.accountUid,
          ),
          method: 'GET',
        });
        // Transform snake_case API response to camelCase IUsage interface
        const usages = (resp.usages || []).map(asUsage);
        return usages;
      },
      ...queryOptions,
    });
  };

  /**
   * Get usage data for specific user
   */
  const useUsagesForUser = (
    userId: string,
    options?: Omit<UseQueryOptions<unknown[]>, 'queryKey' | 'queryFn'>,
  ) => {
    return useQuery({
      queryKey: ['usage', 'user', userId],
      queryFn: async () => {
        const parseUsageDate = (value: unknown): Date | undefined => {
          if (!value) {
            return undefined;
          }
          const date =
            value instanceof Date ? value : new Date(value as string);
          return Number.isNaN(date.getTime()) ? undefined : date;
        };

        const asUsage = (u: any) => {
          const metadata = new Map(Object.entries(u.metadata || {}));
          if (u.usage_period_key) {
            metadata.set('usage_period_key', String(u.usage_period_key));
          }
          if (u.usage_period_label) {
            metadata.set('usage_period_label', String(u.usage_period_label));
          }
          if (u.usage_period_start) {
            metadata.set('usage_period_start', String(u.usage_period_start));
          }
          if (u.usage_period_end) {
            metadata.set('usage_period_end', String(u.usage_period_end));
          }

          const endDate = parseUsageDate(u.end_date);
          const updatedAt =
            parseUsageDate(u.updated_at) || endDate || new Date();
          const rawStartDate = parseUsageDate(u.start_date);

          let startDate = rawStartDate || endDate || updatedAt;
          if (endDate && startDate && startDate.getTime() > endDate.getTime()) {
            startDate =
              updatedAt.getTime() <= endDate.getTime() ? updatedAt : endDate;
          }

          return {
            id: u.resource_uid,
            accountId: u.account_uid,
            type: u.resource_type,
            burningRate: u.burning_rate,
            credits: u.credits,
            creditsLimit: u.credits_limit,
            startDate,
            updatedAt,
            endDate,
            givenName: u.given_name || u.resource_given_name || '',
            resourceState: u.resource_state,
            resources: u.pod_resources,
            usagePeriodKey: u.usage_period_key,
            usagePeriodLabel: u.usage_period_label,
            usagePeriodStart: parseUsageDate(u.usage_period_start),
            usagePeriodEnd: parseUsageDate(u.usage_period_end),
            metadata,
          };
        };

        const resp = await requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/usage/users/${userId}`,
          method: 'GET',
        });
        // Transform snake_case API response to camelCase IUsage interface
        const usages = (resp.usages || []).map(asUsage);
        return usages;
      },
      enabled: !!userId,
      ...options,
    });
  };

  /**
   * Get platform-wide usage statistics
   */
  const usePlatformUsages = (
    options?: Omit<UseQueryOptions<unknown[]>, 'queryKey' | 'queryFn'>,
    /**
     * Only the usage of one engine (`runtime_engine`), filtered by IAM:
     * `kagent` for the usage page's KAgent tab. Every record otherwise.
     */
    filter?: { runtimeEngine?: UsageRuntimeEngine },
  ) => {
    const runtimeEngine = filter?.runtimeEngine;
    return useQuery({
      queryKey: ['usage', 'platform', runtimeEngine ?? 'all'],
      queryFn: async () => {
        const parseUsageDate = (value: unknown): Date | undefined => {
          if (!value) {
            return undefined;
          }
          const date =
            value instanceof Date ? value : new Date(value as string);
          return Number.isNaN(date.getTime()) ? undefined : date;
        };

        const asUsage = (u: any) => {
          const metadata = new Map(Object.entries(u.metadata || {}));
          if (u.usage_period_key) {
            metadata.set('usage_period_key', String(u.usage_period_key));
          }
          if (u.usage_period_label) {
            metadata.set('usage_period_label', String(u.usage_period_label));
          }
          if (u.usage_period_start) {
            metadata.set('usage_period_start', String(u.usage_period_start));
          }
          if (u.usage_period_end) {
            metadata.set('usage_period_end', String(u.usage_period_end));
          }

          const endDate = parseUsageDate(u.end_date);
          const updatedAt =
            parseUsageDate(u.updated_at) || endDate || new Date();
          const rawStartDate = parseUsageDate(u.start_date);

          let startDate = rawStartDate || endDate || updatedAt;
          if (endDate && startDate && startDate.getTime() > endDate.getTime()) {
            startDate =
              updatedAt.getTime() <= endDate.getTime() ? updatedAt : endDate;
          }

          return {
            id: u.resource_uid,
            accountId: u.account_uid,
            type: u.resource_type,
            burningRate: u.burning_rate,
            credits: u.credits,
            creditsLimit: u.credits_limit,
            startDate,
            updatedAt,
            endDate,
            givenName: u.given_name || u.resource_given_name || '',
            resourceState: u.resource_state,
            resources: u.pod_resources,
            usagePeriodKey: u.usage_period_key,
            usagePeriodLabel: u.usage_period_label,
            usagePeriodStart: parseUsageDate(u.usage_period_start),
            usagePeriodEnd: parseUsageDate(u.usage_period_end),
            runtimeEngine: usageRuntimeEngineOf(u.runtime_engine),
            metadata,
          };
        };

        const resp = await requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/usage/platform${
            runtimeEngine
              ? `?runtime_engine=${encodeURIComponent(runtimeEngine)}`
              : ''
          }`,
          method: 'GET',
        });
        // Transform snake_case API response to camelCase IUsage interface
        const usages = (resp.usages || []).map(asUsage);
        return usages;
      },
      ...options,
    });
  };

  // ============================================================================
  // Search Operations
  // ============================================================================

  /**
   * Search public items (notebooks, documents, etc.)
   */
  /**
   * Every artifact type a library card is drawn for. One list, so a caller
   * that wants "everything" cannot accidentally ask for the six types someone
   * wrote out by hand two releases ago.
   *
   * `deck` is here because the administration page's "not in the ribbon" list
   * asks for this default: without it a published deck was in the library and
   * could be found by searching, but was never offered to be featured.
   */
  const LIBRARY_ARTIFACT_TYPES = [
    'notebook',
    'document',
    'deck',
    'cell',
    'lesson',
    'exercise',
    'assignment',
    'course',
    'evalset',
    'dataset',
    'agent',
    // An agentic UI application, published from the Studio.
    'app',
  ];

  type LibrarySearchArgs = {
    q?: string;
    types?: string[];
    max?: number;
    offset?: number;
    /** `relevance`, `recent` or `orbits`. */
    sort?: string;
    featured?: boolean;
    /** Only this account's artifacts: what a public profile page lists. */
    owner?: string;
  };

  const librarySearchQueryString = ({
    q,
    types,
    max = 20,
    offset = 0,
    sort = 'relevance',
    featured = false,
    owner,
  }: LibrarySearchArgs): string => {
    const normalizedTypes = Array.from(
      new Set(
        (types || [])
          .map(type =>
            String(type || '')
              .trim()
              .toLowerCase(),
          )
          .filter(Boolean)
          .map(type => (type === 'eval' ? 'evalset' : type)),
      ),
    );
    const params: Record<string, string> = {
      q: q || '*',
      types: (normalizedTypes.length > 0
        ? normalizedTypes
        : LIBRARY_ARTIFACT_TYPES
      ).join(' '),
      max: String(max),
      offset: String(offset),
      sort,
    };
    if (featured) {
      params.featured = 'true';
    }
    if (owner) {
      params.owner = owner;
    }
    return Object.entries(params)
      .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
      .join('&');
  };

  const searchLibrary = async (args: LibrarySearchArgs) => {
    const resp = await requestDatalayer({
      url: `${configuration.libraryUrl}/api/library/v1/search?${librarySearchQueryString(args)}`,
      method: 'GET',
    });
    if (!resp.success) {
      throw new Error(resp.message || 'Failed to search the library');
    }
    return {
      items: (resp.items || [])
        .map((item: any) => toItem(item))
        .filter(Boolean),
      total: Number(resp.total ?? 0),
      offset: Number(resp.offset ?? args.offset ?? 0),
    };
  };

  /**
   * Search the library: one request, whatever mix of artifact types is asked
   * for, with the total so a caller can page without asking twice.
   *
   * Answers `{ items, total, offset }` rather than a bare array — a result
   * page without its total cannot be paged, and every caller was inventing
   * "there is probably more" from the length it got.
   */
  const useSearchPublicItems = () => {
    return useMutation({
      mutationFn: async (args: LibrarySearchArgs) => searchLibrary(args),
    });
  };

  /**
   * Everything the library holds, as a query rather than a mutation.
   *
   * For the administration page, which has to show what *could* be featured
   * as well as what is. Publishing the agent catalogue puts artifacts in the
   * library; without this the page would report "6 agents published" and
   * then list none of them, because the only list it has is the featured one.
   */
  const useLibraryArtifacts = (
    max: number = 100,
    options?: UseQueryOptions<any, Error>,
  ) => {
    return useQuery({
      queryKey: [...queryKeys.items.all(), 'library-artifacts', max] as const,
      queryFn: async () =>
        searchLibrary({ max, sort: 'recent' } as LibrarySearchArgs),
      ...options,
    } as any);
  };

  /**
   * The featured artifacts, for the home page's ribbon.
   *
   * Anonymous-safe: the library answers this one without a token, and the
   * service holds it for a minute, so a visit costs the platform nothing.
   */
  const useFeaturedItems = (
    max: number = 12,
    options?: UseQueryOptions<any, Error>,
  ) => {
    return useQuery({
      queryKey: [...queryKeys.items.featured(), max] as const,
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.libraryUrl}/api/library/v1/featured?max=${max}`,
          method: 'GET',
        });
        if (!resp.success) {
          throw new Error(
            resp.message || 'Failed to get the featured artifacts',
          );
        }
        return (resp.items || [])
          .map((item: any) => toItem(item))
          .filter(Boolean);
      },
      staleTime: 60_000,
      ...options,
    } as any);
  };

  /**
   * Everything an administrator has actually featured, and nothing else.
   *
   * Not `useFeaturedItems`. That one answers for the home page's ribbon: a
   * public request, capped at what a row can show, ordered for reading. This
   * one is what the administration page edits — everything featured, in rank
   * order, however long the list is and whoever it belongs to — so that the
   * page showing the ribbon's contents is showing the ribbon's contents and
   * not a page of it. `platform_admin` only.
   */
  const useAllFeaturedItems = (options?: UseQueryOptions<any, Error>) => {
    return useQuery({
      queryKey: [...queryKeys.items.featured(), 'all'] as const,
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.libraryUrl}/api/library/v1/featured/all`,
          method: 'GET',
        });
        if (!resp.success) {
          throw new Error(
            resp.message || 'Failed to get the featured artifacts',
          );
        }
        return (resp.items || [])
          .map((item: any) => toItem(item))
          .filter(Boolean);
      },
      ...options,
    } as any);
  };

  /**
   * One public artifact by uid, with its content and its library metadata.
   *
   * Through the authenticated request rather than a bare `fetch`, so the
   * visitor's token is sent and the page knows whether the visitor orbits
   * what they are reading.
   */
  const usePublicItem = (
    itemId?: string,
    options?: UseQueryOptions<any, Error>,
  ) => {
    return useQuery({
      queryKey: queryKeys.items.publicItem(itemId || ''),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.libraryUrl}/api/library/v1/public/items/${encodeURIComponent(itemId!)}`,
          method: 'GET',
        });
        if (!resp.success || !resp.item) {
          throw new Error(resp.message || 'Failed to get the public artifact');
        }
        return toItem(resp.item);
      },
      enabled: Boolean(itemId),
      ...options,
    } as any);
  };

  /** The artifacts this account has published: a public profile page. */
  const useAccountPublications = (
    handle?: string,
    options?: UseQueryOptions<any, Error>,
  ) => {
    return useQuery({
      queryKey: queryKeys.items.byOwner(handle || ''),
      queryFn: async () =>
        searchLibrary({ owner: handle, max: 100, sort: 'recent' }),
      enabled: Boolean(handle),
      ...options,
    } as any);
  };

  /** The artifacts the signed-in visitor orbits. */
  const useMyOrbits = (
    offset: number = 0,
    max: number = 20,
    options?: UseQueryOptions<any, Error>,
  ) => {
    return useQuery({
      queryKey: [...queryKeys.items.orbits(), offset, max] as const,
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.libraryUrl}/api/library/v1/orbits?offset=${offset}&max=${max}`,
          method: 'GET',
        });
        if (!resp.success) {
          throw new Error(resp.message || 'Failed to get the orbits');
        }
        return {
          items: (resp.items || [])
            .map((item: any) => toItem(item))
            .filter(Boolean),
          total: Number(resp.total ?? 0),
        };
      },
      ...options,
    } as any);
  };

  /**
   * What one account orbits, on its public profile.
   *
   * Whether it publishes them at all is the service's answer, not this
   * caller's: `shown` says so, and an account that has not opted in reads the
   * same as one that orbits nothing.
   */
  const useAccountOrbits = (
    handle?: string,
    offset: number = 0,
    max: number = 12,
    options?: UseQueryOptions<any, Error>,
  ) => {
    return useQuery({
      queryKey: [
        ...queryKeys.items.orbits(),
        'account',
        handle || '',
        offset,
        max,
      ] as const,
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.libraryUrl}/api/library/v1/accounts/${encodeURIComponent(handle!)}/orbits?offset=${offset}&max=${max}`,
          method: 'GET',
        });
        if (!resp.success) {
          throw new Error(resp.message || 'Failed to get the orbits');
        }
        return {
          items: (resp.items || [])
            .map((item: any) => toItem(item))
            .filter(Boolean),
          total: Number(resp.total ?? 0),
          shown: Boolean(resp.shown),
        };
      },
      enabled: Boolean(handle),
      ...options,
    } as any);
  };

  /** Who orbits an artifact. */
  const useItemOrbiters = (
    itemId?: string,
    offset: number = 0,
    max: number = 20,
    options?: UseQueryOptions<any, Error>,
  ) => {
    return useQuery({
      queryKey: [
        ...queryKeys.items.orbiters(itemId || ''),
        offset,
        max,
      ] as const,
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.libraryUrl}/api/library/v1/items/${encodeURIComponent(itemId!)}/orbiters?offset=${offset}&max=${max}`,
          method: 'GET',
        });
        if (!resp.success) {
          throw new Error(resp.message || 'Failed to get the orbiters');
        }
        return {
          orbiters: resp.orbiters || [],
          total: Number(resp.total ?? 0),
        };
      },
      enabled: Boolean(itemId),
      ...options,
    } as any);
  };

  /**
   * What was made of a public artifact (B5-04): every derivation counted by
   * kind, and the derived artifacts that are public themselves, newest first.
   */
  const useItemDerivations = (
    itemId?: string,
    offset: number = 0,
    max: number = 20,
    options?: UseQueryOptions<any, Error>,
  ) => {
    return useQuery({
      queryKey: [
        ...queryKeys.items.derivations(itemId || ''),
        offset,
        max,
      ] as const,
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.libraryUrl}/api/library/v1/items/${encodeURIComponent(itemId!)}/derivations?offset=${offset}&max=${max}`,
          method: 'GET',
        });
        if (!resp.success) {
          throw new Error(resp.message || 'Failed to get the derivations');
        }
        return {
          derivations: (resp.derivations || []).map((derivation: any) => ({
            kind: String(derivation.kind || ''),
            fromVersion: derivation.fromVersion ?? null,
            derivedAt: derivation.derivedAt,
            item: toItem(derivation.item),
          })),
          counts: (resp.counts || {}) as Record<string, number>,
          total: Number(resp.total ?? 0),
        };
      },
      enabled: Boolean(itemId),
      ...options,
    } as any);
  };

  /**
   * Show an artifact as orbited before the server has said so, and put it
   * back if the server disagrees.
   *
   * A star that waits for a round trip feels broken, and the count is on the
   * button the visitor just pressed. The server answers with a recount, which
   * is what finally lands in the cache.
   */
  const applyOrbitToCaches = (
    itemId: string,
    orbited: boolean,
    orbits?: number,
  ) => {
    const patch = (item: any) => {
      if (!item || String(item.id ?? item.uid) !== String(itemId)) {
        return item;
      }
      const nextOrbits =
        orbits !== undefined
          ? orbits
          : Math.max(0, Number(item.orbits || 0) + (orbited ? 1 : -1));
      return { ...item, orbited, orbits: nextOrbits };
    };
    queryClient.setQueriesData(
      { queryKey: queryKeys.items.all() },
      (data: any) => {
        if (!data) {
          return data;
        }
        if (Array.isArray(data)) {
          return data.map(patch);
        }
        if (Array.isArray(data.items)) {
          return { ...data, items: data.items.map(patch) };
        }
        if (data.id || data.uid) {
          return patch(data);
        }
        return data;
      },
    );
  };

  const useOrbitItem = () => {
    return useMutation({
      mutationFn: async (itemId: string) => {
        const resp = await requestDatalayer({
          url: `${configuration.libraryUrl}/api/library/v1/items/${encodeURIComponent(itemId)}/orbit`,
          method: 'PUT',
        });
        if (!resp.success) {
          throw new Error(resp.message || 'Failed to orbit the artifact');
        }
        return { itemId, orbits: Number(resp.orbits ?? 0), orbited: true };
      },
      onMutate: async (itemId: string) => {
        applyOrbitToCaches(itemId, true);
        return { itemId };
      },
      onError: (_error, itemId) => {
        applyOrbitToCaches(itemId, false);
      },
      onSuccess: result => {
        applyOrbitToCaches(result.itemId, true, result.orbits);
        queryClient.invalidateQueries({ queryKey: queryKeys.items.orbits() });
      },
    });
  };

  const useUnorbitItem = () => {
    return useMutation({
      mutationFn: async (itemId: string) => {
        const resp = await requestDatalayer({
          url: `${configuration.libraryUrl}/api/library/v1/items/${encodeURIComponent(itemId)}/orbit`,
          method: 'DELETE',
        });
        if (!resp.success) {
          throw new Error(resp.message || 'Failed to leave the orbit');
        }
        return { itemId, orbits: Number(resp.orbits ?? 0), orbited: false };
      },
      onMutate: async (itemId: string) => {
        applyOrbitToCaches(itemId, false);
        return { itemId };
      },
      onError: (_error, itemId) => {
        applyOrbitToCaches(itemId, true);
      },
      onSuccess: result => {
        applyOrbitToCaches(result.itemId, false, result.orbits);
        queryClient.invalidateQueries({ queryKey: queryKeys.items.orbits() });
      },
    });
  };

  /** Feature an artifact on the home page. `platform_admin` only. */
  const useFeatureItem = () => {
    return useMutation({
      mutationFn: async ({
        itemId,
        rank,
      }: {
        itemId: string;
        rank?: number;
      }) => {
        const resp = await requestDatalayer({
          url: `${configuration.libraryUrl}/api/library/v1/items/${encodeURIComponent(itemId)}/featured`,
          method: 'PUT',
          body: { rank: rank ?? null },
          // One toast, not two: the caller says which artifact failed and
          // why, so the generic report underneath is a duplicate.
          notifyOnError: false,
        });
        if (!resp.success) {
          throw new Error(resp.message || 'Failed to feature the artifact');
        }
        return resp;
      },
      onSuccess: () => {
        invalidateEverywhere(queryClient, queryKeys.items.all());
      },
    });
  };

  const useUnfeatureItem = () => {
    return useMutation({
      mutationFn: async (itemId: string) => {
        const resp = await requestDatalayer({
          url: `${configuration.libraryUrl}/api/library/v1/items/${encodeURIComponent(itemId)}/featured`,
          method: 'DELETE',
          // One toast, not two: the caller says which artifact failed and
          // why, so the generic report underneath is a duplicate.
          notifyOnError: false,
        });
        if (!resp.success) {
          throw new Error(resp.message || 'Failed to unfeature the artifact');
        }
        return resp;
      },
      onSuccess: () => {
        invalidateEverywhere(queryClient, queryKeys.items.all());
      },
    });
  };

  const useSetFeaturedRank = () => {
    return useMutation({
      mutationFn: async ({
        itemId,
        rank,
      }: {
        itemId: string;
        rank: number;
      }) => {
        const resp = await requestDatalayer({
          url: `${configuration.libraryUrl}/api/library/v1/items/${encodeURIComponent(itemId)}/featured`,
          method: 'PATCH',
          body: { rank },
          // One toast, not two: the caller says which artifact failed and
          // why, so the generic report underneath is a duplicate.
          notifyOnError: false,
        });
        if (!resp.success) {
          throw new Error(resp.message || 'Failed to move the artifact');
        }
        return resp;
      },
      onSuccess: () => {
        invalidateEverywhere(queryClient, queryKeys.items.featured());
      },
    });
  };

  /**
   * Refresh everything that carries an artifact's public flag or its image.
   *
   * `items` and `spaces` cover the library listings, but an artifact opened in
   * an editor is read through its own per-type query — `notebooks.detail(id)`
   * for the editor, `notebooks.bySpace(id)` for the table — and neither
   * shares a prefix with either of those. Left alone, the Publish button
   * would keep saying "Publish" after publishing, and "Published" after
   * withdrawing: the mutation succeeds, the cached copy still holds the old
   * `is_public_b`, and nothing asks for it again for five minutes.
   *
   * A course is a space, but it is not read through the `spaces` queries: it
   * has a namespace of its own; left alone, publishing one from its header
   * would leave the course page holding the `public` flag it loaded with and
   * the button saying the opposite of what had just happened.
   *
   * **`refetchType: 'all'`, which is what makes any of the above work.**
   *
   * Naming a query is not the same as making it ask again. The default,
   * `'active'`, refetches the queries something is currently watching and
   * leaves the rest marked stale — right nearly everywhere, and wrong here,
   * because this application sets `refetchOnMount: false` (see
   * `DEFAULT_QUERY_OPTIONS`, and the client the web application builds). A
   * query that mounts holding stale data renders it and asks for nothing.
   *
   * With `'active'`, publishing would work exactly once. The editor it is
   * published from is mounted and flips its button; the notebooks table, the
   * library, the search page and the artifact's own public page are not, and
   * keep the answer they already had. Come back to the editor after that and
   * *it* is the page that was not mounted for the next withdrawal, so its
   * button is wrong too.
   *
   * The whole of each type's namespace, not only its `details()`. A table
   * lists its artifacts under `bySpace(spaceId)`, which shares no prefix with
   * `detail(id)` — so publishing from an editor and walking back to the table
   * would show the row exactly as it was, switch and all.
   *
   * The `model` queries are the one thing held out. A notebook's model is its
   * content, megabytes of it, and it lives *under* `detail(id)` — so
   * refetching a namespace would pull every open notebook's content over the
   * wire each time somebody pressed Publish. Whether an artifact is public
   * says nothing about what is in it.
   */
  const invalidateArtifactVisibility = () => {
    const refetchType = 'all' as const;
    /** Everything about an artifact except what is written in it. */
    const notItsContent = (query: { queryKey: readonly unknown[] }) =>
      query.queryKey[query.queryKey.length - 1] !== 'model';

    queryClient.invalidateQueries({
      queryKey: queryKeys.items.all(),
      refetchType,
    });
    queryClient.invalidateQueries({ queryKey: ['spaces'], refetchType });
    for (const namespace of [
      queryKeys.notebooks.all(),
      queryKeys.documents.all(),
      queryKeys.decks.all(),
      queryKeys.boards.all(),
      queryKeys.cells.all(),
      queryKeys.lessons.all(),
      queryKeys.exercises.all(),
      queryKeys.assignments.all(),
      queryKeys.courses.all(),
    ]) {
      queryClient.invalidateQueries({
        queryKey: namespace,
        refetchType,
        predicate: notItsContent,
      });
    }
  };

  /**
   * What an artifact looks like in the library: a capture the publisher took,
   * the box drawn for its kind, or an icon from the Datalayer set.
   */
  const useSetItemImage = () => {
    return useMutation({
      mutationFn: async ({
        itemId,
        kind,
        ref,
        data,
      }: {
        itemId: string;
        kind: 'capture' | 'box' | 'icon';
        ref?: string;
        data?: string;
      }) => {
        const resp = await requestDatalayer({
          url: `${configuration.libraryUrl}/api/library/v1/items/${encodeURIComponent(itemId)}/image`,
          method: 'PUT',
          body: { kind, ref, data },
        });
        if (!resp.success) {
          throw new Error(resp.message || 'Failed to set the image');
        }
        return resp.image;
      },
      onSuccess: invalidateArtifactVisibility,
    });
  };

  const useResetItemImage = () => {
    return useMutation({
      mutationFn: async (itemId: string) => {
        const resp = await requestDatalayer({
          url: `${configuration.libraryUrl}/api/library/v1/items/${encodeURIComponent(itemId)}/image`,
          method: 'DELETE',
        });
        if (!resp.success) {
          throw new Error(resp.message || 'Failed to reset the image');
        }
        return resp.image;
      },
      onSuccess: invalidateArtifactVisibility,
    });
  };

  /**
   * A published deck's video, made in its owner's browser by the deck
   * engine: the MP4, its WebVTT captions and its poster (the first slide).
   * Making it again replaces it.
   */
  const useSetItemVideo = () => {
    return useMutation({
      mutationFn: async ({
        itemId,
        video,
        captions,
        poster,
      }: {
        itemId: string;
        video: Blob;
        captions: string;
        poster: Blob;
      }) => {
        const body = new FormData();
        body.append('video', video, 'video.mp4');
        body.append(
          'captions',
          new Blob([captions], { type: 'text/vtt' }),
          'captions.vtt',
        );
        body.append('poster', poster, 'poster.png');
        const resp = await requestDatalayer({
          url: `${configuration.libraryUrl}/api/library/v1/items/${encodeURIComponent(itemId)}/video`,
          method: 'PUT',
          body,
        });
        if (!resp.success) {
          throw new Error(resp.message || 'Failed to set the video');
        }
        return resp.video;
      },
      onSuccess: invalidateArtifactVisibility,
    });
  };

  /** Publish a public artifact natively to LinkedIn through Library's saga. */
  const usePublishLinkedInShare = () => {
    return useMutation({
      mutationFn: async ({
        itemId,
        commentary,
        idempotencyKey,
        imageDataUrl,
        imageAltText,
      }: {
        itemId: string;
        commentary: string;
        idempotencyKey: string;
        imageDataUrl?: string;
        imageAltText?: string;
      }) => {
        const resp = await requestDatalayer({
          url: `${configuration.libraryUrl}/api/library/v1/items/${encodeURIComponent(itemId)}/shares/linkedin`,
          method: 'POST',
          headers: { 'Idempotency-Key': idempotencyKey },
          body: { commentary, imageDataUrl, imageAltText },
        });
        if (!resp.success) {
          throw new Error(resp.message || 'Failed to publish to LinkedIn');
        }
        return resp.share;
      },
    });
  };

  const useUnpublishLinkedInShare = () => {
    return useMutation({
      mutationFn: async (idempotencyKey: string) => {
        const resp = await requestDatalayer({
          url: `${configuration.libraryUrl}/api/library/v1/shares/linkedin/${encodeURIComponent(idempotencyKey)}`,
          method: 'DELETE',
        });
        if (!resp.success) {
          throw new Error(resp.message || 'Failed to unpublish from LinkedIn');
        }
        return resp.share;
      },
    });
  };

  const useLinkedInShares = (itemId: string, enabled = true) => {
    return useQuery({
      queryKey: ['library', 'social-shares', 'linkedin', itemId],
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.libraryUrl}/api/library/v1/items/${encodeURIComponent(itemId)}/shares/linkedin`,
          method: 'GET',
          notifyOnError: false,
        });
        if (!resp.success) {
          throw new Error(
            resp.message || 'Failed to load LinkedIn publications',
          );
        }
        return Array.isArray(resp.shares) ? resp.shares : [];
      },
      ...DEFAULT_QUERY_OPTIONS,
      enabled: Boolean(configuration.libraryUrl) && Boolean(itemId) && enabled,
    });
  };

  /**
   * Post a public artifact to X through the Library's saga: the author's
   * text, then the artifact's attributed share-card link (X draws the card),
   * and optionally one picked result as an image.
   */
  const usePublishXShare = () => {
    return useMutation({
      mutationFn: async ({
        itemId,
        text,
        idempotencyKey,
        imageDataUrl,
      }: {
        itemId: string;
        text: string;
        idempotencyKey: string;
        imageDataUrl?: string;
      }) => {
        const resp = await requestDatalayer({
          url: `${configuration.libraryUrl}/api/library/v1/items/${encodeURIComponent(itemId)}/shares/x`,
          method: 'POST',
          headers: { 'Idempotency-Key': idempotencyKey },
          body: { text, imageDataUrl },
        });
        if (!resp.success) {
          throw new Error(resp.message || 'Failed to post to X');
        }
        return resp.share;
      },
    });
  };

  const useUnpublishXShare = () => {
    return useMutation({
      mutationFn: async (idempotencyKey: string) => {
        const resp = await requestDatalayer({
          url: `${configuration.libraryUrl}/api/library/v1/shares/x/${encodeURIComponent(idempotencyKey)}`,
          method: 'DELETE',
        });
        if (!resp.success) {
          throw new Error(resp.message || 'Failed to remove the X post');
        }
        return resp.share;
      },
    });
  };

  const useXShares = (itemId: string, enabled = true) => {
    return useQuery({
      queryKey: ['library', 'social-shares', 'x', itemId],
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.libraryUrl}/api/library/v1/items/${encodeURIComponent(itemId)}/shares/x`,
          method: 'GET',
          notifyOnError: false,
        });
        if (!resp.success) {
          throw new Error(resp.message || 'Failed to load X posts');
        }
        return Array.isArray(resp.shares) ? resp.shares : [];
      },
      ...DEFAULT_QUERY_OPTIONS,
      enabled: Boolean(configuration.libraryUrl) && Boolean(itemId) && enabled,
    });
  };

  /** Publish one selected public result through the durable Bluesky saga. */
  const usePublishBlueskyShare = () => {
    return useMutation({
      mutationFn: async ({
        itemId,
        finding,
        cellId,
        outputIndex,
        idempotencyKey,
        imageDataUrl,
        imageAltText,
      }: {
        itemId: string;
        finding: string;
        cellId: string;
        outputIndex: number;
        idempotencyKey: string;
        imageDataUrl: string;
        imageAltText: string;
      }) => {
        const resp = await requestDatalayer({
          url: `${configuration.libraryUrl}/api/library/v1/items/${encodeURIComponent(itemId)}/shares/bluesky`,
          method: 'POST',
          headers: { 'Idempotency-Key': idempotencyKey },
          body: { finding, cellId, outputIndex, imageDataUrl, imageAltText },
        });
        if (!resp.success) {
          throw new Error(resp.message || 'Failed to publish to Bluesky');
        }
        return resp.share;
      },
    });
  };

  const useUnpublishBlueskyShare = () => {
    return useMutation({
      mutationFn: async (idempotencyKey: string) => {
        const resp = await requestDatalayer({
          url: `${configuration.libraryUrl}/api/library/v1/shares/bluesky/${encodeURIComponent(idempotencyKey)}`,
          method: 'DELETE',
        });
        if (!resp.success) {
          throw new Error(resp.message || 'Failed to unpublish from Bluesky');
        }
        return resp.share;
      },
    });
  };

  const useBlueskyShares = (itemId: string, enabled = true) => {
    return useQuery({
      queryKey: ['library', 'social-shares', 'bluesky', itemId],
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.libraryUrl}/api/library/v1/items/${encodeURIComponent(itemId)}/shares/bluesky`,
          method: 'GET',
          notifyOnError: false,
        });
        if (!resp.success) {
          throw new Error(
            resp.message || 'Failed to load Bluesky publications',
          );
        }
        return Array.isArray(resp.shares) ? resp.shares : [];
      },
      ...DEFAULT_QUERY_OPTIONS,
      enabled: Boolean(configuration.libraryUrl) && Boolean(itemId) && enabled,
    });
  };

  /**
   * Tell the library that an artifact was reused: cloned into a space, or
   * instantiated as a runtime. The reuse itself belongs to the service that
   * performed it, so this is a count, not the act.
   */
  const useCountItemReuse = () => {
    return useMutation({
      mutationFn: async ({
        itemId,
        kind,
        signupSource,
        shareRef,
      }: {
        itemId: string;
        kind: 'clone' | 'instantiate';
        signupSource?: 'copy' | 'linkedin' | 'x' | 'bluesky';
        shareRef?: string;
      }) => {
        const resp = await requestDatalayer({
          url: `${configuration.libraryUrl}/api/library/v1/items/${encodeURIComponent(itemId)}/reused`,
          method: 'POST',
          body: {
            kind,
            ...(signupSource && shareRef ? { signupSource, shareRef } : {}),
          },
        });
        if (!resp.success) {
          throw new Error(resp.message || 'Failed to count the reuse');
        }
        return resp;
      },
    });
  };

  /**
   * Publish the platform's own catalogue — the agents — into the library.
   * `platform_admin` only; the catalogue lives in this application's build.
   */
  const useSyncArtifactCatalogue = () => {
    return useMutation({
      mutationFn: async ({
        artifacts,
        artifactType = 'agent',
      }: {
        artifacts: Array<Record<string, any>>;
        artifactType?: string;
      }) => {
        const resp = await requestDatalayer({
          url: `${configuration.libraryUrl}/api/library/v1/artifacts/sync`,
          method: 'PUT',
          body: { artifact_type: artifactType, artifacts },
          // One toast, not two: the caller says which artifact failed and
          // why, so the generic report underneath is a duplicate.
          notifyOnError: false,
        });
        if (!resp.success) {
          throw new Error(
            resp.message || 'Failed to synchronize the catalogue',
          );
        }
        return resp;
      },
      onSuccess: () => {
        invalidateEverywhere(queryClient, queryKeys.items.all());
      },
    });
  };

  /**
   * Publish an artifact in the library: choose its image, then make it
   * public.
   *
   * The one place that publishes, rather than a `ToggleSwitch` in each
   * table and editor with its own copy of the mutation and its own idea of
   * what to roll back; publishing is an act with consequences a switch cannot
   * express — a picture to choose, a public page that appears, a search it
   * enters.
   *
   * The artifact is made public first, then the image is set; if the image
   * will not take, the artifact is withdrawn again, so nothing stays published
   * showing the wrong picture.
   */
  const usePublishArtifact = () => {
    const setImage = useSetItemImage();
    return useMutation({
      mutationFn: async ({
        itemId,
        image,
        tags,
        description,
        video,
      }: {
        itemId: string;
        image?: {
          kind: 'capture' | 'box' | 'icon';
          ref?: string;
          data?: string;
        };
        /**
         * Publish a deck *as a video*: the video saved with it in its space
         * becomes the published deck's video — its page plays it and its
         * shared link announces it (`og:video`). The library copies it in
         * the same request that publishes, and refuses before publishing a
         * deck that has none.
         */
        video?: boolean;
        /**
         * The publisher's own words for their work, which is what somebody
         * else will search for.
         *
         * Sent with the visibility rather than in a write of their own: the
         * service writes them onto the artifact in the same operation that
         * makes it public, so publishing still costs what it cost. Omitted
         * entirely, they are left as they were — which is what withdrawing
         * wants, and what an older caller gets.
         */
        tags?: string[];
        /**
         * What the artifact says about itself, in the publisher's words.
         *
         * Sent with the visibility for the same reason the tags are: the
         * service writes it onto the artifact in the operation that makes it
         * public. Omitted entirely, it is left as it was.
         */
        description?: string;
      }) => {
        /*
         * Publish first, then dress it.
         *
         * The image cannot be set first: the library indexes public
         * artifacts, so a private one has no projection, and setting an
         * image on it answers "The artifact is not found".
         *
         * The artifact goes public, which is what creates the projection;
         * if the picture then will not take,
         * it is withdrawn again and the message still tells the truth.
         */
        const resp = await requestDatalayer({
          url: `${configuration.libraryUrl}/api/library/v1/items/${encodeURIComponent(itemId)}/public`,
          method: 'PATCH',
          body: {
            is_public: true,
            // Absent, not null: the service reads "leave it alone" from a
            // missing key, and a caller that does not know an artifact's
            // words must not be able to clear them by omission.
            ...(tags === undefined ? {} : { tags }),
            ...(description === undefined ? {} : { description }),
            ...(video ? { video: true } : {}),
          },
        });
        if (!resp.success) {
          throw new Error(resp.message || 'Failed to publish the artifact');
        }
        if (image) {
          try {
            await setImage.mutateAsync({ itemId, ...image });
          } catch (error) {
            // Back to private, so the artifact is never left public wearing
            // the drawing the publisher did not choose.
            try {
              await requestDatalayer({
                url: `${configuration.libraryUrl}/api/library/v1/items/${encodeURIComponent(itemId)}/public`,
                method: 'PATCH',
                body: { is_public: false },
              });
            } catch {
              // The withdrawal failed too; the error below is still the one
              // worth showing, and it is the more actionable of the two.
            }
            throw new Error(
              `The image could not be set, so the artifact stays private: ${
                (error as Error)?.message || 'unknown error'
              }`,
              { cause: error },
            );
          }
        }
        return resp;
      },
      onSuccess: invalidateArtifactVisibility,
    });
  };

  /**
   * Withdraw an artifact from the library. Its orbits are kept: publishing it
   * again brings them back.
   */
  /**
   * Rename a published artifact, or change what it says about itself.
   *
   * The words belong to the artifact rather than to the library — the
   * library holds a projection of them — so the library service writes the
   * artifact's own source and that write carries the change into the index.
   * Which is why this is one request and not two.
   *
   * Every field is optional and every one means "leave it alone" when
   * omitted, so a caller may change one without knowing the others.
   */
  const useUpdateArtifactDetails = () => {
    return useMutation({
      mutationFn: async ({
        itemId,
        name,
        description,
        tags,
      }: {
        itemId: string;
        name?: string;
        description?: string;
        tags?: string[];
      }) => {
        const resp = await requestDatalayer({
          url: `${configuration.libraryUrl}/api/library/v1/items/${encodeURIComponent(itemId)}`,
          method: 'PATCH',
          body: {
            ...(name === undefined ? {} : { name }),
            ...(description === undefined ? {} : { description }),
            ...(tags === undefined ? {} : { tags }),
          },
        });
        if (!resp.success) {
          throw new Error(resp.message || 'Failed to update the artifact');
        }
        return resp;
      },
      // The same fan-out publishing uses: a rename changes the card in every
      // listing, the editor's own copy, and the artifact's public page.
      onSuccess: invalidateArtifactVisibility,
    });
  };

  const useUnpublishArtifact = () => {
    return useMutation({
      mutationFn: async (itemId: string) => {
        const resp = await requestDatalayer({
          url: `${configuration.libraryUrl}/api/library/v1/items/${encodeURIComponent(itemId)}/public`,
          method: 'PATCH',
          body: { is_public: false },
        });
        if (!resp.success) {
          throw new Error(resp.message || 'Failed to withdraw the artifact');
        }
        return resp;
      },
      onSuccess: invalidateArtifactVisibility,
    });
  };

  // ============================================================================
  // Social Media Integrations
  // ============================================================================

  /**
   * Get GitHub profile from access token
   */
  const useGetGitHubProfile = () => {
    return useMutation({
      mutationFn: async (accessToken: string) => {
        const response = await fetch('https://api.github.com/user', {
          method: 'GET',
          headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${accessToken}`,
            'X-GitHub-Api-Version': '2022-11-28',
          },
        });
        return response.json();
      },
    });
  };

  /**
   * Get Google profile from access token
   */
  const useGetGoogleProfile = () => {
    return useMutation({
      mutationFn: async (accessToken: string) => {
        const response = await fetch(
          'https://openidconnect.googleapis.com/v1/userinfo',
          {
            method: 'GET',
            headers: {
              Accept: 'application/json',
              Authorization: `Bearer ${accessToken}`,
            },
          },
        );
        return response.json();
      },
    });
  };

  /**
   * Unlink a provider (github, google, linkedin, x) from the signed-in
   * account; IAM deletes the link and the tokens it holds for it.
   *
   * IAM's refusal (409: the provider is the account's only way to sign in)
   * is the error's message, for the page to show: nothing is toasted. On
   * success the signed-in user is read again, so the settings pages and the
   * header's provider icons follow its linked providers.
   */
  const useUnlinkIAMProvider = () => {
    const iamStore = useIAMStore();
    return useMutation({
      mutationFn: async (provider: IIAMProviderName) =>
        unlinkIAMProvider(
          requestDatalayer,
          configuration.iamUrl,
          provider,
          async () => {
            queryClient.invalidateQueries({ queryKey: queryKeys.auth.me() });
            await iamStore.refreshUser();
          },
        ),
    });
  };

  /**
   * Get the server-connected LinkedIn profile.
   *
   * IAM answers 404 when no LinkedIn posting account is connected: a state
   * the caller shows (a link button), never an error toast. The resolved
   * response then carries `success: false`, `status` and `message`.
   */
  const useGetLinkedinProfile = () => {
    return useMutation({
      mutationFn: async () => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/social/linkedin/profile`,
          method: 'GET',
          notifyOnError: false,
        });
      },
    });
  };

  /** Publish a LinkedIn text post through the server-held connection. */
  const usePostLinkedinShare = () => {
    return useMutation({
      mutationFn: async ({ postText }: { postText: string }) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/social/linkedin/posts`,
          method: 'POST',
          body: { commentary: postText },
        });
      },
    });
  };

  /** Publish a LinkedIn post, optionally with one uploaded image. */
  const usePostLinkedinShareWithUpload = () => {
    return useMutation({
      mutationFn: async ({
        postText,
        uploadObject,
      }: {
        postText: string;
        uploadObject?: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/social/linkedin/posts`,
          method: 'POST',
          body: {
            commentary: postText,
            image_data_url: uploadObject,
          },
        });
      },
    });
  };

  /** Connect-only AT Protocol account operations. */
  const useGetBlueskyConnection = () =>
    useMutation({
      mutationFn: async () =>
        requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/social/bluesky/profile`,
          method: 'GET',
          notifyOnError: false,
        }),
    });

  /**
   * Begin a Bluesky connection.
   *
   * `returnOrigin` is where the reader should come back to — their own origin,
   * so a connection begun on a developer's machine does not end on
   * production. IAM takes the origin only and builds the address itself, so
   * this cannot ask to be sent anywhere.
   */
  const useConnectBluesky = () =>
    useMutation({
      mutationFn: async (
        asked: string | { identifier: string; returnOrigin?: string },
      ) => {
        const { identifier, returnOrigin } =
          typeof asked === 'string'
            ? { identifier: asked, returnOrigin: undefined }
            : asked;
        return requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/social/bluesky/connect`,
          method: 'POST',
          body: returnOrigin
            ? { identifier, return_origin: returnOrigin }
            : { identifier },
        });
      },
    });

  const useDisconnectBluesky = () =>
    useMutation({
      mutationFn: async () =>
        requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/social/bluesky/connection`,
          method: 'DELETE',
        }),
    });

  /**
   * The X connection, as IAM reports it: whether X is configured on this
   * deployment, whether the caller connected it, and the account (no token).
   */
  const useXConnection = (enabled = true) =>
    useQuery({
      queryKey: ['iam', 'social', 'x', 'status'],
      queryFn: async () =>
        requestDatalayer<{
          configured: boolean;
          connected: boolean;
          account?: {
            id: string;
            username: string;
            name: string;
            profile_image_url: string;
            url: string;
          } | null;
        }>({
          url: `${configuration.iamUrl}/api/iam/v1/social/x/status`,
          method: 'GET',
          notifyOnError: false,
        }),
      ...DEFAULT_QUERY_OPTIONS,
      enabled: Boolean(configuration.iamUrl) && enabled,
    });

  /**
   * Begin connecting X. Answers the start link to open at top level;
   * `returnOrigin` is where to come back to (an origin only: IAM builds the
   * path, so this cannot ask to be sent anywhere).
   */
  const useConnectX = () =>
    useMutation({
      mutationFn: async (returnOrigin?: string) =>
        requestDatalayer<{ authorization_url: string }>({
          url: `${configuration.iamUrl}/api/iam/v1/social/x/connect`,
          method: 'POST',
          body: returnOrigin ? { return_origin: returnOrigin } : {},
        }),
    });

  const useDisconnectX = () =>
    useMutation({
      mutationFn: async () =>
        requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/social/x/connection`,
          method: 'DELETE',
        }),
      onSuccess: () =>
        queryClient.invalidateQueries({ queryKey: ['iam', 'social', 'x'] }),
    });

  // ============================================================================
  // Waiting List & Growth
  // ============================================================================

  /**
   * Register to waiting list
   */
  const useRegisterToWaitingList = () => {
    return useMutation({
      mutationFn: async ({
        firstName,
        lastName,
        email,
        affiliation,
      }: {
        firstName: string;
        lastName: string;
        email: string;
        affiliation?: string;
      }) => {
        return requestDatalayer({
          url: `${configuration.growthUrl}/api/growth/v1/waitinglist/register`,
          method: 'POST',
          body: {
            firstName,
            lastName,
            email,
            affiliation: affiliation || '',
          },
        });
      },
    });
  };

  /**
   * Get growth KPIs
   */
  const useGrowthKPI = (
    options?: Omit<UseQueryOptions<unknown>, 'queryKey' | 'queryFn'>,
  ) => {
    return useQuery({
      queryKey: ['growth', 'kpi'],
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.growthUrl}/api/growth/v1/kpis`,
          method: 'GET',
        });
        return resp;
      },
      ...options,
    });
  };

  /**
   * Get growth contacts KPIs.
   */
  const useGrowthContactsKPI = (
    options?: Omit<UseQueryOptions<unknown>, 'queryKey' | 'queryFn'>,
  ) => {
    return useQuery({
      queryKey: ['growth', 'contacts-kpi'],
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.growthUrl}/api/growth/v1/kpis/contacts`,
          method: 'GET',
        });
        return resp;
      },
      ...options,
    });
  };

  // ============================================================================
  // Refresh Operations & Additional Methods
  // ============================================================================

  /**
   * Refresh a specific user space
   * @param userId - User ID
   * @param spaceId - Space ID
   * @param options - Mutation options
   */
  const useRefreshUserSpace = (
    options?: UseMutationOptions<
      unknown,
      Error,
      { userId: string; spaceId: string }
    >,
  ) => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async ({
        userId,
        spaceId,
      }: {
        userId: string;
        spaceId: string;
      }) => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/${spaceId}/users/${userId}`,
          method: 'GET',
        });
        return resp;
      },
      onSuccess: (data, variables) => {
        // Invalidate user spaces queries
        queryClient.invalidateQueries({
          queryKey: queryKeys.spaces.userSpaces(),
        });
        queryClient.invalidateQueries({
          queryKey: queryKeys.spaces.detail(variables.spaceId),
        });
      },
      ...options,
    });
  };

  /**
   * Refresh a specific course
   * @param options - Mutation options
   */
  const useRefreshCourse = (
    options?: UseMutationOptions<unknown, Error, string>,
  ) => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async (courseId: string) => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/courses/${courseId}`,
          method: 'GET',
        });
        return resp;
      },
      onSuccess: (data, courseId) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.courses.detail(courseId),
        });
      },
      ...options,
    });
  };

  /**
   * Refresh instructor courses list
   * @param options - Mutation options
   */
  const useRefreshInstructorCourses = (
    options?: UseMutationOptions<unknown, Error, void>,
  ) => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/instructors/${user?.id}/courses`,
          method: 'GET',
        });
        return resp;
      },
      onSuccess: () => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.courses.instructor(user?.id ?? ''),
        });
      },
      ...options,
    });
  };

  /**
   * Refresh course enrollments
   * @param options - Mutation options
   */
  const useRefreshCoursesEnrollments = (
    options?: UseMutationOptions<unknown, Error, void>,
  ) => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/courses/enrollments/me`,
          method: 'GET',
        });
        return resp;
      },
      onSuccess: () => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.courses.enrollments(),
        });
      },
      ...options,
    });
  };

  /**
   * Refresh student data
   * @param options - Mutation options
   */
  const useRefreshStudent = (
    options?: UseMutationOptions<
      unknown,
      Error,
      { courseId: string; studentHandle: string }
    >,
  ) => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async ({
        courseId,
        studentHandle,
      }: {
        courseId: string;
        studentHandle: string;
      }) => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/courses/${courseId}/enrollments/students/${studentHandle}`,
          method: 'GET',
        });
        return resp;
      },
      onSuccess: (data, variables) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.courses.student(
            variables.courseId,
            variables.studentHandle,
          ),
        });
      },
      ...options,
    });
  };

  /**
   * Refresh a specific notebook
   * @param options - Mutation options
   */
  const useRefreshNotebook = (
    options?: UseMutationOptions<unknown, Error, string>,
  ) => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async (notebookId: string) => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/notebooks/${notebookId}`,
          method: 'GET',
        });
        return resp;
      },
      onSuccess: (data, notebookId) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.notebooks.detail(notebookId),
        });
      },
      ...options,
    });
  };

  /**
   * Refresh space notebooks
   * @param options - Mutation options
   */
  const useRefreshSpaceNotebooks = (
    options?: UseMutationOptions<unknown, Error, string>,
  ) => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async (spaceId: string) => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/${spaceId}/items/types/notebook`,
          method: 'GET',
        });
        return resp;
      },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      onSuccess: (data: any, spaceId) => {
        // Set the notebooks data directly into cache
        if (data.success && data.items) {
          const notebooks = data.items.map((n: unknown) => {
            const notebook = toNotebook(n);
            queryClient.setQueryData(
              queryKeys.notebooks.detail(notebook.id),
              notebook,
            );
            return notebook;
          });
          queryClient.setQueryData(
            queryKeys.notebooks.bySpace(spaceId),
            notebooks,
          );
        }
        queryClient.invalidateQueries({
          queryKey: queryKeys.notebooks.bySpace(spaceId),
        });
      },
      ...options,
    });
  };

  /**
   * Refresh a specific document
   * @param options - Mutation options
   */
  const useRefreshDocument = (
    options?: UseMutationOptions<unknown, Error, string>,
  ) => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async (documentId: string) => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/lexicals/${documentId}`,
          method: 'GET',
        });
        return resp;
      },
      onSuccess: (data, documentId) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.documents.detail(documentId),
        });
      },
      ...options,
    });
  };

  /**
   * Refresh space documents
   * @param options - Mutation options
   */
  const useRefreshSpaceDocuments = (
    options?: UseMutationOptions<unknown, Error, string>,
  ) => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async (spaceId: string) => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/${spaceId}/items/types/document`,
          method: 'GET',
        });
        return resp;
      },
      onSuccess: (data, spaceId) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.documents.bySpace(spaceId),
        });
      },
      ...options,
    });
  };

  /**
   * Refresh a specific cell
   * @param options - Mutation options
   */
  const useRefreshCell = (
    options?: UseMutationOptions<unknown, Error, string>,
  ) => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async (cellId: string) => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/items/${cellId}`,
          method: 'GET',
        });
        return resp;
      },
      onSuccess: (data, cellId) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.cells.detail(cellId),
        });
      },
      ...options,
    });
  };

  /**
   * Refresh space cells
   * @param options - Mutation options
   */
  const useRefreshSpaceCells = (
    options?: UseMutationOptions<unknown, Error, string>,
  ) => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async (spaceId: string) => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/${spaceId}/items/types/cell`,
          method: 'GET',
        });
        return resp;
      },
      onSuccess: (data, spaceId) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.cells.bySpace(spaceId),
        });
      },
      ...options,
    });
  };

  /**
   * Refresh schools list
   * @param options - Mutation options
   */
  const useRefreshSchools = (
    options?: UseMutationOptions<unknown, Error, void>,
  ) => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.iamUrl}/api/iam/v1/organizations/schools`,
          method: 'GET',
        });
        return resp;
      },
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: queryKeys.schools.all() });
      },
      ...options,
    });
  };

  /**
   * Get the current user's own public items (publications).
   * @param options - Query options
   */
  const usePublications = (options?: UseQueryOptions<unknown, Error>) => {
    return useQuery({
      queryKey: [...queryKeys.items.all(), 'publications'] as const,
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.libraryUrl}/api/library/v1/publications`,
          method: 'GET',
        });
        return {
          ...resp,
          items: (resp.items || [])
            .map((item: any) => toItem(item))
            .filter(Boolean),
        };
      },
      ...options,
    });
  };

  /**
   * Refresh space items
   * @param options - Mutation options
   */
  const useRefreshSpaceItems = (
    options?: UseMutationOptions<unknown, Error, string>,
  ) => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async (spaceId: string) => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/${spaceId}/items`,
          method: 'GET',
        });
        return resp;
      },
      onSuccess: (data, spaceId) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.items.bySpace(spaceId),
        });
      },
      ...options,
    });
  };

  /**
   * Clear cached organizations (mutation)
   * @param options - Mutation options
   */
  const useClearCachedOrganizations = (
    options?: UseMutationOptions<void, Error, void>,
  ) => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async () => {
        // No API call, just clear cache
        return;
      },
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: ['organizations'] });
      },
      ...options,
    });
  };

  /**
   * Clear cached teams (mutation)
   * @param options - Mutation options
   */
  const useClearCachedTeams = (
    options?: UseMutationOptions<void, Error, void>,
  ) => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async () => {
        // No API call, just clear cache
        return;
      },
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: ['teams'] });
      },
      ...options,
    });
  };

  // ============================================================================
  // Additional Refresh Operations
  // ============================================================================

  /**
   * Refresh a specific environment
   * @param options - Mutation options
   */
  const useRefreshEnvironment = (
    options?: UseMutationOptions<unknown, Error, string>,
  ) => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async (environmentId: string) => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/items/${environmentId}`,
          method: 'GET',
        });
        return resp;
      },
      onSuccess: (data, environmentId) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.environments.detail(environmentId),
        });
      },
      ...options,
    });
  };

  /**
   * Refresh space environments
   * @param options - Mutation options
   */
  const useRefreshSpaceEnvironments = (
    options?: UseMutationOptions<unknown, Error, string>,
  ) => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async (spaceId: string) => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/${spaceId}/items/types/environment`,
          method: 'GET',
        });
        return resp;
      },
      onSuccess: (data, spaceId) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.environments.bySpace(spaceId),
        });
      },
      ...options,
    });
  };

  /**
   * Refresh a specific lesson
   * @param options - Mutation options
   */
  const useRefreshLesson = (
    options?: UseMutationOptions<unknown, Error, string>,
  ) => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async (lessonId: string) => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/lessons/${lessonId}`,
          method: 'GET',
        });
        return resp;
      },
      onSuccess: (data, lessonId) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.lessons.detail(lessonId),
        });
      },
      ...options,
    });
  };

  /**
   * Refresh space lessons
   * @param options - Mutation options
   */
  const useRefreshSpaceLessons = (
    options?: UseMutationOptions<unknown, Error, string>,
  ) => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async (spaceId: string) => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/${spaceId}/items/types/lesson`,
          method: 'GET',
        });
        return resp;
      },
      onSuccess: (data, spaceId) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.lessons.bySpace(spaceId),
        });
      },
      ...options,
    });
  };

  /**
   * Refresh a specific exercise
   * @param options - Mutation options
   */
  const useRefreshExercise = (
    options?: UseMutationOptions<unknown, Error, string>,
  ) => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async (exerciseId: string) => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/items/${exerciseId}`,
          method: 'GET',
        });
        return resp;
      },
      onSuccess: (data, exerciseId) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.exercises.detail(exerciseId),
        });
      },
      ...options,
    });
  };

  /**
   * Refresh space exercises
   * @param options - Mutation options
   */
  const useRefreshSpaceExercises = (
    options?: UseMutationOptions<unknown, Error, string>,
  ) => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async (spaceId: string) => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/${spaceId}/items/types/exercise`,
          method: 'GET',
        });
        return resp;
      },
      onSuccess: (data, spaceId) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.exercises.bySpace(spaceId),
        });
      },
      ...options,
    });
  };

  /**
   * Refresh a specific assignment
   * @param options - Mutation options
   */
  const useRefreshAssignment = (
    options?: UseMutationOptions<unknown, Error, string>,
  ) => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async (assignmentId: string) => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/assignments/${assignmentId}`,
          method: 'GET',
        });
        return resp;
      },
      onSuccess: (data, assignmentId) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.assignments.detail(assignmentId),
        });
      },
      ...options,
    });
  };

  /**
   * Refresh assignment for a specific student
   * @param options - Mutation options
   */
  const useRefreshAssignmentForStudent = (
    options?: UseMutationOptions<
      unknown,
      Error,
      { courseId: string; userId: string; assignmentId: string }
    >,
  ) => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async ({
        courseId,
        userId,
        assignmentId,
      }: {
        courseId: string;
        userId: string;
        assignmentId: string;
      }) => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/assignments/${assignmentId}/courses/${courseId}/students/${userId}`,
          method: 'GET',
        });
        return resp;
      },
      onSuccess: (data, variables) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.assignments.forStudent(
            variables.assignmentId,
            variables.courseId,
            variables.userId,
          ),
        });
      },
      ...options,
    });
  };

  /**
   * Refresh space assignments
   * @param options - Mutation options
   */
  const useRefreshSpaceAssignments = (
    options?: UseMutationOptions<unknown, Error, string>,
  ) => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async (spaceId: string) => {
        const resp = await requestDatalayer({
          url: `${configuration.spacerUrl}/api/spacer/v1/spaces/${spaceId}/items/types/assignment`,
          method: 'GET',
        });
        return resp;
      },
      onSuccess: (data, spaceId) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.assignments.bySpace(spaceId),
        });
      },
      ...options,
    });
  };

  /**
   * Clear cached items (mutation)
   * @param options - Mutation options
   */
  const useClearCachedItems = (
    options?: UseMutationOptions<void, Error, void>,
  ) => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async () => {
        // No API call, just clear cache
        return;
      },
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: ['items'] });
      },
      ...options,
    });
  };

  /**
   * Clear cached public items (mutation)
   * @param options - Mutation options
   */
  const useClearCachedPublicItems = (
    options?: UseMutationOptions<void, Error, void>,
  ) => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async () => {
        // No API call, just clear cache
        return;
      },
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: queryKeys.items.public() });
        queryClient.invalidateQueries({
          queryKey: [...queryKeys.items.all(), 'publications'] as const,
        });
      },
      ...options,
    });
  };

  // ============================================================================
  // Invites, Contacts, Inbounds, Outbounds
  // ============================================================================

  /**
   * Request an invite (mutation)
   * @param options - Mutation options
   */
  const useRequestInvite = (
    options?: UseMutationOptions<
      unknown,
      Error,
      {
        firstName: string;
        lastName: string;
        email: string;
        socialUrl: string;
      }
    >,
  ) => {
    return useMutation({
      mutationFn: async ({
        firstName,
        lastName,
        email,
        socialUrl,
      }: {
        firstName: string;
        lastName: string;
        email: string;
        socialUrl: string;
      }) => {
        const resp = await requestDatalayer({
          url: `${configuration.growthUrl}/api/growth/v1/invites/request`,
          method: 'POST',
          body: {
            first_name: firstName,
            last_name: lastName,
            email: email,
            social_url: socialUrl,
          },
        });
        return resp;
      },
      ...options,
    });
  };

  /**
   * Send an invite (mutation)
   * @param options - Mutation options
   */
  const useSendInvite = (
    options?: UseMutationOptions<
      unknown,
      Error,
      {
        email: string;
        firstName: string;
        lastName: string;
        message: string;
        brand: string;
      }
    >,
  ) => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async ({
        email,
        firstName,
        lastName,
        message,
        brand,
      }: {
        email: string;
        firstName: string;
        lastName: string;
        message: string;
        brand: string;
      }) => {
        const resp = await requestDatalayer({
          url: `${configuration.growthUrl}/api/growth/v1/invites`,
          method: 'POST',
          body: {
            email,
            firstName,
            lastName,
            message,
            brand,
          },
        });
        return resp;
      },
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: ['invites'] });
      },
      ...options,
    });
  };

  /**
   * Refresh a specific invite by token
   * @param options - Mutation options
   */
  const useRefreshInvite = (
    options?: UseMutationOptions<unknown, Error, string>,
  ) => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async (token: string) => {
        const resp = await requestDatalayer({
          url: `${configuration.growthUrl}/api/growth/v1/invites/tokens/${token}`,
          method: 'GET',
        });
        return resp;
      },
      onSuccess: (data, token) => {
        queryClient.invalidateQueries({ queryKey: ['invites', token] });
      },
      ...options,
    });
  };

  /**
   * Refresh invites for a user
   * @param options - Mutation options
   */
  const useRefreshInvites = (
    options?: UseMutationOptions<unknown, Error, string>,
  ) => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async (accountId: string) => {
        const resp = await requestDatalayer({
          url: `${configuration.growthUrl}/api/growth/v1/invites/users/${accountId}`,
          method: 'GET',
        });
        return resp;
      },
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: ['invites'] });
      },
      ...options,
    });
  };

  /**
   * Clear cached invites (mutation)
   * @param options - Mutation options
   */
  const useClearCachedInvites = (
    options?: UseMutationOptions<void, Error, void>,
  ) => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async () => {
        // No API call, just clear cache
        return;
      },
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: ['invites'] });
      },
      ...options,
    });
  };

  /**
   * Refresh a specific contact
   * @param options - Mutation options
   */
  const useRefreshContact = (
    options?: UseMutationOptions<unknown, Error, string>,
  ) => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async (contactId: string) => {
        const resp = await requestDatalayer({
          url: `${configuration.growthUrl}/api/growth/v1/contacts/${contactId}`,
          method: 'GET',
        });
        return resp;
      },
      onSuccess: (data, contactId) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.contacts.detail(contactId),
        });
      },
      ...options,
    });
  };

  /**
   * Get inbound by ID (query hook)
   * @param id - Inbound ID
   * @param options - Query options
   */
  const useInbound = (
    id: string,
    options?: UseQueryOptions<unknown, Error>,
  ) => {
    return useQuery({
      queryKey: ['inbounds', id],
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.inboundsUrl}/api/inbounds/v1/inbounds/${id}`,
          method: 'GET',
        });
        return resp;
      },
      ...options,
    });
  };

  /**
   * Get inbound by handle (query hook)
   * @param handle - Inbound handle
   * @param options - Query options
   */
  const useInboundByHandle = (
    handle: string,
    options?: UseQueryOptions<unknown, Error>,
  ) => {
    return useQuery({
      queryKey: ['inbounds', 'handle', handle],
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.inboundsUrl}/api/inbounds/v1/inbounds/handles/${handle}`,
          method: 'GET',
        });
        return resp;
      },
      ...options,
    });
  };

  /**
   * Refresh inbound data
   * @param options - Mutation options
   */
  const useRefreshInbound = (
    options?: UseMutationOptions<unknown, Error, string>,
  ) => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async (userId: string) => {
        const resp = await requestDatalayer({
          url: `${configuration.inboundsUrl}/api/inbounds/v1/inbounds/${userId}`,
          method: 'GET',
        });
        return resp;
      },
      onSuccess: (data, userId) => {
        queryClient.invalidateQueries({ queryKey: ['inbounds', userId] });
        queryClient.invalidateQueries({ queryKey: ['inbounds', 'list'] });
      },
      ...options,
    });
  };

  /**
   * Refresh outbound data
   * @param options - Mutation options
   */
  const useRefreshOutbound = (
    options?: UseMutationOptions<unknown, Error, string>,
  ) => {
    const queryClient = useQueryClient();

    return useMutation({
      mutationFn: async (outboundId: string) => {
        const resp = await requestDatalayer({
          url: `${configuration.growthUrl}/api/growth/v1/outbounds/${outboundId}`,
          method: 'GET',
        });
        return resp;
      },
      onSuccess: (data, outboundId) => {
        queryClient.invalidateQueries({ queryKey: ['outbounds', outboundId] });
        queryClient.invalidateQueries({ queryKey: ['outbounds', 'list'] });
      },
      ...options,
    });
  };

  // ============================================================================
  // Ray (Runtimes) Hooks
  // ============================================================================

  const useRayClusters = () => {
    return useQuery({
      queryKey: queryKeys.ray.clusters(),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.runtimesUrl}/api/runtimes/v1/ray/clusters`,
          method: 'GET',
        });
        if (!resp.success) {
          throw new Error(resp.message || 'Failed to fetch Ray clusters');
        }
        return {
          clusters: asArray(resp.clusters),
          namespaces: asArray(resp.namespaces)
            .map(value => String(value))
            .filter(Boolean),
        };
      },
      ...DEFAULT_QUERY_OPTIONS,
      refetchOnMount: true,
      enabled: Boolean(configuration.runtimesUrl),
    });
  };

  const useRayCluster = (namespace = 'default', clusterName = '') => {
    return useQuery({
      queryKey: queryKeys.ray.cluster(namespace, clusterName),
      queryFn: async () => {
        const resp = await requestDatalayer({
          url: `${configuration.runtimesUrl}/api/runtimes/v1/ray/clusters/${encodeURIComponent(clusterName)}?namespace=${encodeURIComponent(namespace)}`,
          method: 'GET',
        });
        if (!resp.success) {
          throw new Error(resp.message || 'Failed to fetch Ray cluster');
        }
        return resp.cluster || null;
      },
      ...DEFAULT_QUERY_OPTIONS,
      enabled:
        Boolean(configuration.runtimesUrl) &&
        Boolean(namespace) &&
        Boolean(clusterName),
    });
  };

  const useCreateRayCluster = () => {
    return useMutation({
      mutationFn: async (payload: Record<string, unknown>) => {
        const resp = await requestDatalayer({
          url: `${configuration.runtimesUrl}/api/runtimes/v1/ray/clusters`,
          method: 'POST',
          body: payload,
        });
        if (resp?.success === false) {
          throw new Error(
            resp?.message || resp?.reason || 'Failed to create Ray cluster',
          );
        }
        return resp;
      },
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: queryKeys.ray.all() });
      },
    });
  };

  const useDeleteRayCluster = (namespace = 'default') => {
    return useMutation({
      mutationFn: async (clusterName: string) => {
        return requestDatalayer({
          url: `${configuration.runtimesUrl}/api/runtimes/v1/ray/clusters/${encodeURIComponent(clusterName)}?namespace=${encodeURIComponent(namespace)}`,
          method: 'DELETE',
        });
      },
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: queryKeys.ray.all() });
      },
    });
  };

  const useRayJobs = (namespace = 'default', clusterName?: string) => {
    return useQuery({
      queryKey: queryKeys.ray.jobs(namespace, clusterName),
      queryFn: async () => {
        const params = new URLSearchParams();
        params.set('namespace', namespace);
        if (clusterName) {
          params.set('cluster_name', clusterName);
        }
        const resp = await requestDatalayer({
          url: `${configuration.runtimesUrl}/api/runtimes/v1/ray/jobs?${params.toString()}`,
          method: 'GET',
        });
        if (!resp.success) {
          throw new Error(resp.message || 'Failed to fetch Ray jobs');
        }
        return asArray(resp.jobs);
      },
      ...DEFAULT_QUERY_OPTIONS,
      enabled: Boolean(configuration.runtimesUrl),
    });
  };

  const useSubmitRayJob = (clusterName: string) => {
    return useMutation({
      mutationFn: async (payload: Record<string, unknown>) => {
        return requestDatalayer({
          url: `${configuration.runtimesUrl}/api/runtimes/v1/ray/clusters/${encodeURIComponent(clusterName)}/jobs`,
          method: 'POST',
          body: payload,
        });
      },
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: queryKeys.ray.all() });
      },
    });
  };

  const useDeleteRayJob = (namespace = 'default') => {
    return useMutation({
      mutationFn: async (jobName: string) => {
        return requestDatalayer({
          url: `${configuration.runtimesUrl}/api/runtimes/v1/ray/jobs/${encodeURIComponent(jobName)}?namespace=${encodeURIComponent(namespace)}`,
          method: 'DELETE',
        });
      },
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: queryKeys.ray.all() });
      },
    });
  };

  const useRayJobLogs = (
    jobName: string,
    namespace = 'default',
    tailLines = 200,
    enabled = true,
  ) => {
    return useQuery({
      queryKey: queryKeys.ray.logs(namespace, jobName),
      queryFn: async () => {
        const params = new URLSearchParams();
        params.set('namespace', namespace);
        params.set('tail_lines', String(tailLines));
        const resp = await requestDatalayer({
          url: `${configuration.runtimesUrl}/api/runtimes/v1/ray/jobs/${encodeURIComponent(jobName)}/logs?${params.toString()}`,
          method: 'GET',
          // Logs naturally 404 once a job is deleted; never surface a toast.
          notifyOnError: false,
        });
        if (!resp.success) {
          throw new Error(resp.message || 'Failed to fetch Ray job logs');
        }
        return {
          logs: String(resp.logs || ''),
          status: String(resp.status || ''),
        };
      },
      ...DEFAULT_QUERY_OPTIONS,
      enabled:
        Boolean(configuration.runtimesUrl) && Boolean(jobName) && enabled,
      refetchOnMount: 'always',
      refetchInterval: query => {
        const status = String(
          (query.state.data as { status?: string } | undefined)?.status || '',
        ).toLowerCase();
        const terminal = [
          'succeeded',
          'failed',
          'stopped',
          'completed',
        ].includes(status);
        return terminal ? false : 3000;
      },
    });
  };

  // ============================================================================
  // Return all methods grouped by category
  // ============================================================================

  return {
    // Authentication & Profile
    useLogin,
    useLogout,
    useMe,
    useUpdateMe,
    useWhoami,
    useChangePassword,
    useRequestEmailUpdate,
    useConfirmEmailUpdate,
    useRequestJoin,
    useRequestJoinToken,
    useJoinWithInvite,
    useConfirmJoinWithToken,
    useCreateTokenForPasswordChange,
    useCreateUrlForPasswordChange,
    useConfirmPasswordWithToken,
    useOAuth2AuthorizationURL,
    useOAuth2AuthorizationLinkURL,
    useGetGitHubProfile,
    useGetGoogleProfile,
    useGetLinkedinProfile,
    useUnlinkIAMProvider,
    usePostLinkedinShare,
    usePostLinkedinShareWithUpload,
    useGetBlueskyConnection,
    useConnectBluesky,
    useDisconnectBluesky,
    useXConnection,
    useConnectX,
    useDisconnectX,
    usePublishXShare,
    useUnpublishXShare,
    useXShares,
    usePublishLinkedInShare,
    useUnpublishLinkedInShare,
    useLinkedInShares,
    usePublishBlueskyShare,
    useUnpublishBlueskyShare,
    useBlueskyShares,
    useRegisterToWaitingList,

    // Users
    useUser,
    useUserByHandle,
    useUserPublicProfileByHandle,
    useSearchUsers,
    useUserRegistrations,
    useUsersByUids,
    useUpdateUserOnboarding,
    useUpdateUserSettings,
    useRefreshUser,
    useUserCredits,
    useUpdateUserCredits,
    useAssignRoleToUser,
    useUnassignRoleFromUser,
    useOrganizationAllocationOverview,
    useOrganizationAllocationHistory,
    useTeamAllocationOverview,
    useTeamAllocationHistory,
    useAllocateOrganizationCreditsToTeam,
    useAllocateTeamCreditsToMember,
    useRevokeOrganizationCreditsFromTeam,
    useRevokeTeamCreditsFromMember,
    useUpdateUserCreditsQuota,
    useUsages,
    useUsagesForUser,
    usePlatformUsages,

    // Organizations
    useOrganization,
    useOrganizationByHandle,
    useOrganizationPublicProfileByHandle,
    useUserOrganizations,
    useCreateOrganization,
    useUpdateOrganization,
    useAddMemberToOrganization,
    useRemoveMemberFromOrganization,
    useAddRoleToOrganizationMember,
    useRemoveRoleFromOrganizationMember,
    useRefreshOrganization,
    useRefreshUserOrganizations,
    useUserOrganizationById,
    useClearCachedOrganizations,

    // Teams
    useTeam,
    useTeamByHandle,
    useTeamsByOrganization,
    useCreateTeam,
    useUpdateTeam,
    useAddMemberToTeam,
    useRemoveMemberFromTeam,
    useAddRoleToTeamMember,
    useRemoveRoleFromTeamMember,
    useRefreshTeam,
    useRefreshTeams,
    useClearCachedTeams,

    // Schools
    useSchools,
    useRefreshSchools,

    // Spaces
    useSpace,
    useOrganizationSpace,
    useOrganizationSpaceByHandle,
    useOrganizationSpaces,
    useUserSpace,
    useUserSpaceByHandle,
    useUserSpaces,
    useSharedWithMe,
    useCreateSpace,
    useUpdateSpace,
    useDeleteSpace,
    useUpdateOrganizationSpace,
    useAddMemberToOrganizationSpace,
    useRemoveMemberFromOrganizationSpace,
    useMakeSpacePublic,
    useMakeSpacePrivate,
    useRefreshOrganizationSpace,
    useRefreshOrganizationSpaces,
    useRefreshUserSpaces,
    useRefreshUserSpace,
    useRefreshLayout,
    useExportSpace,

    // Courses
    useCourse,
    useUpdateCourse,
    useInstructorCourses,
    useCourseEnrollments,
    useEnrollStudentToCourse,
    useRemoveStudentFromCourse,
    useStudent,
    useStudents,
    useConfirmCourseItemCompletion,
    useSetCourseItems,
    useRefreshCourse,
    useRefreshInstructorCourses,
    useRefreshCoursesEnrollments,
    useRefreshStudent,

    // Notebooks
    useNotebook,
    useNotebooksBySpace,
    useCreateNotebook,
    useUpdateNotebook,
    useUpdateNotebookModel,
    useCloneNotebook,
    useRefreshNotebook,
    useRefreshSpaceNotebooks,

    // Decks
    useDeck,
    useDecksBySpace,
    useCreateDeck,
    useUpdateDeck,
    useUpdateDeckModel,
    useCloneDeck,
    useSavedDeckVideo,
    useSaveDeckVideo,
    useDeleteDeckVideo,

    // Boards
    useBoard,
    useBoardsBySpace,
    useCreateBoard,
    useUpdateBoard,
    useUpdateBoardModel,
    useCloneBoard,

    // Spreadsheets
    useSpreadsheet,
    useSpreadsheetsBySpace,
    useCreateSpreadsheet,
    useUpdateSpreadsheet,
    useUpdateSpreadsheetModel,
    useCloneSpreadsheet,

    // Documents
    useDocument,
    useDocumentsBySpace,
    useCreateDocument,
    useUpdateDocument,
    useUpdateDocumentModel,
    useCloneDocument,
    useRefreshDocument,
    useRefreshSpaceDocuments,

    // Cells
    useCell,
    useCellsBySpace,
    useUpdateCell,
    useCloneCell,
    useRefreshCell,
    useRefreshSpaceCells,

    // Environments
    useEnvironment,
    useEnvironmentsBySpace,
    useRefreshEnvironment,
    useRefreshSpaceEnvironments,

    // Lessons
    useLesson,
    useLessonsBySpace,
    useCloneLesson,
    useRefreshLesson,
    useRefreshSpaceLessons,

    // Exercises
    useExercise,
    useExercisesBySpace,
    useUpdateExercise,
    useCloneExercise,
    useUpdateExerciseScore,
    useRefreshExercise,
    useRefreshSpaceExercises,

    // Assignments
    useAssignment,
    useAssignmentsBySpace,
    useCloneAssignment,
    useAssignmentForStudent,
    useAssignmentStudentVersion,
    useGradeAssignmentForStudent,
    useResetAssignmentForStudent,
    useRefreshAssignment,
    useRefreshAssignmentForStudent,
    useRefreshSpaceAssignments,

    // Items (Generic)
    useDeleteItem,
    useSpaceItems,
    useSpaceDefaultItems,
    useMakeItemPublic,
    useMakeItemPrivate,
    useSearchPublicItems,
    useLibraryArtifacts,
    usePublications,

    // Library (search, orbits, featuring, images, reuse)
    useFeaturedItems,
    useAllFeaturedItems,
    usePublicItem,
    useAccountPublications,
    useMyOrbits,
    useAccountOrbits,
    useItemOrbiters,
    useItemDerivations,
    useOrbitItem,
    useUnorbitItem,
    useFeatureItem,
    useUnfeatureItem,
    useSetFeaturedRank,
    useSetItemImage,
    useResetItemImage,
    useSetItemVideo,
    useCountItemReuse,
    useSyncArtifactCatalogue,
    usePublishArtifact,
    useUnpublishArtifact,
    useUpdateArtifactDetails,
    useRefreshSpaceItems,
    useClearCachedPublicItems,
    useClearCachedItems,

    // Pages

    // Secrets
    useSecret,
    useSecrets,
    useCreateSecret,
    useUpdateSecret,
    useDeleteSecret,

    // Tokens
    useToken,
    useTokenValue,
    useTokens,
    useCreateToken,
    useUpdateToken,
    useDeleteToken,

    // Invites
    useInvite,
    useInvitesByUser,
    usePutInvite,
    useRequestInvite,
    useSendInvite,
    useRefreshInvite,
    useRefreshInvites,
    useClearCachedInvites,

    // Contacts
    useContact,
    useContactByHandle,
    useSearchContacts,
    useCreateContact,
    useUpdateContact,
    useDeleteContact,
    useAssignTagToContact,
    useUnassignTagFromContact,
    useSendInviteToContact,
    useEnrichContactEmail,
    useEnrichContactLinkedin,
    useSendLinkedinConnectionRequest,
    useLinkUserWithContact,
    useUnlinkUserFromContact,
    useRefreshContact,

    // Inbounds
    useInbounds,
    useInbound,
    useInboundByHandle,
    useRefreshInbound,

    // Outbounds
    useOutbound,
    useOutbounds,
    useDraftBulkEmailsOutbounds,
    useTryBulkEmailsOutbounds,
    useLaunchBulkEmailsOutbounds,
    useMarkOutboundLaunched,
    useSendOutboundEmailToUser,
    useDeleteOutbound,
    useSubscribeUserToOutbounds,
    useUnsubscribeUserFromOutbounds,
    useUnsubscribeContactFromOutbounds,
    useUnsubscribeInviteeFromOutbounds,
    useRefreshOutbound,

    // MFA
    useMFA,
    useStartMFAEnrolment,
    useConfirmMFAEnrolment,
    useUserSignIn,
    useRemoveMFA,
    useTurnOffUserMFA,
    useUnlinkUserProvider,

    // Checkout & Credits
    useCreateTopUpPaymentIntent,
    useCreateSubscriptionPaymentIntent,
    useCreateResumeSetupIntent,
    useSubscriptionStatus,
    useSubscriptionPlans,
    useEligibleSubscriptionAccounts,
    useSubscriptionAccountsDetails,
    useCancelSubscription,
    useResumeSubscription,
    useUserSubscription,
    useResetUserSubscription,
    useBurnCredit,
    useTopUpPrices,

    // Support & Growth
    useRequestPlatformSupport,
    useRequestPlatformSupport2,
    useUserSurveys,
    useGrowthKPI,
    useGrowthContactsKPI,

    // Ray (Runtimes)
    useRayClusters,
    useRayCluster,
    useCreateRayCluster,
    useDeleteRayCluster,
    useRayJobs,
    useSubmitRayJob,
    useDeleteRayJob,
    useRayJobLogs,

    // Query keys for manual operations
    queryKeys,

    // Upload
    notebookUploadLoading,
    notebookUploadProgress,
    resetNotebookUpload,
    documentUploadLoading,
    documentUploadProgress,
    resetDocumentUpload,
    deckUploadLoading,
    deckUploadProgress,
    resetDeckUpload,
    boardUploadLoading,
    boardUploadProgress,
    resetBoardUpload,
  };
};

export default useCache;
