/*
 * Copyright (c) 2023-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * @vitest-environment jsdom
 */

import React from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { TRUNCATE_SX, Truncate, truncateMaxWidth } from '../truncate';

afterEach(cleanup);

/** Every CSS rule the page holds, text and CSSOM alike (styled-components inserts rules in jsdom). */
const allCss = (): string =>
  [
    ...Array.from(document.querySelectorAll('style')).map(
      node => node.textContent ?? '',
    ),
    ...Array.from(document.styleSheets).flatMap(sheet => {
      try {
        return Array.from(sheet.cssRules).map(rule => rule.cssText);
      } catch {
        return [];
      }
    }),
  ].join('\n');

describe('Truncate', () => {
  it('draws one line cut at its width, the whole text in its tooltip, as Primer does', () => {
    const { container } = render(
      <Truncate title="Work with Odoo accounting">
        Work with Odoo accounting
      </Truncate>,
    );
    const node = container.firstElementChild as HTMLElement;
    expect(node.tagName).toBe('DIV');
    expect(node.getAttribute('title')).toBe('Work with Odoo accounting');
    expect(node.style.getPropertyValue('--truncate-max-width')).toBe('125px');
    expect(node.hasAttribute('data-inline')).toBe(false);
    expect(TRUNCATE_SX).toMatchObject({
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
    });
  });

  it('takes inline, expandable, a CSS length and another element', () => {
    const { container } = render(
      <Truncate
        as="span"
        title="t"
        inline
        expandable
        maxWidth="100%"
        data-test-id="x"
      >
        t
      </Truncate>,
    );
    const node = container.firstElementChild as HTMLElement;
    expect(node.tagName).toBe('SPAN');
    expect(node.hasAttribute('data-inline')).toBe(true);
    expect(node.hasAttribute('data-expandable')).toBe(true);
    expect(node.getAttribute('data-test-id')).toBe('x');
    expect(node.style.getPropertyValue('--truncate-max-width')).toBe('100%');
    expect(truncateMaxWidth(undefined)).toBeUndefined();
  });

  it('keeps what its sx says, a container query included — what Primer’s dropped', () => {
    const { container } = render(
      <Truncate
        title="d"
        maxWidth="100%"
        sx={{
          color: 'fg.muted',
          '@container (max-width: 480px)': { display: 'none' },
        }}
      >
        d
      </Truncate>,
    );
    expect(container.firstElementChild).toBeTruthy();
    const css = allCss();
    expect(css).toContain('@container (max-width: 480px)');
    expect(css).toMatch(/text-overflow:\s*ellipsis/);
  });
});
