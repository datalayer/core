/*
 * Copyright (c) 2023-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * Truncate: one line of text, cut by an ellipsis at a width, the whole text in
 * its tooltip — Primer's `Truncate`
 * (packages/react/src/Truncate/Truncate.tsx), drawn on Primer Addons' `Box`.
 *
 * What it adds: its `sx` is a real `sx`. Primer's own drops what its CSS module
 * does not foresee — a container query among them, so a header's description
 * could not leave a row too short to say it and showed its first letter
 * ("W…"). Here the base styles and the caller's `sx` are one object, nested
 * selectors, `@media` and `@container` included. Everything else is Primer's:
 * `title` (required), `inline`, `expandable` and `maxWidth` (125px by default),
 * `as`.
 *
 * @module components/truncate/Truncate
 */

import {
  forwardRef,
  type CSSProperties,
  type ElementType,
  type ReactNode,
} from 'react';
import { Box } from '@datalayer/primer-addons';

/** Styles as `sx` takes them: nested selectors, `@media` and `@container` included. */
export type TruncateSx = Record<string, unknown>;

export type TruncateProps = {
  /** The whole text, shown in the tooltip. */
  title: string;
  /** Drawn inline (`inline-block`), beside other text; else as its parent's `display`. */
  inline?: boolean;
  /** Shows the whole text on hover. */
  expandable?: boolean;
  /** The width it is cut at: pixels when a number, any CSS length when a string; 125px by default. */
  maxWidth?: number | string;
  /** The element drawn. */
  as?: ElementType;
  /** Styles, merged over the base ones. */
  sx?: TruncateSx;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
  /** `data-*`, `aria-*`, `id` and the other attributes, passed through. */
  [attribute: `data-${string}` | `aria-${string}`]: unknown;
  id?: string;
};

/** The base styles: Primer's CSS module, as `sx`. */
export const TRUNCATE_SX: TruncateSx = {
  display: 'inherit',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  maxWidth: 'var(--truncate-max-width)',
  '&[data-expandable]:hover': { maxWidth: '10000px' },
  '&[data-inline]': { display: 'inline-block', verticalAlign: 'top' },
};

/** The `--truncate-max-width` a `maxWidth` gives. */
export const truncateMaxWidth = (
  maxWidth: number | string | undefined,
): string | undefined =>
  typeof maxWidth === 'number'
    ? `${maxWidth}px`
    : typeof maxWidth === 'string'
      ? maxWidth
      : undefined;

export const Truncate = forwardRef<HTMLElement, TruncateProps>(
  function Truncate(
    {
      as = 'div',
      children,
      className,
      title,
      inline,
      expandable,
      maxWidth = 125,
      style,
      sx,
      ...rest
    },
    ref,
  ) {
    return (
      <Box
        as={as}
        {...rest}
        ref={ref}
        className={className}
        // Data attributes only when set, as Primer's (`data-inline={undefined}` draws none).
        data-expandable={expandable ? '' : undefined}
        data-inline={inline ? '' : undefined}
        title={title}
        style={
          {
            ...style,
            ['--truncate-max-width' as string]: truncateMaxWidth(maxWidth),
          } as CSSProperties
        }
        sx={{ ...TRUNCATE_SX, ...sx }}
      >
        {children}
      </Box>
    );
  },
);

Truncate.displayName = 'Truncate';

export default Truncate;
