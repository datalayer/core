/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { UserAvatar } from '../UserAvatar';
import { PrincipalAvatar } from '../../principal/PrincipalAvatar';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

/** Let the drawing's own module arrive, and React commit what it draws. */
async function settle(): Promise<void> {
  for (let i = 0; i < 50 && !container.querySelector('img'); i += 1) {
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 10));
    });
  }
}

/**
 * The avatars draw an emoji face with primer-addons' FluentEmoji (the
 * drawings and FluentEmoji's own tests are in primer-addons).
 */
describe('emoji faces on the avatars, in Fluent Emoji (LOOP T-20)', () => {
  it('draws an emoji face on its disc, in Fluent', async () => {
    await act(async () => {
      root.render(<UserAvatar avatar="emoji:🚀" size={72} square={false} />);
    });
    await settle();
    const disc = container.querySelector('[role="img"]') as HTMLElement;
    expect(disc.getAttribute('aria-label')).toBe('🚀');
    const img = disc.querySelector('img') as HTMLImageElement;
    expect(img.dataset.emoji).toBe('fluent');
    expect(img.getAttribute('width')).toBe(String(Math.round(72 * 0.6)));
    expect(disc.textContent).toBe('');
  });

  it("draws an application's emoji face at T-19's sizes", async () => {
    for (const size of [72, 40, 20]) {
      await act(async () => {
        root.render(
          <PrincipalAvatar kind="service" avatar="emoji:👀" size={size} />,
        );
      });
      await settle();
      const img = container.querySelector('img') as HTMLImageElement;
      expect(img.dataset.emoji).toBe('fluent');
      expect(Number(img.getAttribute('width'))).toBe(
        Math.max(12, Math.round(size * 0.62)),
      );
    }
  });
});
