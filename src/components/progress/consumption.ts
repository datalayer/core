/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * Compute the total consumption duration in seconds.
 * When `expiredAt` is undefined, duration is elapsed time since `startedAt`.
 */
export function getConsumptionDuration(
  startedAt: number,
  expiredAt?: number,
  nowSeconds = Date.now() / 1000,
): number {
  // A runtime whose start is not known yet has consumed nothing we can count.
  if (!Number.isFinite(startedAt) || startedAt <= 0) {
    return 0;
  }
  if (expiredAt !== undefined) {
    return Math.max(0, expiredAt - startedAt);
  }
  return Math.max(0, nowSeconds - startedAt);
}

/**
 * Compute credit consumption progress (0-100).
 * Mirrors ConsumptionBar logic:
 * - if no `expiredAt`, progress is 100
 * - otherwise progress is elapsed / duration clamped to [0, 100]
 */
export function getConsumptionProgress(
  startedAt: number,
  expiredAt?: number,
  nowSeconds = Date.now() / 1000,
): number {
  if (expiredAt === undefined) {
    return 100;
  }
  const duration = getConsumptionDuration(startedAt, expiredAt, nowSeconds);
  if (duration <= 0) {
    return 100;
  }
  const progress = ((nowSeconds - startedAt) / duration) * 100;
  return Math.min(Math.max(0, progress), 100);
}

/**
 * What the bar's tooltip says: the runtime's state first (always on, its
 * phase), then its time and credits. A paused runtime consumes nothing; one
 * with no end says what it consumed so far, never a time left.
 */
export function consumptionTitle(facts: {
  phase?: string;
  alwaysOn?: boolean;
  paused: boolean;
  ends: boolean;
  known: boolean;
  left: string;
  spent: number;
  total: number;
}): string {
  const state = [
    facts.alwaysOn ? 'Always on' : '',
    facts.phase
      ? facts.phase.charAt(0).toUpperCase() + facts.phase.slice(1)
      : '',
  ].filter(Boolean);
  const usage = facts.paused
    ? 'no credits consumed while paused'
    : facts.ends
      ? `${facts.left} left, ${facts.spent.toFixed(2)} / ${facts.total.toFixed(2)} credits`
      : facts.known
        ? `never expires, ${facts.total.toFixed(2)} credits consumed so far`
        : 'reading its credits';
  return [...state, usage].join(' · ');
}
