/*
 * Copyright (c) 2023-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

vi.mock('../../../hooks', () => ({
  useNavigate: () => () => undefined,
}));

import { PrincipalDetailsCard } from '../PrincipalDetailsOverlay';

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

const person = {
  kind: 'personal' as const,
  uid: '01JV1VE1T5VG22Z05F6EFBMW8E',
  displayName: 'Ada Lovelace',
  handle: 'ada',
  firstName: 'Ada',
  lastName: 'Lovelace',
  origin: 'datalayer',
};

describe('the principal card and the emoji', () => {
  it("shows a person's emoji beside the name and in an Emoji row", async () => {
    await act(async () =>
      root.render(<PrincipalDetailsCard {...person} emoji="👩🏽‍💻" />),
    );
    expect(container.querySelectorAll('[aria-label="Emoji 👩🏽‍💻"]')).toHaveLength(
      1,
    );
    const labels = Array.from(container.querySelectorAll('span, div, p'))
      .map(node => node.textContent)
      .filter(Boolean);
    expect(labels).toContain('Emoji');
    expect(container.textContent).toContain('Ada Lovelace👩🏽‍💻');
  });

  it('says N/A when the person has none, and puts nothing beside the name', async () => {
    await act(async () =>
      root.render(<PrincipalDetailsCard {...person} emoji="" />),
    );
    expect(container.querySelector('[aria-label^="Emoji "]')).toBeNull();
    expect(container.textContent).toContain('EmojiN/A');
  });

  it('shows no emoji for an organization', async () => {
    await act(async () =>
      root.render(
        <PrincipalDetailsCard
          kind="organization"
          uid="o1"
          displayName="Datalayer"
          handle="datalayer"
          emoji="🚀"
        />,
      ),
    );
    expect(container.querySelector('[aria-label^="Emoji "]')).toBeNull();
    expect(container.textContent).not.toContain('Emoji');
  });
});
