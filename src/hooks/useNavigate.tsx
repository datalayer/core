/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * Navigation for any host: React Router when the app runs under one, the
 * history API otherwise.
 *
 * One function, `navigate(to, …)`, with the click event as an optional second
 * argument. Pass it and a click behaves the way a browser link does: a plain
 * click navigates in place and stops the anchor's own navigation; a modifier
 * click (⌘, Ctrl, Shift, Alt) or a middle click opens the target in a new tab
 * — through the browser when the click was on a link to that target, through
 * `window.open` otherwise, so a button gets it too. `newTab` in the options
 * opens a new tab outright.
 *
 * `navigate.link(to)` gives the same navigation as a link's props, `{ href,
 * onClick }`, to spread on whatever is drawn as an anchor (`as="a"`, a
 * `NavList.Item`, an `ActionList.LinkItem`): a plain click navigates in place,
 * and the browser has a real address for *Open link in new tab*, a middle
 * click and a copied link.
 *
 * Every navigation that stays in this tab is also **recorded** against the
 * shell the reader is in ({@link state/substates/NavigationState}). That is
 * what lets a reader switch from Agentify back to Home and find the page they
 * left rather than a landing page, and it is done here — the one place every
 * navigation goes through — rather than in an effect per layout.
 *
 * @module hooks/useNavigate
 */

import { useCallback, useMemo } from 'react';
import { useLayoutStore } from '../state';
import { navigationStore } from '../state/substates/NavigationState';
import { iamStore } from '../state/substates/IAMState';
import { createNativeNavigate } from '../navigation/adapters/native';
// Import React Router hooks from our wrapper
import { useNavigateRR } from '../navigation/adapters/react-router';

export interface NavigateOptions {
  /** Replace the current history entry instead of pushing one. */
  replace?: boolean;
  /** History state to carry to the destination. */
  state?: unknown;
  /** Open the destination in a new tab and leave this one where it is. */
  newTab?: boolean;
  /**
   * Where the reader lands: the top of the page when unsaid or `true`; an
   * element, by its id (with or without its `#`), scrolled into view once
   * the page has it; `false` to leave the scroll where it is. The page and
   * every scroll panel marked `data-scroll-root` are scrolled, so a layout
   * that scrolls inside its own panel lands at the top too.
   */
  scroll?: boolean | string;
  /**
   * Close the layout's side portals on the way; on by default. Only the
   * history API host has them.
   */
  resetPortals?: boolean;
}

/**
 * The part of a click (or a key press, from a menu) the hook looks at. A
 * structural type, so React's synthetic events and DOM events both fit.
 */
export interface NavigateEvent {
  preventDefault: () => void;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  button?: number;
  currentTarget?: unknown;
  target?: unknown;
}

export type NavigateTarget = string | number;

/**
 * The call shapes accepted, old and new:
 * - `navigate(to, options?)`
 * - `navigate(to, event, options?)`
 * - `navigate(to, event, resetPortals, options?)` (legacy)
 * - `navigate(to, resetPortals, options?)` (legacy)
 */
export type Navigate = ((
  to: NavigateTarget,
  optionsOrEvent?: NavigateOptions | NavigateEvent | boolean,
  third?: boolean | NavigateOptions,
  fourth?: NavigateOptions,
) => void) & {
  /** A link's props to `to`: its address, and a click that navigates in place. */
  link: (to: string, options?: NavigateOptions) => NavigateLinkProps;
};

/** What `navigate.link(to)` gives: spread on an element drawn as an anchor. */
export interface NavigateLinkProps {
  href: string;
  onClick: (event: NavigateEvent) => void;
}

/** Whether `event` is a click meant to open a new tab or window. */
export function isNewTabClick(event: NavigateEvent): boolean {
  return (
    !!event.metaKey ||
    !!event.ctrlKey ||
    !!event.shiftKey ||
    !!event.altKey ||
    event.button === 1
  );
}

/** The absolute URL `to` names from the current page. */
const resolveUrl = (to: string): string =>
  new URL(to, window.location.href).href;

/** Open `to` in a new tab, without handing it this window. */
export function openInNewTab(to: string): void {
  window.open(resolveUrl(to), '_blank', 'noopener,noreferrer');
}

/**
 * Whether `event` happened on a link whose `href` already is `to`: then the
 * browser opens the new tab itself, and nothing needs doing.
 */
function isLinkTo(event: NavigateEvent, to: string): boolean {
  const origin = (event.currentTarget ?? event.target) as
    { closest?: (selector: string) => Element | null } | null | undefined;
  const anchor =
    origin && typeof origin.closest === 'function'
      ? origin.closest('a[href]')
      : null;
  if (!anchor) {
    return false;
  }
  try {
    return resolveUrl(anchor.getAttribute('href') ?? '') === resolveUrl(to);
  } catch {
    return false;
  }
}

/**
 * The scroll panels a layout marks, beside the page itself: `data-scroll-root`,
 * or the `dla-scroll-root` class for a component that passes a class name but
 * no data attribute (Primer's `PageLayout.Content`, whose own element is the
 * one that scrolls).
 */
const scrollRoots = (): HTMLElement[] =>
  Array.from(
    document.querySelectorAll<HTMLElement>(
      '[data-scroll-root], .dla-scroll-root',
    ),
  );

