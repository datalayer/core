/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * Where the reader is, where they were, and where they left each shell.
 *
 * One store for navigation, in core, so every surface reads and writes the
 * same thing. It answers five questions that used to be four stores in the
 * landing and a handful of ad-hoc effects:
 *
 * - **the shell** — the platform Home, Agentify, or Admin;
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
 * `agents` is the person's own space, shown as *Home* — their Home and the
 * agents put in front of them (a Marketer, an Accountant, the Steward for AWS) —
 * at `/home`: where a reader lands after signing in, what the root opens,
 * and the default for somebody who has not chosen (the user, 14 November
 * 2026; at `/agents` until 1 December 2026: a cookie still saying `personal`
 * names no shell and is ignored). Its pages are `/home` and what is under it
 * (`/home/integrations`), and the categories with their agents, which keep
 * the public landing's addresses (`/agents/personal/shopper`); the person's
 * running agents, at `/agents/runtimes` and `/agents/<runtime>`, and the
 * other `/agents/…` pages stay the Platform's. `studio` is where an agentic UI application is composed, validated
 * and shipped, at `/studio`. `home` is the whole platform, shown as *Power*, at `/power`: the key
 * is kept so a cookie written before the Studio existed still names the
 * shell it meant. `agentify` is the business cases; `admin` is the
 * platform's administration. `apps` is the applications: AI applications
 * built by spec, by drag and drop or in Python — the Studio's app pages under
 * a sidebar of their own, every address under `/apps`, and the workspace at
 * `/apps` itself. It was `loop`, at `/loop`: a cookie still saying `loop`
 * names no shell and is ignored, the reader opening on the Studio.
 * `research` is the research areas, each one a space of the
 * `datalayer-research` organization, at `/research` (the public papers, read
 * signed in, at `/research/papers/…` beside them).
 */
export type NavigationView =
  | 'agents'
  | 'studio'
  | 'home'
  | 'spaces'
  | 'agentify'
  | 'research'
  | 'admin'
  | 'apps';

/** The shells, and where each one opens when it has not been visited. */
export const NAVIGATION_VIEW_HOMES: Record<NavigationView, string> = {
  // The person's own space: its Home (14 November 2026; at `/home` since 1 December 2026).
  agents: '/home',
  studio: '/studio',
  // Not `/`: the root is the Studio's, so the Platform shell has an address
  // of its own to be sent to. It was `/power` until 2026-10-09, when the
  // shell took the name it is called by everywhere else.
  home: '/platform',
  // The spaces and what they hold: the Workspace of the Sessions shell,
  // a shell of its own since 9 November 2026.
  spaces: '/spaces',
  agentify: '/agentify',
  // The research areas and their spaces.
  research: '/research',
  admin: '/admin',
  // The applications: what a builder opens the Apps shell for.
  apps: '/apps/apps',
};

/** Well-known view identifiers for {@link NavigationState.tabsByView}. */
export const LIBRARY_VIEW = 'library';
export const AGENTS_VIEW = 'agents';
export const SETTINGS_VIEW = 'settings';
export const DATALAYER_VIEW = 'datalayer';
export const CONTENTS_VIEW = 'contents';
export const TUTOR_VIEW = 'tutor';

/** Where this store is kept, and what the landing kept it under before. */
const STORAGE_KEY = 'datalayer-navigation';
const SHELL_COOKIE = 'datalayer-signed-in-view';
const FORMER_TABS_KEY = 'datalayer_view_tabs';

/** Days a remembered shell lives in the cookie. */
const COOKIE_MAX_AGE_DAYS = 365;

