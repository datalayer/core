/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

import { asUser, IUser } from './User';

/**
 * A member of an organization or a team, as the views meet it: the user it
 * is, with the uid of the member record itself beside.
 */
export type Member = IUser & {
  /** The uid of the member record; `id` and `uid` are the user's. */
  memberUid?: string;
};

/**
 * Convert a raw member record to {@link Member}.
 *
 * A member record has a uid of its own and names its user in `user_uid`: the
 * view model is that user, so its `id` and `uid` are fed from `user_uid`.
 *
 * @param m Raw member record of an organization or a team
 * @returns Member
 */
export function asMember(m: any): Member {
  const member: Member = asUser({ ...m, uid: m.user_uid });
  member.memberUid = m.uid;
  return member;
}

export default Member;
