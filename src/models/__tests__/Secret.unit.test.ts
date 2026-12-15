/*
 * Copyright (c) 2023-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * A secret read from the list has no value: the service gives a value only
 * for one secret read by its id. Both must serialise, or whoever draws the
 * list (the VS Code extension's Settings view) draws nothing.
 */

import { describe, expect, it } from 'vitest';
import { SecretDTO, type SecretData } from '../Secret';
import type { DatalayerCoreClient } from '../../client';

const client = {} as DatalayerCoreClient;
const listed: SecretData = {
  uid: '01SECRET',
  variant_s: 'token',
  name_s: 'A_TOKEN',
  description_t: 'A token.',
};

describe('SecretDTO.toJSON', () => {
  it('serialises a secret of the list, which carries no value', () => {
    const json = new SecretDTO(listed, client).toJSON();
    expect(json).toEqual({
      uid: '01SECRET',
      variant: 'token',
      name: 'A_TOKEN',
      description: 'A token.',
    });
    expect('value' in json).toBe(false);
  });

  it('carries the value of a secret read by its id, as it is', () => {
    const secret = new SecretDTO({ ...listed, value_s: 'as written' }, client);
    expect(secret.value).toBe('as written');
    expect(secret.toJSON().value).toBe('as written');
  });

  it('still refuses a secret whose name is missing', () => {
    const { name_s: _name, ...nameless } = listed;
    expect(() =>
      new SecretDTO(nameless as SecretData, client).toJSON(),
    ).toThrow(/name/);
  });
});
