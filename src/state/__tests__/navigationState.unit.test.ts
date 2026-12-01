/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * The navigation store: where each shell was left, and what a session's end
 * forgets.
 *
 * Switching from Agentify back to Home should return the reader to the page
 * they left, which is only possible if every navigation was written down —
 * `useNavigate` does that through `rememberRoute`. And what was written down
 * belongs to the person who was signed in: the next person on the browser
 * must not open on their pages, while the shell itself — the browser's
 * choice of surface — may stay.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetSessionState } from '../sessionEnd';
import {
  isAgentsShellPath,
  NAVIGATION_VIEW_HOMES,
  isHostedAppRoute,
  isRememberableRoute,
  isShellNeutralRoute,
  navigationStore,
  viewForRoute,
} from '../substates/NavigationState';

describe('where each shell was left', () => {
  beforeEach(() => {
    navigationStore.setState({
      view: 'home',
      lastRouteByView: {},
      tabsByView: {},
      requestedRoute: undefined,
      docsOrigin: undefined,
    });
  });

  it('opens a shell never visited on its home page', () => {
    const { routeForView } = navigationStore.getState();
    expect(routeForView('agents')).toBe('/home');
    expect(routeForView('studio')).toBe('/studio');
    expect(routeForView('agentify')).toBe(NAVIGATION_VIEW_HOMES.agentify);
    expect(routeForView('admin')).toBe('/admin');
    // The Power shell's own address, not the root: the root is the Studio's.
    expect(routeForView('home')).toBe('/platform');
  });

  it('files the Studio under its own shell, and the root under the Personal shell', () => {
    expect(viewForRoute('/')).toBe('agents');
    expect(viewForRoute('/?tab=recent')).toBe('agents');
    expect(viewForRoute('/studio')).toBe('studio');
    expect(viewForRoute('/studio/apps/new?from=template')).toBe('studio');
    expect(viewForRoute('/studios')).toBe('home');
    expect(viewForRoute('/settings/profile')).toBe('studio');
    expect(viewForRoute('/settingsx')).toBe('home');
    // A space's decks and teaching pages are drawn beside the Agentify
    // sidebar, so they are Agentify's — never remembered for the Platform.
    expect(viewForRoute('/eric/main/decks/01M5KFQ1JTCNM0X0DCHKBP6W2A')).toBe(
      'agentify',
    );
    expect(viewForRoute('/eric/main/decks')).toBe('agentify');
    // Cells' spreadsheets, as Decker's decks.
    expect(viewForRoute('/eric/main/spreadsheets/s1')).toBe('agentify');
    expect(viewForRoute('/eric/main/spreadsheets')).toBe('agentify');
    expect(viewForRoute('/eric/main/course/c1/lessons/l1')).toBe('agentify');
    expect(viewForRoute('/eric/main/exercises/e1/take')).toBe('agentify');
    expect(viewForRoute('/eric/courses')).toBe('agentify');
    expect(viewForRoute('/eric/main/notebooks/n1')).toBe('home');
    expect(viewForRoute('/eric/main')).toBe('home');
    expect(viewForRoute('/eric/main/deckster')).toBe('home');
    expect(viewForRoute('/docs/agentify/decks')).toBe('home');
    // The settings and the documentation belong to no shell: read from the
    // one the reader is in, they keep it.
    expect(isShellNeutralRoute('/settings/profile')).toBe(true);
    expect(isShellNeutralRoute('/docs/cli?x=1')).toBe(true);
    expect(isShellNeutralRoute('/docsx')).toBe(false);
    // A fragment is not part of the path, any more than a query is.
    expect(isShellNeutralRoute('/settings#profile')).toBe(true);
    expect(isShellNeutralRoute('/docs#install')).toBe(true);
    expect(isShellNeutralRoute('/docs/cli?x=1#flags')).toBe(true);
    expect(isShellNeutralRoute('/docs/cli#flags?x=1')).toBe(true);
    expect(isRememberableRoute('/settings#profile')).toBe(false);
    expect(isRememberableRoute('/docs#install')).toBe(false);
    expect(viewForRoute('/settings#profile', 'home')).toBe('home');
    expect(viewForRoute('/docs#install', 'agentify')).toBe('agentify');
    // And a shell's own page stays its shell's with one.
    expect(viewForRoute('/studio#apps')).toBe('studio');
    expect(viewForRoute('/admin#users', 'studio')).toBe('admin');
    expect(viewForRoute('/#top')).toBe('agents');
    expect(isRememberableRoute('/signin#next')).toBe(false);
    // The decks too: a host draws them beside the shell they were opened from.
    expect(isShellNeutralRoute('/decks/funding/seed')).toBe(true);
    expect(viewForRoute('/decks/funding/seed', 'admin')).toBe('admin');
    expect(isRememberableRoute('/decks/funding/seed')).toBe(false);
    // And their list, at /presentations.
    expect(isShellNeutralRoute('/presentations')).toBe(true);
    expect(viewForRoute('/presentations', 'agentify')).toBe('agentify');
    expect(isRememberableRoute('/presentations')).toBe(false);
    expect(viewForRoute('/settings/profile', 'home')).toBe('home');
    expect(viewForRoute('/docs/cli', 'agentify')).toBe('agentify');
    expect(viewForRoute('/docs', 'studio')).toBe('studio');
    // A shell's own page is its shell's, whatever the reader was in.
    expect(viewForRoute('/power', 'studio')).toBe('home');
    expect(viewForRoute('/studio/apps', 'home')).toBe('studio');
    // So neither is a page a shell returns to, nor one that moves the shell.
    expect(isRememberableRoute('/settings/profile')).toBe(false);
    expect(isRememberableRoute('/docs/cli')).toBe(false);
    // The agentspecs catalogue belongs to no shell: read beside the sidebar
    // the reader came with, the Studio's when none is current.
    expect(isShellNeutralRoute('/agentspecs/env-vars/X_BEARER_TOKEN')).toBe(
      true,
    );
    expect(viewForRoute('/agentspecs/env-vars/X_BEARER_TOKEN', 'home')).toBe(
      'home',
    );
    expect(viewForRoute('/agentspecs/agents', 'apps')).toBe('apps');
    expect(isRememberableRoute('/agentspecs/mcp-servers/odoo')).toBe(false);
    expect(viewForRoute('/agentspecs')).toBe('studio');
    expect(viewForRoute('/agentspecs/skills')).toBe('studio');
    expect(viewForRoute('/agentspecsx')).toBe('home');
    expect(isShellNeutralRoute('/agentspecsx')).toBe(false);
    expect(viewForRoute('/power')).toBe('home');
    expect(isRememberableRoute('/')).toBe(true);
    expect(isRememberableRoute('/power')).toBe(true);
    // Opening the root is being in the Agents shell, and coming back returns there.
    navigationStore.getState().rememberRoute('/');
    expect(navigationStore.getState().view).toBe('agents');
    expect(navigationStore.getState().routeForView('agents')).toBe('/');
    expect(navigationStore.getState().routeForView('studio')).toBe('/studio');
  });

  it('files the Agents shell and returns to the page it was left on', () => {
    expect(NAVIGATION_VIEW_HOMES.agents).toBe('/home');
    expect(viewForRoute('/home')).toBe('agents');
    expect(viewForRoute('/home/integrations')).toBe('agents');
    // Moved to /home (1 December 2026): no shell claims the old addresses.
    expect(viewForRoute('/agents')).toBe('home');
    expect(viewForRoute('/agents/integrations')).toBe('home');
    expect(viewForRoute('/agents/personal/shopper')).toBe('agents');
    expect(viewForRoute('/agents/technology/aws-steward?x=1')).toBe('agents');
    expect(viewForRoute('/agents/business')).toBe('agents');
    // The person's running agents and the other `/agents/…` pages stay the Platform's.
    expect(viewForRoute('/agents/runtimes')).toBe('home');
    expect(viewForRoute('/agents/rt-123')).toBe('home');
    expect(viewForRoute('/agents/monitoring/usage')).toBe('home');
    expect(viewForRoute('/agentsx')).toBe('home');
    // `/personal` is gone: no shell claims it.
    expect(viewForRoute('/personal')).toBe('home');
    expect(isAgentsShellPath('/agents/personalx')).toBe(false);
    const state = navigationStore.getState();
    state.rememberRoute('/agents/business/accountant');
    expect(navigationStore.getState().view).toBe('agents');
    state.rememberRoute('/studio/scenes');
    expect(navigationStore.getState().view).toBe('studio');
    // Switching back to Agents comes back to the Accountant, not its Home.
    expect(navigationStore.getState().routeForView('agents')).toBe(
      '/agents/business/accountant',
    );
    expect(navigationStore.getState().routeForView('studio')).toBe(
      '/studio/scenes',
    );
  });

  it('returns to the page a shell was left on', () => {
    const state = navigationStore.getState();
    state.rememberRoute('/agents/runtimes');
    state.setView('agentify');
    state.rememberRoute('/agentify/tutor/lessons');
    expect(navigationStore.getState().routeForView('home')).toBe(
      '/agents/runtimes',
    );
    expect(navigationStore.getState().routeForView('agentify')).toBe(
      '/agentify/tutor/lessons',
    );
  });

  it('records a page against a shell it is told about', () => {
    navigationStore.getState().rememberRoute('/admin/users', 'admin');
    expect(navigationStore.getState().routeForView('admin')).toBe(
      '/admin/users',
    );
    expect(navigationStore.getState().view).toBe('home');
  });

  it('files a page under the shell its route names, and moves the view there', () => {
    // The toggle said Agentify; the reader went Home through a sidebar link.
    navigationStore.getState().setView('agentify');
    navigationStore.getState().rememberRoute('/agents/runtimes');
    const state = navigationStore.getState();
    expect(state.view).toBe('home');
    expect(state.lastRouteByView.home).toBe('/agents/runtimes');
    expect(state.lastRouteByView.agentify).toBeUndefined();
    // So the toggle can take them to Agentify: it is not "already there".
    expect(viewForRoute('/agentify/tutor?tab=home')).toBe('agentify');
    expect(viewForRoute('/admin/users')).toBe('admin');
    // The SVG gallery is the admin sidebar's (28 October 2026).
    expect(viewForRoute('/svg')).toBe('admin');
    expect(viewForRoute('/svg/logo', 'home')).toBe('admin');
    expect(viewForRoute('/agentifyx')).toBe('home');
  });

  it('gives the Apps a shell of its own: its app pages and its workspace', () => {
    expect(viewForRoute('/apps/apps/abc')).toBe('apps');
    expect(viewForRoute('/apps')).toBe('apps');
    expect(viewForRoute('/appsx')).toBe('home');
    // The former address names no shell of its own any more: no redirect.
    expect(viewForRoute('/loop/apps/abc')).toBe('home');
    expect(NAVIGATION_VIEW_HOMES.apps).toBe('/apps/apps');
    navigationStore.setState({ lastRouteByView: {} });
    expect(navigationStore.getState().routeForView('apps')).toBe('/apps/apps');
  });

  it('gives the spaces a shell of their own, with the work they hold', () => {
    for (const route of [
      '/spaces',
      '/spaces/new',
      '/items',
      '/library',
      '/library/private',
      '/shared',
      '/notebooks/new',
      '/documents',
      '/cells',
      '/spreadsheets',
      '/decks',
      '/datasets',
      '/contents?kind=notebook',
    ]) {
      expect(viewForRoute(route)).toBe('spaces');
      // Whatever shell the reader came from: the layouts ask with one, and a
      // shell-neutral `/decks` answered with it (the user, 12 November 2026).
      expect(viewForRoute(route, 'home')).toBe('spaces');
    }
    expect(isShellNeutralRoute('/decks')).toBe(false);
    expect(isRememberableRoute('/decks')).toBe(true);
    // A presentation is not a Spaces page: only `/decks` itself is.
    expect(viewForRoute('/decks/funding/aws-partner')).not.toBe('spaces');
    expect(viewForRoute('/spacesx')).toBe('home');
    expect(viewForRoute('/libraryx')).toBe('home');
    expect(viewForRoute('/sessions')).toBe('home');
    expect(viewForRoute('/agents/runtimes')).toBe('home');
    expect(NAVIGATION_VIEW_HOMES.spaces).toBe('/spaces');
    navigationStore.setState({ lastRouteByView: {} });
    expect(navigationStore.getState().routeForView('spaces')).toBe('/spaces');
    navigationStore.getState().rememberRoute('/notebooks');
    expect(navigationStore.getState().view).toBe('spaces');
    expect(navigationStore.getState().routeForView('spaces')).toBe(
      '/notebooks',
    );
    // Sessions does not return to a page of the Spaces shell.
    navigationStore.setState({ lastRouteByView: { home: '/items' } });
    expect(navigationStore.getState().routeForView('home')).toBe('/platform');
  });

  it('gives the research areas a shell of their own, the papers with them', () => {
    expect(viewForRoute('/research')).toBe('research');
    expect(viewForRoute('/research/self-replicating-ai')).toBe('research');
    expect(viewForRoute('/research/papers/context-optimized-agents?x=1')).toBe(
      'research',
    );
    expect(viewForRoute('/researchx')).toBe('home');
    expect(NAVIGATION_VIEW_HOMES.research).toBe('/research');
    navigationStore.setState({ lastRouteByView: {} });
    expect(navigationStore.getState().routeForView('research')).toBe(
      '/research',
    );
    navigationStore
      .getState()
      .rememberRoute('/research/orchestration-protocol');
    expect(navigationStore.getState().view).toBe('research');
    expect(navigationStore.getState().routeForView('research')).toBe(
      '/research/orchestration-protocol',
    );
    // Not a page of another shell.
    navigationStore.setState({ lastRouteByView: { research: '/agentify' } });
    expect(navigationStore.getState().routeForView('research')).toBe(
      '/research',
    );
  });

  it('never sends a shell to a page that is not its own', () => {
    // What an earlier version could leave behind.
    navigationStore.setState({
      lastRouteByView: { agentify: '/items', home: '/agentify/tutor' },
    });
    const { routeForView } = navigationStore.getState();
    expect(routeForView('agentify')).toBe('/agentify');
    expect(routeForView('home')).toBe('/platform');
  });

  it('never sends Power to the root, which is the Studio', () => {
    // The Power shell's page, before it had `/power`.
    navigationStore.setState({ lastRouteByView: { home: '/' } });
    expect(navigationStore.getState().routeForView('home')).toBe('/platform');
    navigationStore.setState({ lastRouteByView: { home: '/?tab=recent' } });
    expect(navigationStore.getState().routeForView('home')).toBe('/platform');
  });

  it('does not remember the doors: sign-in, OAuth callbacks, the documentation', () => {
    expect(isRememberableRoute('/signin')).toBe(false);
    expect(isRememberableRoute('/oauth2/github/callback')).toBe(false);
    expect(isRememberableRoute('/docs/agentify')).toBe(false);
    expect(isRememberableRoute('/join/acme')).toBe(false);
    expect(isRememberableRoute('https://elsewhere.example/')).toBe(false);
    expect(isRememberableRoute('/agentify/tutor?tab=home')).toBe(true);
    navigationStore.getState().rememberRoute('/signin');
    expect(navigationStore.getState().lastRouteByView.home).toBeUndefined();
  });
});

