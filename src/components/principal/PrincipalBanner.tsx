/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * PrincipalBanner — displays the currently selected principal
 * (user, organization, or team) with a colored visual so a user
 * can immediately see which principal a settings page applies to.
 */

import { Box, Card } from '@datalayer/primer-addons';
import { Label, Text } from '@primer/react';
import {
  OrganizationIcon,
  PeopleIcon,
  PersonIcon,
} from '@primer/octicons-react';
import type { ReactNode } from 'react';
import { useSelectedPrincipal } from '../../hooks/useSelectedPrincipal';
import { useIAMStore } from '../../state/substates';

export type PrincipalBannerProps = {
  caption?: string;
  rightContent?: ReactNode;
};

export const PrincipalBanner = ({
  caption,
  rightContent,
}: PrincipalBannerProps) => {
  const { user } = useIAMStore();
  const {
    selectedPrincipalKind,
    selectedPrincipalHandle,
    selectedTeamParentOrganizationHandle,
  } = useSelectedPrincipal();

  const isOrganization = selectedPrincipalKind === 'organization';
  const isTeam = selectedPrincipalKind === 'team';
  const handle = isOrganization
    ? selectedPrincipalHandle || ''
    : isTeam
      ? `${selectedTeamParentOrganizationHandle || 'organization'}/${selectedPrincipalHandle || 'team'}`
      : user?.handle || selectedPrincipalHandle || '';
  const Icon = isOrganization
    ? OrganizationIcon
    : isTeam
      ? PeopleIcon
      : PersonIcon;

  const accent = isOrganization ? 'done' : isTeam ? 'attention' : 'accent';
  // Primer Addons' Card in the principal's tone, so it follows the theme: a
  // user is accent, a team attention; an organization is done, a tone the
  // Card has no variant for, so its wash and hairline are the done tokens.
  const variant = isTeam ? 'attention' : 'accent';
  const toneProps = isOrganization
    ? { bg: 'done.subtle', borderColor: 'done.muted' }
    : {};
  const fg = isOrganization ? 'done.fg' : isTeam ? 'attention.fg' : 'accent.fg';

  return (
    <Card
      border
      shadow="none"
      variant={variant}
      {...toneProps}
      flexDirection="row"
      alignItems="center"
      gap={3}
      p={3}
    >
      <Card
        border
        shadow="none"
        rounded="full"
        width={40}
        height={40}
        alignItems="center"
        justifyContent="center"
        color={fg}
        flex="0 0 auto"
      >
        <Icon size={20} />
      </Card>
      <Box minWidth={0} flex={1}>
        <Box display="flex" alignItems="center" gap={2} flexWrap="wrap">
          <Text
            sx={{
              color: 'fg.muted',
              fontSize: 0,
              textTransform: 'uppercase',
              letterSpacing: '0.04em',
            }}
          >
            Principal
          </Text>
          <Label variant={accent as any}>
            {isOrganization ? 'Organization' : isTeam ? 'Team' : 'User'}
          </Label>
        </Box>
        <Text as="p" sx={{ m: 0, mt: 1, fontWeight: 600, color: 'fg.default' }}>
          {handle
            ? `@${handle}`
            : isOrganization
              ? 'Organization'
              : isTeam
                ? 'Team'
                : 'User'}
        </Text>
        {caption && (
          <Text as="p" sx={{ m: 0, mt: 1, color: 'fg.muted', fontSize: 1 }}>
            {caption}
          </Text>
        )}
      </Box>
      {rightContent ? (
        <Box
          flex={['1 1 100%', '0 0 auto']}
          width={['100%', 'min(640px, 58%)']}
        >
          {rightContent}
        </Box>
      ) : null}
    </Card>
  );
};

export default PrincipalBanner;
