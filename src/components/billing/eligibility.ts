/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * Whether work may be started under a billing entity: the rule the launch
 * picker enables an entry by.
 *
 * IAM answers `is_eligible` from what its reservation door would accept, for
 * every kind of account. For an entity AWS does not pay for, that door reads
 * the entity's own wallet and asks no plan — so credits in the wallet make it
 * eligible, personal, organization or team, on a paid plan or none. That is
 * said here as well as in IAM, so an IAM that still asked organizations for a
 * paid plan does not grey out an organization with credits to spend. An
 * entity AWS pays for has no wallet: IAM alone decides it, from the
 * subscription.
 */
export function isBillingEntityEligible({
  accountType,
  iamEligible,
  isAwsBilled,
  hasPositiveWallet,
  listedEligible,
  billedToOrganization = false,
}: {
  accountType: string;
  /** `is_eligible` from IAM's account details, when it answered one. */
  iamEligible?: boolean;
  isAwsBilled: boolean;
  hasPositiveWallet: boolean;
  /** Whether IAM's eligible-accounts listing named the entity. */
  listedEligible: boolean;
  /**
   * A team with no credits of its own, billed to its organization: it runs
   * for the team and the organization pays, so it is always offered.
   */
  billedToOrganization?: boolean;
}): boolean {
  if (accountType === 'team' && billedToOrganization) {
    return true;
  }
  if (typeof iamEligible === 'boolean') {
    return iamEligible || (!isAwsBilled && hasPositiveWallet);
  }
  return accountType === 'team' ? hasPositiveWallet : listedEligible;
}

/** Who pays for an entry of IAM's eligible-accounts listing. */
export type BillingPayer = {
  type: 'organization' | 'team' | 'user';
  uid: string;
};

/**
 * Who pays for an eligible-accounts entry other than the entry itself: the
 * organization a team with no credits of its own is billed to. `null` when
 * the entry pays for itself. The one place the field IAM names it is read.
 */
export function payerOf(entry: unknown): BillingPayer | null {
  const record = (entry ?? {}) as Record<string, unknown>;
  const uid = String(record.billed_to_account_uid ?? '').trim();
  if (!uid || uid === String(record.account_uid ?? '').trim()) {
    return null;
  }
  const type = String(record.billed_to_account_type ?? 'organization').trim();
  return {
    type: type === 'team' || type === 'user' ? type : 'organization',
    uid,
  };
}
