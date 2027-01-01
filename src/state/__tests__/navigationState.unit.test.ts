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
  isReadyShellPath,
  isHostedAgentRoute,
  isRememberableRoute,
  isShellNeutralRoute,
  navigationStore,
  viewForRoute,
} from '../substates/NavigationState';

describe('where each shell was left', () => {
  beforeEach(() => {
    navigationStore.setState({
      view: 'server',
      lastRouteByView: {},
      tabsByView: {},
      requestedRoute: undefined,
      docsOrigin: undefined,
    });
  });

  it('opens a shell never visited on its home page', () => {
    const { routeForView } = navigationStore.getState();
    expect(routeForView('overview')).toBe('/home');
    expect(routeForView('ready')).toBe('/agent-ready');
    expect(routeForView('server')).toBe('/agent-server');
    expect(routeForView('agents')).toBe('/seed-agents');
    expect(routeForView('studio')).toBe('/studio');
    expect(routeForView('agentify')).toBe(NAVIGATION_VIEW_HOMES.agentify);
    expect(routeForView('admin')).toBe('/admin');
  });

  it('files the Studio under its own shell, and the root under the Home shell', () => {
    expect(viewForRoute('/')).toBe('overview');
    expect(viewForRoute('/?tab=recent')).toBe('overview');
    expect(viewForRoute('/studio')).toBe('studio');
    expect(viewForRoute('/studio/agents/new?from=template')).toBe('studio');
    expect(viewForRoute('/studio/agents')).toBe('studio');
    // The rankings of the battles are Agent Ready's: how ready an agent is against another.
    expect(viewForRoute('/rankings')).toBe('ready');
    expect(viewForRoute('/agent-server/stages/s1')).toBe('server');
    expect(viewForRoute('/studio/scenes/s1/edit')).toBe('studio');
    expect(viewForRoute('/studios')).toBe('server');
    expect(viewForRoute('/settings/profile')).toBe('studio');
    expect(viewForRoute('/settingsx')).toBe('server');
    // The work a space holds is drawn beside the Spaces sidebar: notebooks,
    // documents, cells, spreadsheets and decks alike.
    expect(viewForRoute('/eric/main/decks/01M5KFQ1JTCNM0X0DCHKBP6W2A')).toBe(
      'spaces',
    );
    expect(viewForRoute('/eric/main/decks')).toBe('spaces');
    expect(viewForRoute('/eric/main/spreadsheets/s1')).toBe('spaces');
    expect(viewForRoute('/eric/main/spreadsheets')).toBe('spaces');
    expect(viewForRoute('/eric/main/boards/b1')).toBe('spaces');
    expect(viewForRoute('/boards')).toBe('spaces');
    expect(viewForRoute('/eric/main/documents/d1')).toBe('spaces');
    expect(viewForRoute('/eric/main/cells/c1')).toBe('spaces');
    // A space's teaching pages stay beside the Agentify sidebar.
    expect(viewForRoute('/eric/main/course/c1/lessons/l1')).toBe('agentify');
    expect(viewForRoute('/eric/main/exercises/e1/take')).toBe('agentify');
    expect(viewForRoute('/eric/courses')).toBe('agentify');
    expect(viewForRoute('/eric/main/notebooks/n1')).toBe('spaces');
    expect(viewForRoute('/eric/main')).toBe('server');
    expect(viewForRoute('/eric/main/deckster')).toBe('server');
    expect(viewForRoute('/docs/agentify/decks')).toBe('server');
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
    expect(viewForRoute('/settings#profile', 'server')).toBe('server');
    expect(viewForRoute('/docs#install', 'agentify')).toBe('agentify');
    // And a shell's own page stays its shell's with one.
    expect(viewForRoute('/studio#apps')).toBe('studio');
    expect(viewForRoute('/admin#users', 'studio')).toBe('admin');
    expect(viewForRoute('/#top')).toBe('overview');
    expect(isRememberableRoute('/signin#next')).toBe(false);
    // The decks too: a host draws them beside the shell they were opened from.
    expect(isShellNeutralRoute('/decks/funding/seed')).toBe(true);
    expect(viewForRoute('/decks/funding/seed', 'admin')).toBe('admin');
    expect(isRememberableRoute('/decks/funding/seed')).toBe(false);
    expect(isShellNeutralRoute('/visitors/decks/funding')).toBe(true);
    expect(viewForRoute('/visitors/decks', 'server')).toBe('server');
    // But a new deck, /decks/new, is the Spaces shell's, as /decks is.
    expect(isShellNeutralRoute('/decks/new')).toBe(false);
    expect(viewForRoute('/decks/new', 'admin')).toBe('spaces');
    // And their list, at /presentations.
    expect(isShellNeutralRoute('/presentations')).toBe(true);
    expect(viewForRoute('/presentations', 'agentify')).toBe('agentify');
    expect(isRememberableRoute('/presentations')).toBe(false);
    expect(viewForRoute('/settings/profile', 'server')).toBe('server');
    expect(viewForRoute('/docs/cli', 'agentify')).toBe('agentify');
    expect(viewForRoute('/docs', 'studio')).toBe('studio');
    // A shell's own page is its shell's, whatever the reader was in.
    expect(viewForRoute('/sessions', 'studio')).toBe('server');
    expect(viewForRoute('/studio/agents', 'server')).toBe('studio');
    // So neither is a page a shell returns to, nor one that moves the shell.
    expect(isRememberableRoute('/settings/profile')).toBe(false);
    expect(isRememberableRoute('/docs/cli')).toBe(false);
    // The agentspecs catalogue belongs to no shell: read beside the sidebar
    // the reader came with, the Studio's when none is current.
    expect(isShellNeutralRoute('/agentspecs/env-vars/X_BEARER_TOKEN')).toBe(
      true,
    );
    expect(viewForRoute('/agentspecs/env-vars/X_BEARER_TOKEN', 'server')).toBe(
      'server',
    );
    expect(viewForRoute('/agentspecs/agents', 'spaces')).toBe('spaces');
    expect(isRememberableRoute('/agentspecs/mcp-servers/odoo')).toBe(false);
    expect(viewForRoute('/agentspecs')).toBe('studio');
    expect(viewForRoute('/agentspecs/skills')).toBe('studio');
    expect(viewForRoute('/agentspecsx')).toBe('server');
    expect(isShellNeutralRoute('/agentspecsx')).toBe(false);
    expect(viewForRoute('/sessions')).toBe('server');
    expect(isRememberableRoute('/')).toBe(true);
    expect(isRememberableRoute('/sessions')).toBe(true);
    // Opening the root is being in the Home shell, and coming back returns there.
    navigationStore.getState().rememberRoute('/');
    expect(navigationStore.getState().view).toBe('overview');
    expect(navigationStore.getState().routeForView('overview')).toBe('/');
    expect(navigationStore.getState().routeForView('studio')).toBe('/studio');
  });

  it('gives Home, Agent Ready and Agent Server a shell each', () => {
    expect(NAVIGATION_VIEW_HOMES.overview).toBe('/home');
    expect(viewForRoute('/home')).toBe('overview');
    expect(viewForRoute('/homes')).toBe('server');
    expect(NAVIGATION_VIEW_HOMES.ready).toBe('/agent-ready');
    expect(viewForRoute('/agent-ready')).toBe('ready');
    expect(viewForRoute('/agent-ready/audits/example.com?x=1')).toBe('ready');
    expect(viewForRoute('/agent-readyx')).toBe('server');
    expect(NAVIGATION_VIEW_HOMES.server).toBe('/agent-server');
    expect(viewForRoute('/agent-server')).toBe('server');
    expect(viewForRoute('/agent-server/permissions')).toBe('server');
    expect(viewForRoute('/agent-servers')).toBe('server');
    const state = navigationStore.getState();
    state.rememberRoute('/agent-server/permissions');
    expect(navigationStore.getState().view).toBe('server');
    state.rememberRoute('/agent-ready');
    expect(navigationStore.getState().routeForView('server')).toBe(
      '/agent-server/permissions',
    );
  });

  it('files the Seed Agents shell and returns to the page it was left on', () => {
    expect(NAVIGATION_VIEW_HOMES.agents).toBe('/seed-agents');
    expect(viewForRoute('/seed-agents')).toBe('agents');
    expect(viewForRoute('/seed-agents/integrations')).toBe('agents');
    expect(viewForRoute('/agents')).toBe('server');
    expect(viewForRoute('/agents/personal/shopper')).toBe('agents');
    expect(viewForRoute('/agents/technology/aws-steward?x=1')).toBe('agents');
    expect(viewForRoute('/agents/business')).toBe('agents');
    // The platform's other `/agents/…` pages are Agent Server's, the running
    // agents and an agent's page with My Agents (the user, 22 December 2026).
    expect(viewForRoute('/agents/runtimes')).toBe('server');
    expect(viewForRoute('/agents/monitoring/usage')).toBe('server');
    // The telemetry is a page of what runs, never a hosted agent's address.
    expect(isHostedAgentRoute('/agents/telemetry')).toBe(false);
    expect(viewForRoute('/agents/telemetry')).toBe('server');
    expect(viewForRoute('/agents/telemetry/traces')).toBe('server');
    expect(viewForRoute('/agents/runtimes/rt-123')).toBe('server');
    expect(viewForRoute('/agents/runtimes/rt-123/notebook')).toBe('server');
    expect(viewForRoute('/agentsx')).toBe('server');
    expect(viewForRoute('/personal')).toBe('server');
    expect(isAgentsShellPath('/agents/personalx')).toBe(false);
    const state = navigationStore.getState();
    state.rememberRoute('/agents/business/accountant');
    expect(navigationStore.getState().view).toBe('agents');
    state.rememberRoute('/studio/scenes');
    expect(navigationStore.getState().view).toBe('studio');
    // Switching back to Home comes back to the Accountant, not its Home page.
    expect(navigationStore.getState().routeForView('agents')).toBe(
      '/agents/business/accountant',
    );
    expect(navigationStore.getState().routeForView('studio')).toBe(
      '/studio/scenes',
    );
  });

  it('returns to the page a shell was left on', () => {
    const state = navigationStore.getState();
    state.rememberRoute('/agents/monitoring/usage');
    state.setView('agentify');
    state.rememberRoute('/agentify/tutor/lessons');
    expect(navigationStore.getState().routeForView('server')).toBe(
      '/agents/monitoring/usage',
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
    expect(navigationStore.getState().view).toBe('server');
  });

  it('files a page under the shell its route names, and moves the view there', () => {
    // The toggle said Agentify; the reader went to Agent Server through a sidebar link.
    navigationStore.getState().setView('agentify');
    navigationStore.getState().rememberRoute('/agents/monitoring/usage');
    const state = navigationStore.getState();
    expect(state.view).toBe('server');
    expect(state.lastRouteByView.server).toBe('/agents/monitoring/usage');
    expect(state.lastRouteByView.agentify).toBeUndefined();
    // So the toggle can take them to Agentify: it is not "already there".
    expect(viewForRoute('/agentify/tutor?tab=home')).toBe('agentify');
    expect(viewForRoute('/admin/users')).toBe('admin');
    // The SVG gallery is the admin sidebar's.
    expect(viewForRoute('/svg')).toBe('admin');
    expect(viewForRoute('/svg/logo', 'server')).toBe('admin');
    expect(viewForRoute('/agentifyx')).toBe('server');
  });

  it('files the benchmarks and the evals under Agent Ready, at their own addresses', () => {
    for (const route of [
      '/benchmarks',
      '/benchmarks/01M6BK57PAH27W7A18AH27SZHF/tasks',
      '/benchmarks/reports/r1',
      '/benchmarks/investigations',
      '/benchmark/runs',
      '/benchmark/runs/01L/experiments/01R',
      '/benchmarks/evals',
      '/benchmarks/evals/experiments/ui/e1',
    ]) {
      expect([route, viewForRoute(route, 'server')]).toEqual([route, 'ready']);
      expect(isReadyShellPath(route)).toBe(true);
    }
    expect(NAVIGATION_VIEW_HOMES).not.toHaveProperty('benchmarks');
    expect(isReadyShellPath('/benchmarksx')).toBe(false);
    expect(isReadyShellPath('/evals')).toBe(false);
  });

  it('has no shell of the agents: what builds one is the Studio’s, what runs and governs it Agent Server’s', () => {
    expect(Object.keys(NAVIGATION_VIEW_HOMES)).not.toContain('apps');
    for (const route of [
      '/agents/catalog/trip',
      '/agents/context',
      '/agents/runs/01L',
      '/agents/reports',
      '/agents/contents/new',
      '/studio/agents/new',
      '/studio/agents/01ABC',
      '/studio/examples',
      '/studio/readiness',
    ]) {
      expect([route, viewForRoute(route)]).toEqual([route, 'studio']);
    }
    for (const route of [
      // The reader's agents, a new one, a launch and a running one (the user, 22 December 2026).
      '/agents/my',
      '/agents/my/abc?tab=deploy',
      '/agents/new?way=spec',
      '/agents/launching/x',
      '/agents/runtimes/rt-1/notebook',
      '/agents',
      '/agents/playground',
      '/agents/audits?agent=a1',
      '/agents/sessions',
      '/agents/sessions/mcp',
      '/agents/interactions/exec_1',
      '/agents/policies',
      '/agents/rules',
      '/agents/readiness',
      '/agents/conformance',
      '/agents/shields',
      '/agents/permissions',
      '/agents/usage/history',
      '/agents/flows/01FLOW',
      '/agent-teams/mocks%2Fsync-crm-contacts',
      '/schedules/01S/runs/01R',
      // A hosted agent: in service.
      '/agents/exchange-desk',
      '/agents/exchange-desk/preview/3',
      '/agents/mystery',
      '/agent-nodes',
    ]) {
      expect([route, viewForRoute(route)]).toEqual([route, 'server']);
    }
    navigationStore.setState({ lastRouteByView: {} });
    navigationStore.getState().rememberRoute('/agent-teams');
    expect(navigationStore.getState().routeForView('server')).toBe(
      '/agent-teams',
    );
  });

  it('gives the spaces a shell of their own, with the work they hold', () => {
    for (const route of [
      '/spaces',
      '/spaces/new',
      // Search, after Spaces in the Spaces sidebar.
      '/search',
      '/search?q=notebook',
      '/artifacts',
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
      // Whatever shell the reader came from: the layouts ask with one.
      expect(viewForRoute(route, 'server')).toBe('spaces');
    }
    expect(isShellNeutralRoute('/decks')).toBe(false);
    expect(isRememberableRoute('/decks')).toBe(true);
    // A presentation is not a Spaces page: only `/decks` itself is.
    expect(viewForRoute('/decks/funding/aws-partner')).not.toBe('spaces');
    expect(viewForRoute('/spacesx')).toBe('server');
    expect(viewForRoute('/libraryx')).toBe('server');
    expect(viewForRoute('/searchx')).toBe('server');
    expect(viewForRoute('/sessions')).toBe('server');
    expect(viewForRoute('/agents/runtimes')).toBe('server');
    expect(NAVIGATION_VIEW_HOMES.spaces).toBe('/spaces');
    navigationStore.setState({ lastRouteByView: {} });
    expect(navigationStore.getState().routeForView('spaces')).toBe('/spaces');
    navigationStore.getState().rememberRoute('/notebooks');
    expect(navigationStore.getState().view).toBe('spaces');
    expect(navigationStore.getState().routeForView('spaces')).toBe(
      '/notebooks',
    );
    // Agent Server does not return to a page of the Spaces shell.
    navigationStore.setState({ lastRouteByView: { server: '/artifacts' } });
    expect(navigationStore.getState().routeForView('server')).toBe(
      '/agent-server',
    );
  });

  it('gives the research areas a shell of their own, the papers with them', () => {
    expect(viewForRoute('/research')).toBe('research');
    expect(viewForRoute('/research/self-replicating-ai')).toBe('research');
    expect(viewForRoute('/research/papers/context-optimized-agents?x=1')).toBe(
      'research',
    );
    expect(viewForRoute('/researchx')).toBe('server');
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
    navigationStore.setState({
      lastRouteByView: { agentify: '/artifacts', server: '/agentify/tutor' },
    });
    const { routeForView } = navigationStore.getState();
    expect(routeForView('agentify')).toBe('/agentify');
    expect(routeForView('server')).toBe('/agent-server');
    navigationStore.setState({ lastRouteByView: { server: '/?tab=recent' } });
    expect(navigationStore.getState().routeForView('server')).toBe(
      '/agent-server',
    );
  });

  it('does not remember the doors: sign-in, OAuth callbacks, the documentation', () => {
    expect(isRememberableRoute('/signin')).toBe(false);
    expect(isRememberableRoute('/oauth2/github/callback')).toBe(false);
    expect(isRememberableRoute('/docs/agentify')).toBe(false);
    expect(isRememberableRoute('/join/acme')).toBe(false);
    expect(isRememberableRoute('https://elsewhere.example/')).toBe(false);
    expect(isRememberableRoute('/agentify/tutor?tab=home')).toBe(true);
    navigationStore.getState().rememberRoute('/signin');
    expect(navigationStore.getState().lastRouteByView.server).toBeUndefined();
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

  it('opens on the Home shell for a reader who never chose one', async () => {
    const state = await open();
    expect(state.view).toBe('overview');
    expect(state.routeForView(state.view)).toBe('/home');
    expect(state.lastRouteByView).toEqual({});
  });

  it('honours the shell a cookie names', async () => {
    document.cookie = `${SHELL_COOKIE}=server; path=/`;
    const state = await open();
    expect(state.view).toBe('server');
    expect(state.routeForView(state.view)).toBe('/agent-server');
  });

  it('keeps the other shells a cookie names, and ignores one it does not know', async () => {
    document.cookie = `${SHELL_COOKIE}=agentify; path=/`;
    expect((await open()).view).toBe('agentify');
    document.cookie = `${SHELL_COOKIE}=research; path=/`;
    expect((await open()).view).toBe('research');
    document.cookie = `${SHELL_COOKIE}=agents; path=/`;
    expect((await open()).view).toBe('agents');
    document.cookie = `${SHELL_COOKIE}=server; path=/`;
    expect((await open()).view).toBe('server');
    document.cookie = `${SHELL_COOKIE}=personal; path=/`;
    expect((await open()).view).toBe('overview');
    // `home` was a shell once, and is none.
    document.cookie = `${SHELL_COOKIE}=home; path=/`;
    expect((await open()).view).toBe('overview');
    document.cookie = `${SHELL_COOKIE}=power; path=/`;
    expect((await open()).view).toBe('overview');
  });

  it('drops a page written down under a shell it is not of', async () => {
    document.cookie = `${SHELL_COOKIE}=server; path=/`;
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        lastRouteByView: {
          server: '/',
          agentify: '/agentify/tutor',
          admin: '/artifacts',
          elsewhere: '/settings',
        },
        tabsByView: { library: 'featured' },
      }),
    );
    const state = await open();
    expect(state.view).toBe('server');
    // The root, a page filed under the wrong shell and a shell that does not
    // exist are gone from the store itself, so no later write puts them back.
    expect(state.lastRouteByView).toEqual({ agentify: '/agentify/tutor' });
    expect(state.routeForView('server')).toBe('/agent-server');
    expect(state.routeForView('admin')).toBe('/admin');
    expect(state.tabsByView).toEqual({ library: 'featured' });

    state.setViewTab('library', 'recent');
    const written = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    expect(written.lastRouteByView).toEqual({ agentify: '/agentify/tutor' });
  });

  it('keeps a page at the platform own address as the one Agent Server returns to', async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        view: 'server',
        lastRouteByView: { server: '/agents/monitoring?tab=history' },
      }),
    );
    const state = await open();
    expect(state.view).toBe('server');
    expect(state.lastRouteByView).toEqual({
      server: '/agents/monitoring?tab=history',
    });
    expect(state.routeForView('server')).toBe('/agents/monitoring?tab=history');
    for (const route of ['/compute', '/mcp', '/agents/telemetry']) {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ lastRouteByView: { server: route } }),
      );
      expect((await open()).routeForView('server')).toBe(route);
    }
  });

  it('opens on the Home shell when the shell written down is none', async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        view: 'home',
        lastRouteByView: { home: '/compute', agentify: '/agentify/tutor' },
      }),
    );
    const state = await open();
    expect(state.view).toBe('overview');
    expect(state.lastRouteByView).toEqual({ agentify: '/agentify/tutor' });
  });

  it('drops a hosted agent written down as a shell’s page, and the shell that is gone', async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        view: 'apps',
        lastRouteByView: {
          apps: '/agents',
          server:
            '/agents/exchange-desk?thread=slack-c9ba48132fee7ed41e96f8ba555430b02b0c5c30',
          agentify: '/agentify/tutor',
        },
      }),
    );
    const state = await open();
    expect(state.lastRouteByView).toEqual({ agentify: '/agentify/tutor' });
    expect(state.view).toBe('overview');
    expect(state.routeForView('server')).toBe(NAVIGATION_VIEW_HOMES.server);
  });

  it('reads storage it cannot make sense of as nothing remembered', async () => {
    document.cookie = `${SHELL_COOKIE}=server; path=/`;
    for (const stored of ['5', 'null', '"text"', '{"state":7}', 'not json']) {
      localStorage.setItem(STORAGE_KEY, stored);
      const state = await open();
      expect(state.view).toBe('server');
      expect(state.lastRouteByView).toEqual({});
    }
    forgetBrowser();
    localStorage.setItem(STORAGE_KEY, '{"lastRouteByView":"/studio"}');
    expect((await open()).view).toBe('overview');
  });
});