describe('the end of a session', () => {
  it('forgets the pages, the tabs and the route asked for, but not the shell', () => {
    const state = navigationStore.getState();
    state.setView('agentify');
    state.rememberRoute('/agentify/tutor');
    state.setViewTab('tutor', 'lessons');
    state.setRequestedRoute('/library');
    state.setDocsOrigin('/agentify');

    forgetSessionState();

    const after = navigationStore.getState();
    expect(after.view).toBe('agentify');
    expect(after.lastRouteByView).toEqual({});
    expect(after.tabsByView).toEqual({});
    expect(after.requestedRoute).toBeUndefined();
    expect(after.docsOrigin).toBeUndefined();
    expect(after.routeForView('agentify')).toBe('/agentify');
  });
});

/**
 * What the store opens on is decided once, when the module is first read —
 * so each case here reads it afresh, over the storage a browser would hold.
 */
describe('what the last visit left', () => {
  const SHELL_COOKIE = 'datalayer-signed-in-view';
  const STORAGE_KEY = 'datalayer-navigation';

  const forgetBrowser = () => {
    document.cookie = `${SHELL_COOKIE}=; path=/; max-age=0`;
    localStorage.clear();
  };

  const open = async () => {
    vi.resetModules();
    const module = await import('../substates/NavigationState');
    return module.navigationStore.getState();
  };

  beforeEach(forgetBrowser);
  afterEach(forgetBrowser);

  it('opens on the Agents shell for a reader who never chose one', async () => {
    const state = await open();
    expect(state.view).toBe('agents');
    expect(state.routeForView(state.view)).toBe('/home');
    expect(state.lastRouteByView).toEqual({});
  });

  it('honours the shell a cookie from before the Studio names', async () => {
    document.cookie = `${SHELL_COOKIE}=home; path=/`;
    const state = await open();
    expect(state.view).toBe('home');
    expect(state.routeForView(state.view)).toBe('/platform');
  });

  it('keeps the other shells a cookie names, and ignores one it does not know', async () => {
    document.cookie = `${SHELL_COOKIE}=agentify; path=/`;
    expect((await open()).view).toBe('agentify');
    document.cookie = `${SHELL_COOKIE}=research; path=/`;
    expect((await open()).view).toBe('research');
    document.cookie = `${SHELL_COOKIE}=agents; path=/`;
    expect((await open()).view).toBe('agents');
    // `personal`, the shell's name until 18 November 2026, names no shell now.
    document.cookie = `${SHELL_COOKIE}=personal; path=/`;
    expect((await open()).view).toBe('agents');
    document.cookie = `${SHELL_COOKIE}=power; path=/`;
    expect((await open()).view).toBe('agents');
  });

  it('drops the root an earlier version wrote down as the Power shell page', async () => {
    document.cookie = `${SHELL_COOKIE}=home; path=/`;
    // As zustand's `persist` wrote it, when the landing kept this store.
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        state: {
          lastRouteByView: {
            home: '/',
            agentify: '/agentify/tutor',
            admin: '/items',
            elsewhere: '/settings',
          },
          tabsByView: { library: 'featured' },
        },
        version: 0,
      }),
    );
    const state = await open();
    expect(state.view).toBe('home');
    // The root, a page filed under the wrong shell and a shell that does not
    // exist are gone from the store itself, so no later write puts them back.
    expect(state.lastRouteByView).toEqual({ agentify: '/agentify/tutor' });
    expect(state.routeForView('home')).toBe('/platform');
    expect(state.routeForView('admin')).toBe('/admin');
    expect(state.tabsByView).toEqual({ library: 'featured' });

    state.setViewTab('library', 'recent');
    const written = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    expect(written.lastRouteByView).toEqual({ agentify: '/agentify/tutor' });
  });

  it('drops a hosted application an earlier visit left as the Apps page', async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        view: 'apps',
        lastRouteByView: {
          apps: '/apps/exchange-desk?thread=slack-c9ba48132fee7ed41e96f8ba555430b02b0c5c30',
          agentify: '/agentify/tutor',
        },
      }),
    );
    const state = await open();
    expect(state.lastRouteByView).toEqual({ agentify: '/agentify/tutor' });
    expect(state.routeForView('apps')).toBe(NAVIGATION_VIEW_HOMES.apps);
  });

  it('reads storage it cannot make sense of as nothing remembered', async () => {
    document.cookie = `${SHELL_COOKIE}=home; path=/`;
    for (const stored of ['5', 'null', '"text"', '{"state":7}', 'not json']) {
      localStorage.setItem(STORAGE_KEY, stored);
      const state = await open();
      expect(state.view).toBe('home');
      expect(state.lastRouteByView).toEqual({});
    }
    forgetBrowser();
    localStorage.setItem(STORAGE_KEY, '{"lastRouteByView":"/studio"}');
    expect((await open()).view).toBe('agents');
  });
});