const nextFrame = (run: () => void): void => {
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(run);
  } else {
    setTimeout(run, 16);
  }
};

/** How many frames an element is waited for: a page loaded lazily takes a few. */
const ARRIVAL_FRAMES = 60;

/**
 * Scroll on arrival: to the top (`undefined` or `true`), to an element by
 * its id (a string, `#` or not), or nowhere (`false`). Done now and again
 * on the next frames, since the page navigated to renders after the call
 * and a layout's panel keeps its scroll across pages.
 */
export function scrollOnArrival(target: boolean | string | undefined): void {
  if (target === false || typeof document === 'undefined') {
    return;
  }
  const id = typeof target === 'string' ? target.replace(/^#/, '') : '';
  if (!id) {
    const toTop = () => {
      window.scrollTo(0, 0);
      document.body.scrollTop = 0;
      document.documentElement.scrollTop = 0;
      for (const root of scrollRoots()) {
        root.scrollTop = 0;
      }
    };
    toTop();
    let frames = 0;
    const again = () => {
      toTop();
      if (++frames < 2) {
        nextFrame(again);
      }
    };
    nextFrame(again);
    return;
  }
  let tries = 0;
  const attempt = () => {
    const element = document.getElementById(id);
    if (element) {
      element.scrollIntoView({ block: 'start' });
      return;
    }
    if (++tries < ARRIVAL_FRAMES) {
      nextFrame(attempt);
    }
  };
  attempt();
}

const isEvent = (value: unknown): value is NavigateEvent =>
  !!value && typeof (value as NavigateEvent).preventDefault === 'function';

function parseCall(
  optionsOrEvent: NavigateOptions | NavigateEvent | boolean | undefined,
  third: boolean | NavigateOptions | undefined,
  fourth: NavigateOptions | undefined,
): { event?: NavigateEvent; options: NavigateOptions } {
  if (isEvent(optionsOrEvent)) {
    const options =
      typeof third === 'boolean'
        ? { resetPortals: third, ...(fourth ?? {}) }
        : { ...(third ?? {}), ...(fourth ?? {}) };
    return { event: optionsOrEvent, options };
  }
  if (typeof optionsOrEvent === 'boolean') {
    return {
      options: {
        resetPortals: optionsOrEvent,
        ...(typeof third === 'object' ? third : {}),
        ...(fourth ?? {}),
      },
    };
  }
  return { options: { ...(optionsOrEvent ?? {}) } };
}

export const useNavigate = (): Navigate => {
  const layoutStore = useLayoutStore();

  // Detect environment
  const isNextJs =
    typeof window !== 'undefined' && !!(window as any).__NEXT_DATA__;
  const isClient = typeof window !== 'undefined';

  // React Router's navigate when the app runs under a Router, else nothing.
  let rrNavigate: ReturnType<typeof useNavigateRR> | null = null;
  if (!isNextJs && useNavigateRR && isClient) {
    try {
      // eslint-disable-next-line react-hooks/rules-of-hooks
      rrNavigate = useNavigateRR();
    } catch {
      // Not in a Router context
    }
  }

  const nativeNavigate = useMemo(() => createNativeNavigate(), []);

  const go = useCallback(
    (
      to: NavigateTarget,
      optionsOrEvent?: NavigateOptions | NavigateEvent | boolean,
      third?: boolean | NavigateOptions,
      fourth?: NavigateOptions,
    ) => {
      if (typeof window === 'undefined') {
        return;
      }
      const { event, options } = parseCall(optionsOrEvent, third, fourth);

      // History navigation (e.g. -1 to go back).
      if (typeof to === 'number') {
        event?.preventDefault();
        if (rrNavigate) {
          rrNavigate(to);
        } else {
          window.history.go(to);
        }
        return;
      }

      // A new tab was asked for with the click. A link to that very place
      // gets it from the browser; a button, or a link elsewhere, from us.
      if (event && isNewTabClick(event)) {
        if (!isLinkTo(event, to)) {
          event.preventDefault();
          openInNewTab(to);
        }
        return;
      }
      if (options.newTab) {
        event?.preventDefault();
        openInNewTab(to);
        return;
      }

      event?.preventDefault();
      scrollOnArrival(options.scroll);

      // Where the reader is now, for the shell they are in. A new tab and a
      // step back through history are both already past by here. Only for
      // somebody signed in: the shells are theirs, and a page a visitor read
      // signed out (`/features`) would otherwise come back as the Platform's
      // last page after they sign in.
      if (iamStore.getState().user) {
        navigationStore.getState().rememberRoute(to);
      }

      if (rrNavigate) {
        rrNavigate(to, { replace: options.replace, state: options.state });
        return;
      }

      if (options.resetPortals !== false) {
        layoutStore.resetLeftPortal();
        layoutStore.resetRightPortal();
      }
      nativeNavigate(to, {
        replace: options.replace,
        state: options.state,
        // Scrolled above, after the page has rendered.
        scroll: false,
      });
    },
    [rrNavigate, nativeNavigate, layoutStore],
  );

  return useMemo<Navigate>(
    () =>
      Object.assign(go, {
        link: (to: string, options?: NavigateOptions): NavigateLinkProps => ({
          href: to,
          onClick: (event: NavigateEvent) => go(to, event, options),
        }),
      }),
    [go],
  );
};

export default useNavigate;