export type NavigationState = {
  /** The shell the reader last chose. */
  view: NavigationView;
  /** State which shell is being shown. */
  setView: (view: NavigationView) => void;
  /** Swap the platform and the business cases. */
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
  value === 'agents' ||
  value === 'studio' ||
  value === 'home' ||
  value === 'spaces' ||
  value === 'agentify' ||
  value === 'research' ||
  value === 'admin' ||
  value === 'apps';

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
  document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=${maxAge}; SameSite=Lax`;
}

function readLocal(name: string): string | null {
  try {
    return globalThis.localStorage?.getItem(name) ?? null;
  } catch {
    return null;
  }
}

/**
 * What the last visit left, from the two places it belongs in.
 *
 * The shell is taken from the cookie it has always used, so a reader who
 * chose Agentify before this store existed still finds it. The tabs kept
 * under the landing's former key are picked up once.
 */
function restore(): Persisted {
  let persisted: Persisted = {};
  const stored = readLocal(STORAGE_KEY);
  if (stored) {
    try {
      const parsed = JSON.parse(stored) as
        (Persisted & { state?: Persisted }) | null;
      // The landing kept this under the same key through zustand's
      // `persist`, which wraps what it writes in `{ state, version }`.
      const kept = parsed?.state ?? parsed;
      persisted = kept && typeof kept === 'object' ? kept : {};
    } catch {
      persisted = {};
    }
  } else {
    const former = readLocal(FORMER_TABS_KEY);
    if (former) {
      try {
        const { state } = JSON.parse(former) as {
          state?: { tabsByView?: Record<string, string> };
        };
        persisted = { tabsByView: state?.tabsByView ?? {} };
      } catch {
        persisted = {};
      }
    }
  }
  const shell = readCookie(SHELL_COOKIE);
  if (isView(shell)) {
    persisted.view = shell;
  }
  persisted.lastRouteByView = restoredRoutes(persisted.lastRouteByView);
  return persisted;
}

/**
 * The shells' pages as they were written down, less the ones no shell
 * returns to.
 *
 * What is in storage was written by whichever version ran last, under that
 * version's rules. Before the Power shell had an address of its own, its
 * page could be the root — which is now the Agents shell's, and would send Power
 * to it — and an earlier version filed pages under the shell the
 * toggle named. Such a page is dropped here rather than carried, so the next
 * write does not put it back.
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
 * and the shell it belongs to is decided by its path alone. Cutting only at
 * `?` left a fragment attached, so `/settings#profile` was not `/settings`:
 * it read as a shell's own page and moved the shell.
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
    !isHostedAppRoute(route)
  );
}

/**
 * The Apps shell's own pages under `/apps/<section>`. Any other first segment
 * is an application's hosted address (`/apps/<slug>`, its preview at
 * `/apps/<slug>/preview/<version>`).
 */
const APPS_SHELL_SECTIONS: ReadonlySet<string> = new Set([
  'activity',
  'agents',
  'apps',
  'components',
  'connections',
  'contents',
  'context',
  'deployments',
  'evalsets',
  'examples',
  'home',
  'models',
  'readiness',
  'reports',
  'rules',
  'runs',
  'shared',
  'skills',
  'usage',
  'workspace',
]);

/**
 * Whether a page is a hosted application, run at its address, rather than a
 * page of the Apps shell. It is visited, not returned to: the Apps shell
 * never reopens on one, and one remembered before is dropped on load.
 */
export function isHostedAppRoute(route: string): boolean {
  const segments = pathOf(route).split('/').filter(Boolean);
  return (
    segments[0] === 'apps' &&
    segments.length >= 2 &&
    !APPS_SHELL_SECTIONS.has(segments[1]) &&
    (segments.length === 2 ||
      (segments.length === 4 && segments[2] === 'preview'))
  );
}

/**
 * Whether a page belongs to no shell: the settings, the documentation, the
 * presentations and the agentspecs catalogue (since 8 November 2026: reached
 * from an agent's picker on /agents/new, its env var's page swapped the
 * Sessions sidebar for the Studio's).
 *
 * They are read from whichever shell the reader is in — its sidebar stays
 * beside them and the header's selector does not move — so they are never a
 * shell's own page: opening one does not change the shell, and no shell
 * returns to one.
 *
 * The presentations are `/decks/<collection>/<slug>` and their list,
 * `/presentations`. Bare `/decks` is not one of them: it is the selected
 * space's decks table, a page of the Spaces shell (the user, 12 November
 * 2026). Neutral, it took the current shell whenever one was given, and the
 * Sessions sidebar stayed beside it.
 */
export function isShellNeutralRoute(route: string): boolean {
  const path = pathOf(route);
  return (
    path.startsWith('/decks/') ||
    ['/settings', '/docs', '/presentations', '/agentspecs'].some(
      prefix => path === prefix || path.startsWith(`${prefix}/`),
    )
  );
}

/**
 * The shell a route belongs to, read off its first segment.
 *
 * The store used to trust whatever `view` said when a route was recorded,
 * and `view` was only ever written by the header toggle. A reader who
 * reached Home through a sidebar link while the toggle still said Agentify
 * had their Home pages filed under Agentify — and the toggle, seeing
 * "Agentify" already chosen, did nothing when they clicked it.
 *
 * A shell-neutral page (the settings, the documentation) has no shell of its
 * own: given the shell the reader is in (`current`), that is the answer, so
 * the sidebar and the header stay where they were. Without it the settings
 * read as the Studio's and the documentation as Power's, as they once were.
 */
/** The Agents shell's categories, each with its agents beneath: `/agents/personal/shopper`. */
export const AGENTS_SHELL_CATEGORIES = [
  'personal',
  'business',
  'technology',
] as const;