describe('a shell-neutral page keeps the shell the reader is in', () => {
  it('does not move the shell, nor become the page a shell returns to', () => {
    const store = navigationStore;
    store.getState().rememberRoute('/power');
    expect(store.getState().view).toBe('home');
    store.getState().rememberRoute('/settings/profile');
    store.getState().rememberRoute('/docs/cli');
    expect(store.getState().view).toBe('home');
    expect(store.getState().routeForView('home')).toBe('/power');
    expect(store.getState().routeForView('studio')).not.toMatch(
      /^\/(settings|docs)/,
    );
    // Nor with a fragment: `/settings#profile` once read as the Studio's page.
    store.getState().rememberRoute('/settings#profile');
    store.getState().rememberRoute('/docs#install');
    expect(store.getState().view).toBe('home');
    expect(store.getState().routeForView('home')).toBe('/power');
  });
});

describe('a hosted application is visited, not returned to', () => {
  it('tells an application at its address from the Apps shell pages', () => {
    expect(isHostedAppRoute('/apps/exchange-desk')).toBe(true);
    expect(isHostedAppRoute('/apps/exchange-desk?thread=slack-c9ba')).toBe(
      true,
    );
    expect(isHostedAppRoute('/apps/exchange-desk/preview/3')).toBe(true);
    for (const page of [
      '/apps/apps',
      '/apps/apps/01M4WH6KD9HADNXRVAGA7WX9Y2',
      '/apps/runs',
      '/apps/home',
      '/apps/contents/abc',
      '/apps',
    ]) {
      expect(isHostedAppRoute(page)).toBe(false);
    }
  });

  it('is never remembered as the Apps shell page', () => {
    navigationStore.setState({
      view: 'apps',
      lastRouteByView: { apps: '/apps/runs' },
    });
    navigationStore
      .getState()
      .rememberRoute('/apps/exchange-desk?thread=slack-c9ba');
    expect(navigationStore.getState().lastRouteByView.apps).toBe('/apps/runs');
    expect(isRememberableRoute('/apps/exchange-desk')).toBe(false);
    expect(isRememberableRoute('/apps/apps')).toBe(true);
  });
});
