/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

import { asArray } from '../utils';
import { asMember } from './Member';
import { TeamMember } from './TeamMember';
import IOrganization from './Organization';

export type IAnyTeam = ITeam;

export function asTeam(t: any, organizationId: string): ITeam {
  let members = new Array<TeamMember>();
  if (t.members) {
    members = asArray(t.members).map(m => {
      const member: TeamMember = asMember(m);
      return member;
    });
  }
  const team: ITeam = {
    id: t.uid,
    handle: t.handle_s,
    type: 'team',
    name: t.name_t,
    description: t.description_t,
    avatarIcon: t.avatar_icon_s ?? t.avatarIcon,
    banner: t.banner_s ?? t.banner,
    public: t.public_b,
    // Inherited from the organization at creation; absent for a native one.
    origin: t.origin_s ?? t.origin ?? undefined,
    members,
    organization: {
      id: organizationId,
    },
    creationDate: new Date(t.creation_ts_dt),
    setMembers(members: TeamMember[]) {
      this.members = members;
    },
  };
  return team;
}

export type IBaseTeam = {
  id: string;
  type: string;
  handle: string;
  name: string;
  description: string;
  avatarIcon?: string;
  banner?: string;
  public: boolean;
  /** The origin of its organization, inherited at creation; absent for a native one. */
  origin?: string;
  creationDate: Date;
  lastUpdateDate?: Date;
  lastPublicationDate?: Date;
  setMembers: (members: TeamMember[]) => void;
};

export type ITeam = IBaseTeam & {
  type: 'team';
  organization: Pick<IOrganization, 'id'>;
  members: TeamMember[];
};

export default ITeam;
