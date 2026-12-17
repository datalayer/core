/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * Where the reader is, where they were, and where they left each shell.
 *
 * One store for navigation, in core, so every surface reads and writes the
 * same thing. It answers five questions:
 *
 * - **the shell** — Home, Agent Ready, Agent Studio, Agent Server, Seed
 *   Agents, Agent, Spaces, Agentify, Research, Admin or Benchmarks;
 * - **the page each shell was left on**, so switching shells returns the
 *   reader to their work rather than to a landing page;
 *   {@link useNavigate} records it on every navigation;
 * - **the tab** last chosen in each tabbed view;
 * - **the route asked for** before signing in, to resume afterwards;
 * - **the address before the documentation**, for its way back.
 *
 * **Where each is kept.** The shell rides in a cookie, so it is sent with
 * every request and a server render can read it. The shells' last pages and
 * the tabs are in `localStorage`, which a cookie should not carry. The
 * requested route and the documentation's origin are memory only, on
 * purpose: a reload must forget the route asked for before signing in.
 *
 * Every read and write goes through the storage in a `try`: a browser that
 * refuses its storage forgets, and never throws into a render.
 *
 * @module state/substates/NavigationState
 */

import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import { registerSessionState } from '../sessionEnd';

/**
 * The shells of the signed-in application.
 *
 * `overview` is *Home*, at `/home`: where a reader lands after signing in,
 * what the root opens, and the default for somebody who has not chosen. It
 * sums up the three products beside it: `ready` is *Agent Ready*, the audits
 * of a website's readiness for agents, at `/agent-ready`; `studio` is *Agent
 * Studio*; `server` is *Agent Server*, the business's agent and the ways it is
 * reached, at `/agent-server`, and what runs behind it: every address no
 * other shell claims is its own, the platform's pages at their own addresses
 * among them (the compute at `/compute`, MCP at `/mcp`, the monitoring at
 * `/agents/monitoring`, the telemetry at `/agents/telemetry`).
 *
 * `agents` is the seed agents, shown as *Seed Agents*, at `/seed-agents`: the
 * agents put in front of a person. Its pages are `/seed-agents` and what is
 * under it (`/seed-agents/integrations`), and the categories with their
 * agents at the public landing's addresses (`/agents/personal/shopper`).
 *
 * `apps` is the Agent shell: the agents built by spec, by drag and drop or in
 * Python, under the Agent sidebar. It opens at `/agents`; its pages are the
 * sidebar's (`/agents/<page>`, {@link AGENT_SHELL_PAGES}), a hosted agent at
 * `/agents/<slug>`, and the app pages under `/studio/…` that are not the
 * Studio shell's own.
 * `benchmarks` is the benchmarks, their runs, reports and investigations, and
 * the evals, under a sidebar of their own, at `/benchmarks`.
 *
 * `studio` is where scenes, battles and stages are composed, at `/studio`.
 * `spaces` is the spaces and what they hold; `agentify` is the
 * business cases; `research` is the research areas, each one a space of the
 * `datalayer-research` organization, at `/research`; `admin` is the
 * platform's administration.
 */
export type NavigationView =
  | 'overview'
  | 'ready'
  | 'server'
  | 'agents'
  | 'studio'
  | 'spaces'
  | 'agentify'
  | 'research'
  | 'admin'
  | 'apps'
  | 'benchmarks';

/** The shells, and where each one opens when it has not been visited. */
export const NAVIGATION_VIEW_HOMES: Record<NavigationView, string> = {
  overview: '/home',
  ready: '/agent-ready',
  server: '/agent-server',
  agents: '/seed-agents',
  studio: '/studio',
  spaces: '/spaces',
  agentify: '/agentify',
  research: '/research',
  admin: '/admin',
  apps: '/agents',
  benchmarks: '/benchmarks',
};

/** Well-known view identifiers for {@link NavigationState.tabsByView}. */
export const LIBRARY_VIEW = 'library';
export const AGENTS_VIEW = 'agents';
export const SETTINGS_VIEW = 'settings';
export const DATALAYER_VIEW = 'datalayer';
export const CONTENTS_VIEW = 'contents';
export const TUTOR_VIEW = 'tutor';

/** Where this store is kept. */
const STORAGE_KEY = 'datalayer-navigation';
const SHELL_COOKIE = 'datalayer-signed-in-view';

/** Days a remembered shell lives in the cookie. */
const COOKIE_MAX_AGE_DAYS = 365;

