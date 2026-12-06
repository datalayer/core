/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

import { asDisplayName, namesAsInitials, toFriendlyName } from '../utils';
import { IInvite } from './Invite';
import { asIAMProviderLinked, IIAMProviderLinked } from './IAMProviderLinked';
import { IUserOnboarding, userOnboardingOf } from './UserOnboarding';
import { IUserSettings, UserSettings } from './UserSettings';
import { asUserEvent, IUserEvent } from './UserEvent';

export const ANONYMOUS_USER = undefined;

export const ANONYMOUS_USER_TOKEN = undefined;

export const ANONYMOUS_USER_EXTERNAL_TOKEN = undefined;

/**
 * Predefined colors for users
 */
const USER_COLORS = [
  'var(--jp-collaborator-color1)',
  'var(--jp-collaborator-color2)',
  'var(--jp-collaborator-color3)',
  'var(--jp-collaborator-color4)',
  'var(--jp-collaborator-color5)',
  'var(--jp-collaborator-color6)',
  'var(--jp-collaborator-color7)',
];

/**
 * Get a random color from the list of colors.
 */
export const getUserRandomColor = (): string =>
  USER_COLORS[Math.floor(Math.random() * USER_COLORS.length)];

export class User implements IUser {
  id: string;
  uid?: string;
  handle: string;
  email: string;
  firstName: string;
  lastName: string;
  initials: string;
  displayName: string;
  friendlyName?: string;
  joinDate?: Date;
  /** When the account was created (`creation_ts_dt`): in what a platform admin reads. */
  creationDate?: Date;
  roles: string[];
  credits?: number;
  creditsCustomerId?: string;
  avatarUrl?: string;
  avatarIcon?: string;
  banner?: string;
  /** Whether this account publishes what it orbits, on its public profile. */
  showOrbits?: boolean;
  origin?: string;
  invites?: Array<IInvite>;
  iamProviders: Array<IIAMProviderLinked>;
  settings: IUserSettings;
  unsubscribedFromOutbounds: boolean;
  mfaUrl?: string;
  onboarding: IUserOnboarding;
  linkedContactId?: string;
  events: Array<IUserEvent>;
  subscription?: IUserSubscription;

  constructor(u: any) {
    this.id = u.uid || u.id;
    this.uid = u.uid || u.id;
    this.handle = u.handle_s;
    this.email = u.email_s;
    this.firstName = u.first_name_t;
    this.lastName = u.last_name_t;
    this.initials = namesAsInitials(u.first_name_t, u.last_name_t);
    const displayName = asDisplayName(u.first_name_t, u.last_name_t);
    this.displayName = displayName === '' ? u.handle_s : displayName;
    this.friendlyName =
      toFriendlyName(u.first_name_t, u.last_name_t) || u.handle_s;
    this.avatarUrl = u.avatar_url_s;
    this.avatarIcon = u.avatar_icon_s ?? u.avatarIcon;
    this.banner = u.banner_s ?? u.banner;
    this.showOrbits = Boolean(u.show_orbits_b ?? u.showOrbits ?? false);
    this.origin = u.origin_s;
    this.joinDate = u.join_ts_dt ? new Date(u.join_ts_dt) : undefined;
    this.creationDate = u.creation_ts_dt
      ? new Date(u.creation_ts_dt)
      : undefined;
    this.credits = u.credits_i ? Number(u.credits_i) : 0;
    this.creditsCustomerId = u.stripe_customer_id_s;
    this.roles = u.roles_ss ?? [];
    // IAM sends one linked provider as an object, several as a list.
    const rawIAMProviders = u.iam_providers ?? [];
    this.iamProviders = (
      Array.isArray(rawIAMProviders) ? rawIAMProviders : [rawIAMProviders]
    ).map(asIAMProviderLinked);
    this.settings = new UserSettings(u.settings ?? {});
    this.unsubscribedFromOutbounds = u.unsubscribed_from_outbounds_b ?? false;
    this.mfaUrl = u.mfa_url_s;
    this.onboarding = userOnboardingOf(u.onboarding);
    this.linkedContactId = u.linked_contact_uid;
    this.subscription = u.subscription;
    let events = u.events ?? [];
    if (!Array.isArray(events)) {
      events = [events];
    }
    this.events = events.map(event => asUserEvent(event));
    this.events.sort((x, y) => (x.eventDate < y.eventDate ? 1 : -1));
  }

  public setRoles(roles: string[]) {
    this.roles = roles;
  }
}

/**
 * Convert the raw user object to {@link IUser}.
 *
 * @param u Raw user object from DB
 * @returns IUser
 */
export function asUser(u: any): IUser {
  return new User(u);
}

export type IBaseUser = {
  email: string;
  firstName: string;
  lastName: string;
  initials: string;
  displayName: string;
  friendlyName?: string;
  joinDate?: Date;
  /** When the account was created (`creation_ts_dt`): in what a platform admin reads. */
  creationDate?: Date;
  roles: string[];
  setRoles: (roles: string[]) => void;
};

export type IUser = IBaseUser & {
  id: string;
  uid?: string;
  handle: string;
  credits?: number;
  creditsCustomerId?: string;
  avatarUrl?: string;
  avatarIcon?: string;
  banner?: string;
  /** Whether this account publishes what it orbits, on its public profile. */
  showOrbits?: boolean;
  origin?: string;
  invites?: Array<IInvite>;
  iamProviders: Array<IIAMProviderLinked>;
  settings: IUserSettings;
  unsubscribedFromOutbounds: boolean;
  mfaUrl?: string;
  onboarding: IUserOnboarding;
  linkedContactId?: string;
  events: Array<IUserEvent>;
  subscription?: IUserSubscription;
};

export type IUserSubscription = {
  plan_name?: string;
  plan?:
    | {
        name?: string;
      }
    | string;
  tier?: string;
  included_runs?: number;
  current_runs?: number;
  used_runs?: number;
  current_credits?: number;
  used_credits?: number;
  usage?: {
    included_runs?: number;
    current_runs?: number;
    current_credits?: number;
  };
};

export default IUser;
