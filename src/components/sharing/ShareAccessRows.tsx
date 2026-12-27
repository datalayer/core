/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * The rows of the share panel: one shape for everybody who has access — a
 * face, a name, how they got it, their role, and what can be done.
 *
 * @module components/sharing/ShareAccessRows
 */

import type { JSX } from 'react';
import React from 'react';
import { KeyIcon, XIcon } from '@primer/octicons-react';
import { Box } from '@datalayer/primer-addons';
import { Button, IconButton, Text } from '@primer/react';
import { PrincipalAvatar } from '../principal/PrincipalAvatar';
import {
  formatPrincipalHandle,
  principalKey,
  type AccessLevelOption,
  type PrincipalCache,
  type PrincipalKind,
} from './sharingModel';

/** The face of a row, and the square an icon takes in its place. */
export const ROW_FACE = 28;

/** What a principal is called when nothing names it: never its identifier. */
const NAMELESS: Record<PrincipalKind, string> = {
  personal: 'Someone',
  team: 'A team',
  organization: 'An organization',
  agent: 'An agent',
};

export type PrincipalFace = {
  name: string;
  /** `@handle`, or empty when it is not known. */
  handle: string;
  avatarUrl?: string;
  accountHandle?: string;
};

/** The name, handle and picture of a principal, as the cache knows them. */
export function faceOf(
  kind: PrincipalKind,
  uid: string,
  cache: PrincipalCache,
  given: { displayName?: string; handle?: string; avatarUrl?: string } = {},
): PrincipalFace {
  const cached = cache[principalKey(kind, uid)] || {};
  const known = (value?: string) =>
    value && value.trim() && value.trim() !== uid ? value.trim() : '';
  const handle = known(cached.handle) || known(given.handle);
  const formatted = formatPrincipalHandle(kind, handle, cached.accountHandle);
  return {
    name:
      known(cached.displayName) ||
      known(given.displayName) ||
      formatted ||
      NAMELESS[kind],
    handle: formatted,
    avatarUrl: cached.avatarUrl || given.avatarUrl,
    accountHandle: cached.accountHandle,
  };
}

/** An icon where a face would be: a team of the space, an invite, a link. */
export function IconFace({
  icon: Icon,
  label,
  tone = 'muted',
}: {
  icon: React.ElementType;
  label?: string;
  tone?: 'muted' | 'accent' | 'success';
}): JSX.Element {
  return (
    <Box
      display="inline-flex"
      alignItems="center"
      justifyContent="center"
      width={ROW_FACE}
      height={ROW_FACE}
      borderRadius="50%"
      flexShrink={0}
      bg={tone === 'muted' ? 'canvas.subtle' : `${tone}.subtle`}
      color={tone === 'muted' ? 'fg.muted' : `${tone}.fg`}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <Icon size={14} />
    </Box>
  );
}

/** The face of a principal: a person's picture, a team's or an organization's mark, an agent's key. */
export function Face({
  kind,
  name,
  avatarUrl,
  size = ROW_FACE,
}: {
  kind: PrincipalKind;
  name: string;
  avatarUrl?: string;
  size?: number;
}): JSX.Element {
  if (kind === 'agent') {
    return <IconFace icon={KeyIcon} label="Agent" />;
  }
  return (
    <Box display="inline-flex" flexShrink={0} width={size} height={size}>
      <PrincipalAvatar
        kind={kind}
        avatarUrl={avatarUrl}
        alt={name}
        size={size}
      />
    </Box>
  );
}

const ONE_LINE = {
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
} as const;

/**
 * One row: a face, a name over how they got access, then what the caller
 * puts at the end (a role, a button). Fixed height, so nothing jumps when a
 * name arrives or a row is confirmed in place.
 */
export function AccessRow({
  face,
  name,
  mark,
  detail,
  highlighted = false,
  children,
  ...rest
}: {
  face: React.ReactNode;
  name: string;
  /** Said after the name, muted: “(you)”. */
  mark?: string;
  detail?: string;
  /** Just added or changed: tinted for a moment. */
  highlighted?: boolean;
  children?: React.ReactNode;
  [data: string]: unknown;
}): JSX.Element {
  return (
    <Box
      as="li"
      display="flex"
      alignItems="center"
      gap={2}
      px={2}
      minHeight="48px"
      borderRadius={2}
      bg={highlighted ? 'accent.subtle' : 'transparent'}
      sx={{
        listStyle: 'none',
        transition: 'background-color 600ms ease',
        '&:hover': highlighted ? undefined : { bg: 'canvas.subtle' },
        '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
      }}
      {...rest}
    >
      {face}
      <Box display="grid" flex={1} minWidth={0}>
        <Text
          title={name}
          sx={{ fontSize: 1, fontWeight: 600, lineHeight: '20px', ...ONE_LINE }}
        >
          {name}
          {mark && (
            <Text as="span" sx={{ fontWeight: 'normal', color: 'fg.muted' }}>
              {' '}
              {mark}
            </Text>
          )}
        </Text>
        {detail && (
          <Text
            title={detail}
            sx={{
              fontSize: 0,
              color: 'fg.muted',
              lineHeight: '16px',
              ...ONE_LINE,
            }}
          >
            {detail}
          </Text>
        )}
      </Box>
      <Box display="inline-flex" alignItems="center" gap={1} flexShrink={0}>
        {children}
      </Box>
    </Box>
  );
}