export type NavigationState = {
  /** The shell the reader last chose. */
  view: NavigationView;
  /** State which shell is being shown. */
  setView: (view: NavigationView) => void;
  /** Swap Agent Server and the business cases. */
  toggleView: () => void;
  /** The page each shell was last on. */
  lastRouteByView: Partial<Record<NavigationView, string>>;
  /**
   * Remember a page as the current shell's, or as another's when told.
   *
   * Called by {@link useNavigate} for every navigation, which is what makes
   * this the one place the answer comes from.
   */
  rememberRoute: (route: string, view?: NavigationView) => void;
  /** Where a shell was left, or where it opens when it never was. */
  routeForView: (view: NavigationView) => string;
  /** Last selected tab, by view identifier. */
  tabsByView: Record<string, string>;
  /** Keep the tab a view was left on. */
  setViewTab: (view: string, tab: string) => void;
  /** The tab a view was left on, if any. */
  getViewTab: (view: string) => string | undefined;
  /**
   * The route a signed-out reader asked for, to resume after signing in.
   *
   * Never persisted: a reload must land on the default route, and the OAuth
   * round trip carries its target in `post_auth_redirect` instead.
   */
  requestedRoute?: string;
  setRequestedRoute: (route: string) => void;
  clearRequestedRoute: () => void;
  /** The address the reader was on before the documentation. */
  docsOrigin?: string;
  setDocsOrigin: (origin: string) => void;
};

/** What is written down between visits. */
type Persisted = {
  view?: NavigationView;
  lastRouteByView?: Partial<Record<NavigationView, string>>;
  tabsByView?: Record<string, string>;
};

const isView = (value: unknown): value is NavigationView =>
  value === 'overview' ||
  value === 'ready' ||
  value === 'server' ||
  value === 'agents' ||
  value === 'studio' ||
  value === 'spaces' ||
  value === 'agentify' ||
  value === 'research' ||
  value === 'admin' ||
  value === 'apps' ||
  value === 'benchmarks';

function readCookie(name: string): string | undefined {
  if (typeof document === 'undefined') {
    return undefined;
  }
  const match = document.cookie
    .split('; ')
    .find(row => row.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : undefined;
}

function writeCookie(name: string, value: string): void {
  if (typeof document === 'undefined') {
    return;
  }
  const maxAge = COOKIE_MAX_AGE_DAYS * 24 * 60 * 60;
  document.cookie = `${name}=${encodeURIComponent(
    value,
  )}; path=/; max-age=${maxAge}; SameSite=Lax`;
}

function readLocal(name: string): string | null {
  try {
    return globalThis.localStorage?.getItem(name) ?? null;
  } catch {
    return null;
  }
}

/** What the last visit left, from the two places it belongs in. */
function restore(): Persisted {
  let persisted: Persisted = {};
  const stored = readLocal(STORAGE_KEY);
  if (stored) {
    try {
      const parsed = JSON.parse(stored) as Persisted | null;
      persisted = parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      persisted = {};
    }
  }
  const shell = readCookie(SHELL_COOKIE);
  if (isView(shell)) {
    persisted.view = shell;
  } else if (!isView(persisted.view)) {
    // A shell that is not one: the reader has not chosen.
    persisted.view = undefined;
  }
  persisted.lastRouteByView = restoredRoutes(persisted.lastRouteByView);
  return persisted;
}

/**
 * The shells' pages as they were written down, each kept only while it is
 * still its shell's. A page at the platform's own address (`/compute`,
 * `/agents/monitoring`) is Agent Server's, so it is kept as the page Agent
 * Server returns to.
 */
function restoredRoutes(
  stored: unknown,
): Partial<Record<NavigationView, string>> {
  const routes: Partial<Record<NavigationView, string>> = {};
  if (!stored || typeof stored !== 'object') {
    return routes;
  }
  for (const [view, route] of Object.entries(stored)) {
    if (isView(view) && isRouteOfView(route, view)) {
      routes[view] = route;
    }
  }
  return routes;
}

function persist(state: NavigationState): void {
  const written: Persisted = {
    view: state.view,
    lastRouteByView: state.lastRouteByView,
    tabsByView: state.tabsByView,
  };
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(written));
  } catch {
    /* the shells' pages are not remembered */
  }
  writeCookie(SHELL_COOKIE, state.view);
}

