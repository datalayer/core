/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

import { describe, expect, it } from 'vitest';
import {
  consumptionTitle,
  getConsumptionDuration,
  getConsumptionProgress,
} from '../consumption';

describe('a runtime’s consumption', () => {
  it('counts from its start', () => {
    expect(getConsumptionDuration(100, 160)).toBe(60);
    expect(getConsumptionDuration(100, undefined, 130)).toBe(30);
    expect(getConsumptionProgress(100, 200, 150)).toBe(50);
  });

  it('counts nothing while its start is not known (never NaN, which no date can format)', () => {
    expect(getConsumptionDuration(Number.NaN)).toBe(0);
    expect(getConsumptionDuration(Number.NaN, 200)).toBe(0);
    expect(getConsumptionDuration(0, 200)).toBe(0);
    expect(getConsumptionProgress(Number.NaN, 200)).toBe(100);
  });
});

describe('the consumption bar’s tooltip', () => {
  const facts = {
    paused: false,
    ends: false,
    known: true,
    left: '0s',
    spent: 3,
    total: 3,
  };

  it('says a running always-on runtime never expires, and no time left', () => {
    expect(
      consumptionTitle({ ...facts, phase: 'running', alwaysOn: true }),
    ).toBe('Always on · Running · never expires, 3.00 credits consumed so far');
  });

  it('says a paused runtime consumes nothing', () => {
    expect(
      consumptionTitle({
        ...facts,
        phase: 'paused',
        paused: true,
        known: false,
      }),
    ).toBe('Paused · no credits consumed while paused');
  });

  it('says the time left of a runtime with an end', () => {
    expect(
      consumptionTitle({
        ...facts,
        phase: 'running',
        ends: true,
        left: '2h',
        spent: 1,
        total: 4,
      }),
    ).toBe('Running · 2h left, 1.00 / 4.00 credits');
  });

  it('says its credits are being read while a running one is not known', () => {
    expect(consumptionTitle({ ...facts, known: false })).toBe(
      'reading its credits',
    );
  });
});
