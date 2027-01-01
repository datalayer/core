/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

export const asToken = (s: any): IIAMToken => {
  return {
    id: s.uid,
    variant: s.variant_s,
    name: s.name_s,
    expirationDate: new Date(s.expiration_ts_dt),
    description: s.description_t,
    value: s.value_s,
    // IAM writes it as the key is used; a key never used has none.
    lastUsedDate: s.last_used_ts_dt ? new Date(s.last_used_ts_dt) : undefined,
  };
};

export type IIAMTokenVariant =
  'secret' | 'publishable' | 'restricted' | 'temporary';

export type IIAMToken = {
  id: string;
  variant: IIAMTokenVariant;
  name: string;
  description: string;
  value: string;
  expirationDate: Date;
  /** When the key was last used, to within five minutes; absent for a key never used. */
  lastUsedDate?: Date;
};

export default IIAMToken;