describe('a shell-neutral page keeps the shell the reader is in', () => {
  it('does not move the shell, nor become the page a shell returns to', () => {
    const store = navigationStore;
    store.getState().rememberRoute('/compute');
    expect(store.getState().view).toBe('server');
    store.getState().rememberRoute('/settings/profile');
    store.getState().rememberRoute('/docs/cli');
    expect(store.getState().view).toBe('server');
    expect(store.getState().routeForView('server')).toBe('/compute');
    expect(store.getState().routeForView('studio')).not.toMatch(
      /^\/(settings|docs)/,
    );
    // Nor with a fragment.
    store.getState().rememberRoute('/settings#profile');
    store.getState().rememberRoute('/docs#install');
    expect(store.getState().view).toBe('server');
    expect(store.getState().routeForView('server')).toBe('/compute');
  });
});

describe('a hosted agent is visited, not returned to', () => {
  it('tells an agent at its address from the Agent shell pages', () => {
    expect(isHostedAgentRoute('/agents/exchange-desk')).toBe(true);
    expect(isHostedAgentRoute('/agents/exchange-desk?thread=slack-c9ba')).toBe(
      true,
    );
    expect(isHostedAgentRoute('/agents/exchange-desk/preview/3')).toBe(true);
    for (const page of [
      '/agents/my',
      '/agents/my/01M4WH6KD9HADNXRVAGA7WX9Y2',
      '/agents/new',
      '/agents/agents',
      '/agents/runs',
      '/agents/home',
      '/agents/runtimes',
      '/agents/personal',
      '/agents/contents/abc',
      '/agents',
      '/agents/Not_A_Slug',
      '/agents/about',
      '/agents/integrations',
      '/agents/audits',
      '/agents/sessions',
    ]) {
      expect([page, isHostedAgentRoute(page)]).toEqual([page, false]);
    }
  });

  it('is never remembered as a shell’s page', () => {
    navigationStore.setState({
      view: 'server',
      lastRouteByView: { server: '/agents/audits' },
    });
    navigationStore
      .getState()
      .rememberRoute('/agents/exchange-desk?thread=slack-c9ba');
    expect(navigationStore.getState().lastRouteByView.server).toBe(
      '/agents/audits',
    );
    expect(isRememberableRoute('/agents/exchange-desk')).toBe(false);
    expect(isRememberableRoute('/agents/my')).toBe(true);
  });
});
