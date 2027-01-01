/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

import type { JSX } from 'react';
import { useEffect, useMemo, useState } from 'react';
import { useInterval } from 'usehooks-ts';
import { ProgressBar, Tooltip, Button } from '@primer/react';
import { Box } from '@datalayer/primer-addons';
import {
  consumptionTitle,
  getConsumptionDuration,
  getConsumptionProgress,
} from './consumption';

const CRITICAL_LEVEL = 90;

const WARNING_LEVEL = 75;

/**
 * Format seconds into a human-friendly string (e.g., "2h 15m", "45m", "30s")
 */
function formatTimeRemaining(seconds: number): string {
  if (seconds < 0) return '0s';
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (hours > 0) {
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  }
  if (minutes > 0) {
    return secs > 0 && minutes < 5 ? `${minutes}m ${secs}s` : `${minutes}m`;
  }
  return `${secs}s`;
}

/**
 * Consumption progress bar properties
 */
export interface IConsumptionBarProps {
  /**
   * Credits burning rate per second
   */
  burningRate: number;
  /**
   * Consumption start timestamp
   */
  startedAt: number;
  /**
   * Consumption expiration timestamp
   */
  expiredAt?: number;
  /**
   * Where the runtime is in its life, as the runtimes service says it
   * (`running`, `paused`…): said in the tooltip. A paused one consumes
   * nothing: its bar stands still, in the theme's muted accent.
   */
  phase?: string;
  /**
   * Whether the runtime is always on: said in the tooltip.
   */
  alwaysOn?: boolean;
  /**
   * Progress bar refresh interval in milliseconds
   */
  refreshInterval?: number;
  /**
   * Component CSS styles
   */
  style?: React.CSSProperties;
  /**
   * Callback on progress bar click event
   */
  onClick?: () => void;
  /**
   * Callback on progress update.
   *
   * Progress is a percentage between 0 and 100.
   * Duration is the kernel max duration in seconds.
   */
  onUpdate?: (progress: number, duration: number) => void;
  /**
   * Paddings of the indicator, each defaulting to what the button wears
   * today. `0` collapses a side entirely — a host laying the bar out on a
   * grid of its own passes zeros and spaces it itself.
   */
  paddingLeft?: number | string;
  paddingRight?: number | string;
  paddingTop?: number | string;
  paddingBottom?: number | string;
}

/**
 * Consumption progress bar
 */
export function ConsumptionBar(props: IConsumptionBarProps): JSX.Element {
  const {
    expiredAt,
    startedAt,
    burningRate,
    phase,
    alwaysOn,
    onClick,
    onUpdate,
    refreshInterval = 2000,
    style,
    paddingLeft,
    paddingRight,
    paddingTop,
    paddingBottom,
  } = props;
  const duration = useMemo(
    () => getConsumptionDuration(startedAt, expiredAt),
    [expiredAt, startedAt],
  );
  const [progress, setProgress] = useState<number>(
    getConsumptionProgress(startedAt, expiredAt),
  );

  useEffect(() => {
    if (onUpdate) {
      onUpdate(progress, duration);
    }
  }, [onUpdate, progress, duration]);

  useInterval(() => {
    if (expiredAt) {
      setProgress(getConsumptionProgress(startedAt, expiredAt));
    }
  }, refreshInterval);
  // A bar with an end fills as its time passes. Without one it stands still
  // in the theme's accent, running, and in the muted accent, paused; it moves,
  // grey, only while a running one's amount is not known yet.
  const paused = phase === 'paused' || phase === 'pausing';
  const known =
    Number.isFinite(startedAt) && startedAt > 0 && Number.isFinite(burningRate);
  const still = paused || known;
  const bg = paused
    ? 'accent.muted'
    : expiredAt
      ? progress! > CRITICAL_LEVEL
        ? 'danger.emphasis'
        : progress! > WARNING_LEVEL
          ? 'severe.emphasis'
          : 'success.emphasis'
      : known
        ? 'accent.emphasis'
        : 'neutral.emphasis';
  const burntCredits = duration * burningRate;
  const secondsRemaining = (1 - progress / 100) * duration;
  const title = consumptionTitle({
    phase,
    alwaysOn,
    paused,
    ends: Boolean(expiredAt),
    known,
    left: formatTimeRemaining(secondsRemaining),
    spent: (progress / 100) * burntCredits,
    total: burntCredits,
  });
  return (
    <>
      <Tooltip text={title}>
        <Button
          variant="invisible"
          onClick={onClick}
          onKeyDown={
            onClick
              ? event => {
                  if (event.key === 'Enter' || event.key === 'Space') {
                    onClick();
                  }
                }
              : undefined
          }
          tabIndex={onClick ? 0 : -1}
          sx={{
            cursor: onClick ? 'pointer' : 'default',
            // Only the sides that were asked for: an absent padding keeps
            // the button's own.
            ...(paddingLeft !== undefined ? { paddingLeft } : {}),
            ...(paddingRight !== undefined ? { paddingRight } : {}),
            ...(paddingTop !== undefined ? { paddingTop } : {}),
            ...(paddingBottom !== undefined ? { paddingBottom } : {}),
          }}
        >
          <Box width="70px">
            <ProgressBar
              style={style}
              animated={!expiredAt && !still}
              bg={bg}
              progress={progress}
            />
          </Box>
        </Button>
      </Tooltip>
    </>
  );
}
