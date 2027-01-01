/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

export * from '../principal/Principal';
export * from '../principal/PrincipalAvatar';
export * from '../principal/PrincipalBadge';
export * from '../principal/PrincipalBanner';
export {
  buildPrincipalProfilePath,
  PrincipalDetailsOverlay,
} from '../principal/PrincipalDetailsOverlay';
export type { PrincipalDetailsOverlayProps } from '../principal/PrincipalDetailsOverlay';
export * from '../principal/PrincipalSwitcherMenu';
export * from './sandboxSharing';
export * from './ShareAccessComponent';
export {
  DEFAULT_ACCESS_LEVELS,
  LINK_EXPIRY_OPTIONS,
  SHARING_NOT_MANAGED,
  buildAclEntries,
  canManageSharing,
  expiryLabelOf,
  extractOwnerPrincipals,
  hydrateAccessFromSharing,
  iamPrincipalTypesOf,
  inheritedLabelOf,
  isInvitableEmail,
  isPublicSharing,
  outsideRefusalOf,
  parseSharingInvite,
  parseSharingLink,
  sharingBeyondAccountsOf,
  sharingInheritedOf,
  sharingPayloadOf,
  withPrincipalLevel,
} from './sharingModel';
export type {
  AccessLevelOption,
  ItemAccessLevel,
  ShareAccessTransport,
  SharingBeyondAccounts,
  SharingBoundary,
  SharingExposure,
  SharingInherited,
  SharingInvite,
  SharingLink,
  SharingPayload,
} from './sharingModel';
export * from './SharingEditor';
