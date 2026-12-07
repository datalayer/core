/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

import { describe, expect, it } from 'vitest';
import { getConsumptionDuration, getConsumptionProgress } from '../consumption';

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
