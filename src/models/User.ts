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
  uid: string;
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
  /** The one emoji shown beside the name (`emoji_s`); empty when unset. */
  emoji?: string;
  /** Whether this account publishes what it orbits, on its public profile. */
  showOrbits?: boolean;
  origin?: string;
  invites?: Array<IInvite>;
  iamProviders: Array<IIAMProviderLinked>;
  settings: IUserSettings;
  unsubscribedFromOutbounds: boolean;
  /** When the authenticator app was enrolled; absent when it is not. */
  mfaEnrolledAt?: string;
  onboarding: IUserOnboarding;
  linkedContactId?: string;
  events: Array<IUserEvent>;
  subscription?: IUserSubscription;

  constructor(u: any) {
    // The view model keeps an `id` of its own; both come from the record's uid.
    this.id = u.uid;
    this.uid = u.uid;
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
    this.emoji = u.emoji_s ?? u.emoji ?? '';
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
    this.mfaEnrolledAt = u.mfa_enrolled_ts_dt ?? undefined;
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
  uid: string;
  handle: string;
  credits?: number;
  creditsCustomerId?: string;
  avatarUrl?: string;
  avatarIcon?: string;
  banner?: string;
  /** The one emoji shown beside the name (`emoji_s`); empty when unset. */
  emoji?: string;
  /** Whether this account publishes what it orbits, on its public profile. */
  showOrbits?: boolean;
  origin?: string;
  invites?: Array<IInvite>;
  iamProviders: Array<IIAMProviderLinked>;
  settings: IUserSettings;
  unsubscribedFromOutbounds: boolean;
  /** When the authenticator app was enrolled; absent when it is not. */
  mfaEnrolledAt?: string;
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

/** An account's second factor, as IAM answers it: never a secret. */
export type IMFAStatus = {
  enrolled: boolean;
  enrolled_at: string | null;
  /** A secret was shown and still waits for its confirming code. */
  pending: boolean;
  /** Until when codes are refused, after too many wrong ones. */
  locked_until: string | null;
  /**
   * Whether the account has a password of its own, which every change to the
   * second factor asks for. On the person's own read (`GET /mfa`) alone.
   */
  has_password?: boolean;
};

/** What IAM answers once, when an enrolment starts. */
export type IMFAEnrolment = {
  secret: string;
  otpauth_url: string;
  expires_in: number;
};

/** How an account signs in, for its page in the administration. */
export type IUserSignIn = {
  origin_provider: string | null;
  /** The provider origin an administrator unlinked the account from. */
  origin_unlinked: string | null;
  providers: Array<{
    name: string;
    label: string;
    signs_in: boolean;
    is_origin: boolean;
    unlinkable: boolean;
  }>;
  has_password: boolean;
  has_email: boolean;
  mfa: IMFAStatus;
};
