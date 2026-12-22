/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * User model for the Datalayer Client with rich functionality.
 *
 * @module models/UserDTO
 */

import { validateJSON } from '../api/utils/validation';

/**
 * Represents a user in the Datalayer platform
 * @interface UserData
 */
export interface UserData {
  /** uuid for the user */
  id: string;
  /** ulid for the user */
  uid: string;
  /** User's handle or nickname */
  handle_s: string;
  /** User's email address */
  email_s: string;
  /** User's first name */
  first_name_t: string;
  /** User's last name */
  last_name_t: string;
  /** Display name shown in the UI */
  avatar_url_s: string;
  avatar_icon_s?: string;
  banner_s?: string;
  /** The one emoji shown beside the name; absent or empty when unset. */
  emoji_s?: string;
  /** Additional fields that may be present in the response */
  [key: string]: any;
}

export interface UserJSON {
  /** uuid for the user */
  id: string;
  /** ulid for the user */
  uid: string;
  /** First name of the user */
  firstName: string;
  /** Last name of the user */
  lastName: string;
  /** Display name of the user */
  displayName: string;
  /** Email address of the user */
  email: string;
  /** Description of the user */
  handle: string;
  /** URL to the user's avatar image */
  avatarUrl: string;
  avatarIcon?: string;
  banner?: string;
  /** The one emoji shown beside the name; empty when unset. */
  emoji: string;
}

/**
 * User model representing a Datalayer platform user.
 * Provides rich functionality for accessing user data and authentication providers.
 */
export class UserDTO {
  protected _data: UserData;

  /**
   * Create a User instance.
   *
   * @param data - User data from API
   */
  constructor(data: UserData) {
    this._data = data;
  }

  // Basic properties
  get id(): string {
    return this._data.id;
  }

  get uid(): string {
    return this._data.uid;
  }

  get email(): string {
    return this._data.email_s;
  }

  get handle(): string {
    return this._data.handle_s;
  }

  get firstName(): string {
    return this._data.first_name_t;
  }

  get lastName(): string {
    return this._data.last_name_t;
  }

  get displayName(): string {
    return `${this.firstName} ${this.lastName}`.trim();
  }

  /** The avatar's URL, or `''` when the profile has none: a person without a picture is still a user. */
  get avatarUrl(): string {
    return this._data.avatar_url_s ?? '';
  }

  get avatarIcon(): string | undefined {
    return this._data.avatar_icon_s;
  }

  get banner(): string | undefined {
    return this._data.banner_s;
  }

  /** The one emoji shown beside the name, or `''` when unset. */
  get emoji(): string {
    return this._data.emoji_s ?? '';
  }

  // ========================================================================
  // Utility Methods
  // ========================================================================

  /**
   * Get user data in camelCase format.
   * Returns only the core fields that consumers need.
   * This provides a stable interface regardless of API changes.
   *
   * @returns Core user data with camelCase properties
   */
  toJSON(): UserJSON {
    // avatarIcon and banner are optional: omit them when the API did not
    // return them, as validateJSON rejects undefined property values.
    const obj: UserJSON = {
      id: this.id,
      uid: this.uid,
      firstName: this.firstName,
      lastName: this.lastName,
      displayName: this.displayName,
      email: this.email,
      handle: this.handle,
      avatarUrl: this.avatarUrl,
      emoji: this.emoji,
      ...(this.avatarIcon !== undefined ? { avatarIcon: this.avatarIcon } : {}),
      ...(this.banner !== undefined ? { banner: this.banner } : {}),
    };
    validateJSON(obj, 'User');
    return obj;
  }

  /**
   * Get the raw user data exactly as received from the API.
   * This preserves the original snake_case naming from the API response.
   *
   * @returns Raw user data from API
   */
  rawData(): UserData {
    return this._data;
  }

  /** String representation of the user. */
  toString(): string {
    return `User(${this.uid}, ${this.displayName})`;
  }
}

export default UserDTO;