/**
 * The path of a route: what is before its query and its fragment.
 *
 * A route is what the reader was at — `/settings/profile?tab=keys#tokens` —
 * and the shell it belongs to is decided by its path alone.
 */
function pathOf(route: string): string {
  const end = route.search(/[?#]/);
  return end === -1 ? route : route.slice(0, end);
}

/**
 * Whether a page is worth remembering as a shell's.
 *
 * Not the sign-in pages, the OAuth callbacks or the documentation: coming
 * back to a shell should land on the work, not on the door the reader came
 * through or on a page that belongs to no shell.
 */
export function isRememberableRoute(route: string): boolean {
  if (!route.startsWith('/')) {
    return false;
  }
  const path = pathOf(route);
  return (
    ![
      '/signin',
      '/signup',
      '/login',
      '/logout',
      '/oauth2',
      '/oauth',
      '/join',
    ].some(prefix => path === prefix || path.startsWith(`${prefix}/`)) &&
    !isShellNeutralRoute(route) &&
    !isHostedAgentRoute(route)
  );
}

/**
 * The Agent sidebar's own pages under `/agents`, from `/agents/home` to
 * `/agents/usage`.
 */
export const AGENT_SHELL_PAGES: readonly string[] = [
  'home',
  'playground',
  // My Agents (`/agents/my`) and New Agent (`/agents/new`).
  'my',
  'new',
  // Catalog (`/agents/catalog`): the agents to start from (was `/agents/examples`).
  'catalog',
  'shared',
  'ui-components',
  'connections',
  'skills',
  'models',
  'contents',
  'context',
  // Agent Flows (`/agents/flows`, `/agents/flows/<flow>`): a DAG of agents, after Agent Teams.
  'flows',
  'readiness',
  'conformance',
  'evalsets',
  'runs',
  'reports',
  'policies',
  'rules',
  'deployments',
  // The Permissions page (`/agents/permissions`): tools, skills and guards by level.
  'permissions',
  'plays',
  // Interactions, after Plays in Ship: the Agent shell's, so Agent Server never returns to it.
  'interactions',
  // The running agents and each agent's page (`/agents/runtimes/<runtime>/<tab>`):
  // the Agent shell's, so the Agent Server button never comes back to an agent.
  'runtimes',
  'shields',
  'usage',
];

/**
 * The Agent shell's pages outside `/agents`: Agent Teams (`/agent-teams`, a
 * team's page, a new team), listed in the Agent sidebar right after My Agents,
 * and Schedules (`/schedules`, its runs), in Ship before Plays: what runs the
 * notebooks and the Agent Flows on a calendar. The Agent Server button never
 * comes back to either.
 */
export const AGENT_SHELL_OUTSIDE_ROUTES: readonly string[] = [
  '/agent-teams',
  '/schedules',
];

/** The Seed Agents shell's categories, each with its agents beneath: `/agents/personal/shopper`. */
export const AGENTS_SHELL_CATEGORIES = [
  'personal',
  'business',
  'technology',
] as const;

/**
 * Every segment `/agents` holds for a page of its own, which a hosted agent's
 * `/agents/<slug>` can therefore never be: the Agent sidebar's pages, the
 * Seed Agents shell's categories, the platform's other `/agents/…` pages, and the
 * site's pages read signed in under `/agents` (`/agents/about`…).
 * ai-agents reserves the same addresses (`datalayer_common.reserved.agent_addresses`).
 */
export const AGENTS_RESERVED_SLUGS: readonly string[] = [
  ...AGENT_SHELL_PAGES,
  ...AGENTS_SHELL_CATEGORIES,
  'access',
  'activity',
  'agentcore',
  'agents',
  'approvals',
  'durables',
  'events',
  'guardrails',
  'launching',
  'memories',
  'monitoring',
  'observability',
  'orchestration-protocols',
  'outputs',
  'paused',
  // Protocols (`/agents/protocols`), in Agent Server's Channels group.
  'protocols',
  'runtimes',
  'scorecards',
  'specs',
  'storage',
  // Telemetry (`/agents/telemetry`), in Agent Server's Observability group.
  'telemetry',
  'tool-approvals',
  'about',
  'careers',
  'community',
  'connect',
  'contact',
  'docs',
  'integrations',
  'partners',
  'pricing',
  'privacy',
  'research',
  'terms',
  'tutorials',
  'use-cases',
  'usecases',
];

/** How a hosted agent's slug is written: one DNS label. */
const AGENT_SLUG = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Whether a page is a hosted agent, run at its address — `/agents/<slug>` or
 * `/agents/<slug>/preview/<version>` — rather than a page of `/agents`. It is
 * visited, not returned to: the Agent shell never reopens on one.
 */
export function isHostedAgentRoute(route: string): boolean {
  const match = /^\/agents\/([^/]+)(?:\/preview\/[^/]+)?\/?$/.exec(
    pathOf(route),
  );
  return Boolean(
    match &&
    AGENT_SLUG.test(match[1]) &&
    !AGENTS_RESERVED_SLUGS.includes(match[1]),
  );
}

/**
 * Whether a page belongs to no shell: the settings, the documentation, the
 * presentations and the agentspecs catalogue.
 *
 * They are read from whichever shell the reader is in — its sidebar stays
 * beside them and the header's selector does not move — so they are never a
 * shell's own page: opening one does not change the shell, and no shell
 * returns to one.
 *
 * The presentations are `/visitors/decks` and every one under it,
 * `/decks/<collection>/<slug>` and their list, `/presentations`. Bare
 * `/decks` is not one of them: it is the selected space's decks table, a
 * page of the Spaces shell.
 */
export function isShellNeutralRoute(route: string): boolean {
  const path = pathOf(route);
  return (
    path.startsWith('/decks/') ||
    [
      '/settings',
      '/docs',
      '/presentations',
      '/visitors/decks',
      '/agentspecs',
    ].some(prefix => path === prefix || path.startsWith(`${prefix}/`))
  );
}

/** Whether a path is the Home shell's: the root, `/home` and what is under it. */
export function isOverviewShellPath(path: string): boolean {
  return path === '/' || path === '/home' || path.startsWith('/home/');
}

/** Whether a path is the Agent Ready shell's: `/agent-ready` and what is under it. */
export function isReadyShellPath(path: string): boolean {
  return path === '/agent-ready' || path.startsWith('/agent-ready/');
}

/**
 * Whether a path is under Agent Server's own address: `/agent-server` and
 * what is under it. The shell also holds every address no other shell claims
 * ({@link viewForRoute}).
 */
export function isServerShellPath(path: string): boolean {
  return path === '/agent-server' || path.startsWith('/agent-server/');
}

/**
 * Whether a path is the Seed Agents shell's: `/seed-agents` and what is under
 * it, and each category with its agents (`/agents/<category>[/<agent>]`).
 */
export function isAgentsShellPath(path: string): boolean {
  if (path === '/seed-agents' || path.startsWith('/seed-agents/')) {
    return true;
  }
  const rest = path.startsWith('/agents/') ? path.slice('/agents/'.length) : '';
  const first = rest.split('/')[0];
  return (AGENTS_SHELL_CATEGORIES as readonly string[]).includes(first);
}

/** The Studio shell's own pages: `/studio` (its Home), `/studio/agents`, and its entries. */
const STUDIO_SHELL_ENTRIES = [
  '/studio/scenes',
  '/studio/battles',
  '/studio/stages',
];

/**
 * The pages under `/agents` in the Studio's sidebar, after its Agents: the
 * agents to start from, and what an agent knows. `/studio/context` draws the
 * second too.
 */
const STUDIO_SHELL_AGENT_PAGES: readonly string[] = [
  '/agents/catalog',
  '/agents/context',
  '/studio/context',
];

/** Whether a path is one of the Studio shell's own pages; the other `/studio/…` are the Agent shell's. */
export function isStudioShellPath(path: string): boolean {
  return (
    path === '/studio' ||
    path === '/studio/' ||
    path === '/studio/agents' ||
    [...STUDIO_SHELL_ENTRIES, ...STUDIO_SHELL_AGENT_PAGES].some(
      entry => path === entry || path.startsWith(`${entry}/`),
    )
  );
}

/** The benchmarks, their runs, reports and investigations, and the evals: the Benchmarks shell's. */
const BENCHMARK_ROUTES = [
  '/benchmarks',
  '/evals',
  '/benchmark/runs',
  '/benchmarks/investigations',
];

/** Whether a path is the Benchmarks shell's: the benchmarks, their runs, reports and investigations, and the evals. */
export function isBenchmarksShellPath(path: string): boolean {
  return BENCHMARK_ROUTES.some(
    route => path === route || path.startsWith(`${route}/`),
  );
}

/**
 * Whether a path is the Agent shell's: `/agents`, the Agent sidebar's pages
 * (`/agents/<page>…`), a hosted agent, and the app pages under `/studio/…`
 * that are not the Studio shell's own.
 */
export function isAgentShellPath(path: string): boolean {
  if (isStudioShellPath(path)) {
    return false;
  }
  if (path === '/agents' || path === '/agents/') {
    return true;
  }
  const page = /^\/agents\/([^/]+)/.exec(path)?.[1];
  if (page && AGENT_SHELL_PAGES.includes(page)) {
    return true;
  }
  if (
    AGENT_SHELL_OUTSIDE_ROUTES.some(
      route => path === route || path.startsWith(`${route}/`),
    )
  ) {
    return true;
  }
  if (isHostedAgentRoute(path)) {
    return true;
  }
  return path.startsWith('/studio/');
}

/**
 * The shell a route belongs to, read off its path.
 *
 * A shell-neutral page (the settings, the documentation) has no shell of its
 * own: given the shell the reader is in (`current`), that is the answer, so
 * the sidebar and the header stay where they were.
 */
export function viewForRoute(
  route: string,
  current?: NavigationView,
): NavigationView {
  const path = pathOf(route);
  if (current && isShellNeutralRoute(route)) {
    return current;
  }
  if (isOverviewShellPath(path)) {
    return 'overview';
  }
  if (isReadyShellPath(path)) {
    return 'ready';
  }
  if (isServerShellPath(path)) {
    return 'server';
  }
  if (isAgentsShellPath(path)) {
    return 'agents';
  }
  if (isBenchmarksShellPath(path)) {
    return 'benchmarks';
  }
  if (isAgentShellPath(path)) {
    return 'apps';
  }
  // The Studio. The settings and the agentspecs catalogue are read from it,
  // with its sidebar beside them, when no shell is current.
  if (
    isStudioShellPath(path) ||
    path === '/settings' ||
    path.startsWith('/settings/') ||
    path === '/agentspecs' ||
    path.startsWith('/agentspecs/')
  ) {
    return 'studio';
  }
  if (
    SPACES_SHELL_ROUTES.some(
      prefix => path === prefix || path.startsWith(`${prefix}/`),
    ) ||
    SPACES_SHELL_EXACT_ROUTES.includes(path)
  ) {
    return 'spaces';
  }
  if (path === '/agentify' || path.startsWith('/agentify/')) {
    return 'agentify';
  }
  // The research areas, and the papers read signed in under `/research/papers/…`.
  if (path === '/research' || path.startsWith('/research/')) {
    return 'research';
  }
  // The SVG gallery is the admin sidebar's, at its own address.
  if (
    path === '/admin' ||
    path.startsWith('/admin/') ||
    path === '/svg' ||
    path.startsWith('/svg/')
  ) {
    return 'admin';
  }
  // The work a space holds, opened at its own address: beside the Spaces
  // sidebar, as the tables that list it.
  if (SPACES_SPACE_PAGE.test(path)) {
    return 'spaces';
  }
  // A space's teaching pages are drawn beside the Agentify sidebar.
  if (AGENTIFY_SPACE_PAGE.test(path) || AGENTIFY_ACCOUNT_PAGE.test(path)) {
    return 'agentify';
  }
  // Every address no other shell claims is Agent Server's: what runs behind
  // it, at the platform's own addresses.
  return 'server';
}

/** The Spaces shell's pages: the spaces, then the work they hold. */
const SPACES_SHELL_ROUTES = [
  '/spaces',
  // Search, right after Spaces in the Spaces sidebar: the Spaces shell's, so
  // the Spaces button comes back to it.
  '/search',
  '/artifacts',
  // The Library, public and private.
  '/library',
  '/shared',
  '/notebooks',
  '/documents',
  '/cells',
  // The selected space's spreadsheets.
  '/spreadsheets',
  '/datasets',
  '/contents',
];

/**
 * The selected space's decks, `/decks` itself only: `/decks/<collection>/<slug>`
 * are presentations, drawn by their own page, not the Spaces shell's.
 */
const SPACES_SHELL_EXACT_ROUTES = ['/decks'];

/**
 * `/<account>/<space>/<kind>[/…]` for the work a space holds: notebooks,
 * documents, cells, spreadsheets and decks, beside the Spaces sidebar. The
 * documentation (`/docs/…`) is never an account.
 */
const SPACES_SPACE_PAGE =
  /^\/(?!docs\/)[^/]+\/[^/]+\/(?:notebooks|documents|cells|spreadsheets|decks)(?:\/|$)/;

/**
 * `/<account>/<space>/<kind>[/…]` for the kinds a space shows beside the
 * Agentify sidebar: courses and what a course is made of.
 */
const AGENTIFY_SPACE_PAGE =
  /^\/(?!docs\/)[^/]+\/[^/]+\/(?:courses|course|lessons|exercises|assignments)(?:\/|$)/;

/** `/<account>/courses`: an account's courses, beside the Agentify sidebar. */
const AGENTIFY_ACCOUNT_PAGE = /^\/(?!docs\/)[^/]+\/courses$/;

/** Whether a page may be the one a shell returns to. */
function isRouteOfView(route: unknown, view: NavigationView): route is string {
  return (
    typeof route === 'string' &&
    isRememberableRoute(route) &&
    viewForRoute(route) === view
  );
}

const initial = restore();

export const navigationStore = createStore<NavigationState>((set, get) => ({
  // The Home shell, for a reader who never chose: a cookie that names
  // another shell is honoured.
  view: initial.view ?? 'overview',
  lastRouteByView: initial.lastRouteByView ?? {},
  tabsByView: initial.tabsByView ?? {},
  requestedRoute: undefined,
  docsOrigin: undefined,
  setView: view => {
    set({ view });
    persist(get());
  },
  toggleView: () => {
    set(state => ({ view: state.view === 'server' ? 'agentify' : 'server' }));
    persist(get());
  },
  rememberRoute: (route, view) => {
    if (!isRememberableRoute(route)) {
      return;
    }
    // The route says which shell it belongs to; the caller may only insist
    // when it knows better. And being on a shell's page *is* being in that
    // shell, so the view follows.
    const shell = view ?? viewForRoute(route);
    // Told which shell, the caller is filing a page away, not going there.
    const follow = view === undefined;
    const current = get();
    if (
      current.lastRouteByView[shell] === route &&
      (!follow || current.view === shell)
    ) {
      return;
    }
    set(state => ({
      view: follow ? shell : state.view,
      lastRouteByView: { ...state.lastRouteByView, [shell]: route },
    }));
    persist(get());
  },
  routeForView: view => {
    // Only a page of that shell, else its home.
    const remembered = get().lastRouteByView[view];
    return isRouteOfView(remembered, view)
      ? remembered
      : NAVIGATION_VIEW_HOMES[view];
  },
  setViewTab: (view, tab) => {
    if (get().tabsByView[view] === tab) {
      return;
    }
    set(state => ({ tabsByView: { ...state.tabsByView, [view]: tab } }));
    persist(get());
  },
  getViewTab: view => get().tabsByView[view],
  setRequestedRoute: route => set({ requestedRoute: route }),
  clearRequestedRoute: () => set({ requestedRoute: undefined }),
  setDocsOrigin: origin => set({ docsOrigin: origin }),
}));

// The pages each shell was left on, the tabs, the route asked for and the
// way back from the documentation belong to the person who was signed in:
// forgotten when the session ends. The shell itself stays — it is the
// browser's choice of surface, read by the anonymous landing too.
registerSessionState({
  forget: () => {
    navigationStore.setState({
      lastRouteByView: {},
      tabsByView: {},
      requestedRoute: undefined,
      docsOrigin: undefined,
    });
    persist(navigationStore.getState());
  },
});

/**
 * The hook, shaped like a `zustand` store created with `create`: callable
 * with or without a selector, and carrying `getState`, `setState` and
 * `subscribe` for the callers — a router guard, a test — that read it outside
 * a render.
 */
export interface UseNavigationStore {
  (): NavigationState;
  <T>(selector: (state: NavigationState) => T): T;
  getState: () => NavigationState;
  setState: typeof navigationStore.setState;
  subscribe: typeof navigationStore.subscribe;
}

function useNavigationState<T>(
  selector?: (state: NavigationState) => T,
): T | NavigationState {
  return useStore(
    navigationStore,
    selector ?? ((state: NavigationState) => state as unknown as T),
  );
}

export const useNavigationStore = Object.assign(useNavigationState, {
  getState: navigationStore.getState,
  setState: navigationStore.setState,
  subscribe: navigationStore.subscribe,
}) as UseNavigationStore;

export default useNavigationStore;
