/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

import { Profile } from './Profile';

/**
 * Request payload for user login
 * @interface LoginRequest
 *
 * Must provide either:
 * - handle + password for credential-based authentication
 * - token for token-based authentication
 *
 * Both methods cannot be used simultaneously.
 */
export interface LoginRequest {
  /** User handle (username/email) for credential-based authentication */
  handle?: string;
  /** User's password for credential-based authentication */
  password?: string;
  /** Authentication token for token-based authentication */
  token?: string;
}

/**
 * Response from a successful login request
 * @interface LoginResponse
 */
export interface LoginResponse {
  /** Whether the request was successful */
  success: boolean;
  /** Response message from the server */
  message: string;
  /** User information for the authenticated user */
  user: {
    /** ISO 8601 timestamp of when the user was created */
    creation_ts_dt: string;
    /** Unique identifier for the user */
    id: string;
    /** ISO 8601 timestamp of when the user requested to join */
    join_request_ts_dt: string;
    /** ISO 8601 timestamp of when the user joined */
    join_ts_dt: string;
    /** ISO 8601 timestamp of when the user was last updated */
    last_update_ts_dt: string;
    /** Origin of the user account */
    origin_s: string;
    /** Type of the entity */
    type_s: string;
    /** Alternative unique identifier (UUID format) */
    uid: string;
    /** User's email address */
    email_s: string;
    /** User's first name */
    first_name_t: string;
    /** User's handle or identifier */
    handle_s: string;
    /** User's last name */
    last_name_t: string;
    /** Additional fields that may be present in the response */
    [key: string]: any;
  };
  /** JWT token for API authentication */
  token: string;
}

/**
 * Response from the /me endpoint containing current user information
 * @interface UserMeResponse
 */
export interface UserMeResponse {
  /** Whether the request was successful */
  success: boolean;
  /** Response message from the server */
  message: string;
  /** Current user's profile information */
  me: {
    /** Unique identifier (full ID) for the user */
    id: string;
    /** Unique identifier (UID) for the user */
    uid: string;
    /** User handle (username) */
    handle_s: string;
    /** Email address of the user (may be empty string) */
    email_s: string;
    /** First name of the user (may be empty string) */
    first_name_t: string;
    /** Last name of the user (may be empty string) */
    last_name_t: string;
    /** Avatar URL for the user (may be empty string) */
    avatar_url_s: string;
    avatar_icon_s?: string;
    banner_s?: string;
    /** The one emoji shown beside the name; absent or empty when unset. */
    emoji_s?: string;
    /** Array of roles assigned to the user */
    roles_ss: string[];
    /** Allow additional fields that may come from the server */
    [key: string]: any;
  };
}

/**
 * Response from the /whoami endpoint
 * @interface WhoAmIResponse
 */
export interface WhoAmIResponse {
  /** Whether the request was successful */
  success: boolean;
  /** Response message from the server */
  message: string;
  /** User profile information */
  profile: Profile;
}

/**
 * Response from the /memberships endpoint
 * @interface MembershipsResponse
 */
export interface MembershipsResponse {
  /** Whether the request was successful */
  success: boolean;
  /** Response message from the server */
  message: string;
  /** User profile information */
  profile: Profile;
  /** Memberships information */
  memberships: any[];
}

/**
 * A principal (self / member organization / member team) the authenticated
 * user can share artifacts with.
 */
export interface ShareablePrincipal {
  kind: 'personal' | 'organization' | 'team';
  uid: string;
  handle: string;
  name?: string | null;
  description?: string | null;
  email?: string | null;
  /** The person's one emoji (kind personal); empty when unset. */
  emoji?: string | null;
  avatar_url?: string | null;
  avatar_icon?: string | null;
  banner?: string | null;
  /** Parent organization UID — set when kind === 'team'. */
  organization_uid?: string | null;
  /** Parent organization handle — set when kind === 'team'. */
  organization_handle?: string | null;
}

/**
 * Response from the /principals/shareable endpoint.
 */
export interface ShareablePrincipalsResponse {
  success: boolean;
  message?: string;
  principals: ShareablePrincipal[];
}

export interface PrincipalSearchUser {
  uid: string;
  handle_s: string;
  first_name_t?: string;
  last_name_t?: string;
  display_name_t?: string;
  display_name?: string;
  origin_s?: string;
  origin?: string;
  avatar_url_s?: string;
  avatarUrl?: string;
  avatar_icon_s?: string;
  avatarIcon?: string;
  banner_s?: string;
  banner?: string;
  /** The one emoji shown beside the name; absent or empty when unset. */
  emoji_s?: string;
  emoji?: string;
  [key: string]: any;
}

export interface PrincipalSearchTeam {
  uid: string;
  handle_s: string;
  name_t?: string;
  description_t?: string;
  organization_uid?: string;
  organization_handle_s?: string;
  avatar_icon_s?: string;
  banner_s?: string;
  [key: string]: any;
}

export interface PrincipalSearchOrganization {
  uid: string;
  handle_s: string;
  name_t?: string;
  description_t?: string;
  [key: string]: any;
}

export interface PrincipalSearchResponseData {
  users: PrincipalSearchUser[];
  teams: PrincipalSearchTeam[];
  organizations: PrincipalSearchOrganization[];
  principalTypes: string[];
  total: number;
}

/**
 * What IAM answers a principals search with: its envelope and, beside it at
 * the top level, what was found. IAM's `DataResponse` spreads its payload
 * there: there is no `data` field.
 */
export interface PrincipalSearchResponse extends PrincipalSearchResponseData {
  success: boolean;
  message: string;
}