/**
 * Whether a path is the Home shell's: the root, `/home` and what is under it,
 * and each category with its agents (`/agents/<category>[/<agent>]`). Every
 * other `/agents/…` page — the person's running agents at `/agents/runtimes`
 * and `/agents/<runtime>`, the monitoring — is the Platform's.
 */
export function isAgentsShellPath(path: string): boolean {
  if (path === '/' || path === '/home' || path.startsWith('/home/')) {
    return true;
  }
  const rest = path.startsWith('/agents/') ? path.slice('/agents/'.length) : '';
  const first = rest.split('/')[0];
  return (AGENTS_SHELL_CATEGORIES as readonly string[]).includes(first);
}

export function viewForRoute(
  route: string,
  current?: NavigationView,
): NavigationView {
  const path = pathOf(route);
  if (current && isShellNeutralRoute(route)) {
    return current;
  }
  // The root is the Agents shell's: what a signed-in reader opens on
  // (the user, 14 November 2026; it was the Studio's until then).
  if (isAgentsShellPath(path)) {
    return 'agents';
  }
  // The Studio. The settings and the agentspecs catalogue are read from it,
  // with its sidebar beside them, when no shell is current.
  if (
    path === '/studio' ||
    path.startsWith('/studio/') ||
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
  // The research areas — and the papers, read signed in under
  // `/research/papers/…`, with the areas' sidebar beside them.
  if (path === '/research' || path.startsWith('/research/')) {
    return 'research';
  }
  // The SVG gallery is the admin sidebar's, at its own address: filed under
  // the Platform, the Platform button came back to it with the admin sidebar
  // beside it (reported 28 October 2026).
  if (
    path === '/admin' ||
    path.startsWith('/admin/') ||
    path === '/svg' ||
    path.startsWith('/svg/')
  ) {
    return 'admin';
  }
  // The Apps shell, and the hosted applications at `/apps/<slug>` with it.
  if (path === '/apps' || path.startsWith('/apps/')) {
    return 'apps';
  }
  // A space's decks and teaching pages are drawn beside the Agentify sidebar:
  // filed under the Platform, the Platform button came back to a deck with
  // the Agentify sidebar beside it (reported 23 October 2026).
  if (AGENTIFY_SPACE_PAGE.test(path) || AGENTIFY_ACCOUNT_PAGE.test(path)) {
    return 'agentify';
  }
  return 'home';
}

/**
 * The Spaces shell's pages: the spaces, then the work they hold — what was
 * the Workspace of the Sessions sidebar until 9 November 2026, when it became
 * a shell of its own.
 */
const SPACES_SHELL_ROUTES = [
  '/spaces',
  '/items',
  // The Library, public and private, beside the Spaces sidebar (the user,
  // 9 November 2026).
  '/library',
  '/shared',
  '/notebooks',
  '/documents',
  '/cells',
  // The selected space's spreadsheets (the user, 12 November 2026).
  '/spreadsheets',
  '/datasets',
  '/contents',
];

/**
 * The selected space's decks, `/decks` itself only (the user, 12 November
 * 2026): `/decks/<collection>/<slug>` are presentations, drawn by their own
 * page, not the Spaces shell's.
 */
const SPACES_SHELL_EXACT_ROUTES = ['/decks'];

/**
 * `/<account>/<space>/<kind>[/…]` for the kinds a space shows beside the
 * Agentify sidebar — decks, spreadsheets (Cells), courses and what a course
 * is made of. The
 * documentation (`/docs/…`) is never an account.
 */
const AGENTIFY_SPACE_PAGE =
  /^\/(?!docs\/)[^/]+\/[^/]+\/(?:decks|spreadsheets|courses|course|lessons|exercises|assignments)(?:\/|$)/;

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
  // The Agents shell, for a reader who never chose (14 November 2026; the
  // Studio until then): a cookie that names another shell is honoured.
  view: initial.view ?? 'agents',
  lastRouteByView: initial.lastRouteByView ?? {},
  tabsByView: initial.tabsByView ?? {},
  requestedRoute: undefined,
  docsOrigin: undefined,
  setView: view => {
    set({ view });
    persist(get());
  },
  toggleView: () => {
    set(state => ({ view: state.view === 'home' ? 'agentify' : 'home' }));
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
    // Only a page of that shell: an earlier version filed pages under the
    // shell the toggle named rather than the one the route belonged to, so a
    // reader can still have `/items` written down as Agentify's page. Going
    // "to Agentify" must never land on a Home page — nor Power on the root,
    // which was its page before it had `/power` and is now the Agents shell's.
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
  localStorageKeys: [FORMER_TABS_KEY],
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