/** A role that cannot be changed here, where the menu of one that can would be. */
export function RoleText({
  children,
}: {
  children: React.ReactNode;
}): JSX.Element {
  return (
    <Text sx={{ fontSize: 1, color: 'fg.muted', px: 2, whiteSpace: 'nowrap' }}>
      {children}
    </Text>
  );
}

/**
 * A role, chosen in plain words. A native menu: it opens under the finger
 * and the keyboard alike, in the dialog and inside a page, and is quiet
 * until it is pointed at.
 */
export function RoleMenu({
  value,
  options,
  label,
  disabled = false,
  held,
  onChange,
  ...rest
}: {
  /** The level held; empty when several are (`held` says which). */
  value: string;
  options: readonly AccessLevelOption[];
  label: string;
  disabled?: boolean;
  /** What is held when it is not one of the options alone. */
  held?: string;
  onChange: (level: string) => void;
  [data: string]: unknown;
}): JSX.Element {
  const known = options.some(option => option.level === value);
  return (
    <Box
      as="select"
      aria-label={label}
      value={known ? value : ''}
      disabled={disabled}
      onChange={(event: React.ChangeEvent<HTMLSelectElement>) => {
        if (event.target.value) {
          onChange(event.target.value);
        }
      }}
      height="28px"
      px={1}
      borderRadius={2}
      color="fg.default"
      bg="transparent"
      sx={{
        font: 'inherit',
        fontSize: 1,
        border: '1px solid transparent',
        cursor: disabled ? 'default' : 'pointer',
        maxWidth: '160px',
        '&:hover:not(:disabled)': {
          borderColor: 'border.default',
          bg: 'canvas.default',
        },
        '&:focus-visible': {
          outline: '2px solid',
          outlineColor: 'accent.fg',
          outlineOffset: '-1px',
        },
        '&:disabled': { color: 'fg.muted', opacity: 1 },
        '& option': { color: 'fg.default', bg: 'canvas.overlay' },
      }}
      {...rest}
    >
      {!known && (
        <option value="" disabled>
          {held || 'Choose a role'}
        </option>
      )}
      {options.map(option => (
        <option key={option.level} value={option.level}>
          {option.label}
        </option>
      ))}
    </Box>
  );
}

/** Take somebody (or something) off the list. */
export function RemoveButton({
  label,
  disabled = false,
  onClick,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
}): JSX.Element {
  return (
    <IconButton
      icon={XIcon}
      aria-label={label}
      data-sharing-remove
      size="small"
      variant="invisible"
      disabled={disabled}
      onClick={onClick}
      sx={{ color: 'fg.muted' }}
    />
  );
}

/**
 * A step that cannot be taken back, asked where it was started: the row
 * becomes the question, with the safe answer under the focus.
 */
export function ConfirmInPlace({
  question,
  confirm,
  busy = false,
  onConfirm,
  onCancel,
  ...rest
}: {
  question: string;
  confirm: string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  [data: string]: unknown;
}): JSX.Element {
  return (
    <Box
      role="alertdialog"
      aria-label={question}
      display="flex"
      alignItems="center"
      gap={2}
      px={2}
      py={2}
      minHeight="48px"
      borderRadius={2}
      bg="danger.subtle"
      flexWrap="wrap"
      onKeyDown={(event: React.KeyboardEvent) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          onCancel();
        }
      }}
      {...rest}
    >
      <Text sx={{ fontSize: 1, flex: 1, minWidth: '200px' }}>{question}</Text>
      <Button size="small" onClick={onCancel} disabled={busy} autoFocus>
        Cancel
      </Button>
      <Button size="small" variant="danger" onClick={onConfirm} disabled={busy}>
        {confirm}
      </Button>
    </Box>
  );
}

/** Rows that are being read, in the shape the rows will take. */
export function RowsSkeleton({ rows = 3 }: { rows?: number }): JSX.Element {
  const bar = (width: string, height = 10) => (
    <Box width={width} height={height} borderRadius={2} bg="neutral.muted" />
  );
  return (
    <Box
      role="status"
      aria-label="Reading who has access"
      display="grid"
      data-sharing-skeleton
      sx={{
        animation: 'sharingPulse 1.4s ease-in-out infinite',
        '@keyframes sharingPulse': {
          '0%, 100%': { opacity: 1 },
          '50%': { opacity: 0.45 },
        },
        '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
      }}
    >
      {Array.from({ length: rows }, (_, index) => (
        <Box
          key={index}
          display="flex"
          alignItems="center"
          gap={2}
          px={2}
          minHeight="48px"
        >
          <Box
            width={ROW_FACE}
            height={ROW_FACE}
            borderRadius="50%"
            bg="neutral.muted"
            flexShrink={0}
          />
          <Box display="grid" gap={2} flex={1}>
            {bar(index % 2 === 0 ? '38%' : '30%')}
            {bar(index % 2 === 0 ? '22%' : '26%', 8)}
          </Box>
          {bar('64px')}
        </Box>
      ))}
    </Box>
  );
}
