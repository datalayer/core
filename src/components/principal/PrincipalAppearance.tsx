/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

import type { JSX } from 'react';
import {
  Suspense,
  lazy,
  useEffect,
  useState,
  type ComponentProps,
  type ComponentType,
  type SVGProps,
} from 'react';
import {
  Box,
  useColorPalette,
  FACE_EMOJIS,
  FluentEmoji,
} from '@datalayer/primer-addons';
import { Button, SegmentedControl, Text, Tooltip } from '@primer/react';
import { Dialog } from '@primer/react/experimental';
import {
  AvatarRefused,
  emojiAvatar,
  iconAvatar,
  parseAvatar,
  type AvatarChoice,
} from '../avatars/avatarChoice';

/**
 * Who a principal is: a person, an organization, a team — or a service
 * principal, the one a deployed LOOP application acts in its own name through
 * (IAM's service principals), drawn as a person is: the avatar it chose on
 * the tinted disc.
 */
export type PrincipalType = 'personal' | 'organization' | 'team' | 'service';

type AvatarComponent = ComponentType<
  SVGProps<SVGSVGElement> & {
    size?: number | 'small' | 'medium' | 'large';
    /**
     * The multi-colour variant, of the emoji the icon is drawn from.
     *
     * The avatars are never drawn with it — see the picker: they follow the
     * colour of the theme instead, through `themed` and `colormode`.
     */
    colored?: boolean;
    /** Take the colour from `--datalayer-icon-fg`, or from `currentColor`. */
    themed?: boolean;
    /** Follow the colour mode of the page. */
    colormode?: boolean | 'light' | 'dark';
  }
>;

/**
 * An avatar icon, fetched the first time it is drawn.
 *
 * The catalogue names sixty-five icons, and they were static imports: any page
 * that drew a single avatar — a collaborator in a notebook, a Library card with
 * an icon — downloaded every one of them, a 43 KiB drawing among them, and ran
 * them before its first paint. Each entry still carries an `Icon` its callers
 * render as before; the module behind it arrives on first render, with an empty
 * box of the same size meanwhile, so nothing moves when it lands.
 */
function lazyAvatarIcon(
  load: () => Promise<{ default: AvatarComponent }>,
): AvatarComponent {
  const Loaded = lazy(load);
  function LazyAvatarIcon(props: ComponentProps<AvatarComponent>) {
    const px = typeof props.size === 'number' ? props.size : undefined;
    return (
      <Suspense
        fallback={
          <span
            aria-hidden="true"
            style={{ display: 'inline-block', width: px, height: px }}
          />
        }
      >
        <Loaded {...props} />
      </Suspense>
    );
  }
  return LazyAvatarIcon;
}

/** A banner drawing, fetched the first time it is drawn, like the icons. */
function lazyBanner(
  load: () => Promise<{ default: ComponentType<any> }>,
): ComponentType<any> {
  const Loaded = lazy(load);
  function LazyBanner(props: Record<string, unknown>) {
    return (
      <Suspense fallback={null}>
        <Loaded {...props} />
      </Suspense>
    );
  }
  return LazyBanner;
}

export const PRINCIPAL_AVATAR_ICONS: ReadonlyArray<{
  name: string;
  label: string;
  /** What the picture is of, as the emoji catalogue describes it. */
  description?: string;
  Icon: AvatarComponent;
}> = [
  {
    name: 'AlienMaskIcon',
    label: 'Alien mask',
    description: 'A mask of an alien face, worn for disguise.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/AlienMaskIcon'),
    ),
  },
  {
    name: 'AlienMonsterIcon',
    label: 'Alien monster',
    description: 'The pixelated alien of the arcade cabinets.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/AlienMonsterIcon'),
    ),
  },
  {
    name: 'AstronautIcon',
    label: 'Astronaut',
    description: 'A person in a spacesuit, ready for orbit.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/AstronautIcon'),
    ),
  },
  {
    name: 'AtomSymbolIcon',
    label: 'Atom',
    description: 'A nucleus circled by electrons, the mark of physics.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/AtomSymbolIcon'),
    ),
  },
  {
    name: 'BankIcon',
    label: 'Bank',
    description: 'A columned building where money is kept.',
    Icon: lazyAvatarIcon(() => import('@datalayer/icons-react/data2/BankIcon')),
  },
  {
    name: 'BlackNibIcon',
    label: 'Black nib',
    description: 'The nib of a fountain pen, poised to write.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/BlackNibIcon'),
    ),
  },
  {
    name: 'BriefcaseIcon',
    label: 'Briefcase',
    description: 'A case for papers, carried to work.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/BriefcaseIcon'),
    ),
  },
  {
    name: 'BuildingClassicIcon',
    label: 'Classic building',
    description: 'A columned building of the classical order.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/BuildingClassicIcon'),
    ),
  },
  {
    name: 'BuildingConstructionIcon',
    label: 'Building construction',
    description: 'A building going up, crane and all.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/BuildingConstructionIcon'),
    ),
  },
  {
    name: 'BuildingOfficeIcon',
    label: 'Office building',
    description: 'An office block of many identical windows.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/BuildingOfficeIcon'),
    ),
  },
  {
    name: 'BullseyeIcon',
    label: 'Bullseye',
    description: 'A dart in the centre of the target.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/BullseyeIcon'),
    ),
  },
  {
    name: 'CloudGreyIcon',
    label: 'Cloud',
    description: 'A cloud, of the sky or of the servers.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/CloudGreyIcon'),
    ),
  },
  {
    name: 'ConstructionIcon',
    label: 'Construction',
    description: 'A striped barrier: work in progress.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/ConstructionIcon'),
    ),
  },
  {
    name: 'ConstructionWorkerIcon',
    label: 'Construction worker',
    description: 'A worker in a hard hat.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/ConstructionWorkerIcon'),
    ),
  },
  {
    name: 'CowboyHatFaceIcon',
    label: 'Cowboy',
    description: 'A grinning face under a cowboy hat.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/CowboyHatFaceIcon'),
    ),
  },
  {
    name: 'DashboardGreyIcon',
    label: 'Dashboard',
    description: 'A gauge with its needle in the red.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data1/DashboardGreyIcon'),
    ),
  },
  {
    name: 'DnaIcon',
    label: 'DNA',
    description: 'The double helix that carries the code of life.',
    Icon: lazyAvatarIcon(() => import('@datalayer/icons-react/data2/DnaIcon')),
  },
  {
    name: 'DraftIcon',
    label: 'Draft',
    description: 'A sheet still being drawn up.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data1/DraftIcon'),
    ),
  },
  {
    name: 'DragonFaceIcon',
    label: 'Dragon face',
    description: 'The face of a dragon, whiskers and horns.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/DragonFaceIcon'),
    ),
  },
  {
    name: 'DragonIcon',
    label: 'Dragon',
    description: 'A dragon in full, coiled and winged.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/DragonIcon'),
    ),
  },
  {
    name: 'ElfManIcon',
    label: 'Elf',
    description: 'A pointy-eared elf of the folk tales.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/ElfManIcon'),
    ),
  },
  {
    name: 'FireIcon',
    label: 'Fire',
    description: 'A flame — hot, fast, or simply on fire.',
    Icon: lazyAvatarIcon(() => import('@datalayer/icons-react/data2/FireIcon')),
  },
  {
    name: 'FireworksIcon',
    label: 'Fireworks',
    description: 'Fireworks bursting over a night sky.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/FireworksIcon'),
    ),
  },
  {
    name: 'FlyingSaucerIcon',
    label: 'Flying saucer',
    description: 'A saucer from elsewhere, beam and all.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/FlyingSaucerIcon'),
    ),
  },
  {
    name: 'FourLeafCloverIcon',
    label: 'Four-leaf clover',
    description: 'The rare fourth leaf, for luck.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/FourLeafCloverIcon'),
    ),
  },
  {
    name: 'GraduationCapIcon',
    label: 'Graduation cap',
    description: 'The square cap thrown on graduation day.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/GraduationCapIcon'),
    ),
  },
  {
    name: 'GremlinIcon',
    label: 'Gremlin',
    description: 'A small mischief-maker, blamed for the bugs.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/GremlinIcon'),
    ),
  },
  {
    name: 'GrinningFaceIcon',
    label: 'Grinning face',
    description: 'A face grinning from ear to ear.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/GrinningFaceIcon'),
    ),
  },
  {
    name: 'HouseIcon',
    label: 'House',
    description: 'A house with its roof and door.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/HouseIcon'),
    ),
  },
  {
    name: 'LizardIcon',
    label: 'Lizard',
    description: 'A lizard, still and watchful.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/LizardIcon'),
    ),
  },
  {
    name: 'MagicWandIcon',
    label: 'Magic wand',
    description: 'A wand trailing sparks.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/MagicWandIcon'),
    ),
  },
  {
    name: 'ManOfficeWorkerIcon',
    label: 'Office worker',
    description: 'A worker at a desk in an office.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/ManOfficeWorkerIcon'),
    ),
  },
  {
    name: 'ManTechnologistIcon',
    label: 'Man technologist',
    description: 'A man at a laptop, writing code.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/ManTechnologistIcon'),
    ),
  },
  {
    name: 'MusicalNoteIcon',
    label: 'Musical note',
    description: 'A single note off a stave.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/MusicalNoteIcon'),
    ),
  },
  {
    name: 'NinjaIcon',
    label: 'Ninja',
    description: 'A masked figure, quick and unseen.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/NinjaIcon'),
    ),
  },
  {
    name: 'OpenHandsIcon',
    label: 'Open hands',
    description: 'Two open hands, offered or welcoming.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/OpenHandsIcon'),
    ),
  },
  {
    name: 'PenIcon',
    label: 'Pen',
    description: 'A ballpoint pen for everyday writing.',
    Icon: lazyAvatarIcon(() => import('@datalayer/icons-react/data2/PenIcon')),
  },
  {
    name: 'PenguinIcon',
    label: 'Penguin',
    description: 'A penguin in its black and white.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/PenguinIcon'),
    ),
  },
  {
    name: 'PersonSurfingIcon',
    label: 'Surfer',
    description: 'A surfer riding the face of a wave.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/PersonSurfingIcon'),
    ),
  },
  {
    name: 'PersonSwimmingIcon',
    label: 'Swimmer',
    description: 'A swimmer mid-stroke.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/PersonSwimmingIcon'),
    ),
  },
  {
    name: 'PictureFramedIcon',
    label: 'Framed picture',
    description: 'A painting hung in its frame.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/PictureFramedIcon'),
    ),
  },
  {
    name: 'PictureIcon',
    label: 'Picture',
    description: 'A photograph of mountains and sun.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/PictureIcon'),
    ),
  },
  {
    name: 'PlaneDepartureIcon',
    label: 'Plane',
    description: 'An aeroplane lifting off the runway.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/PlaneDepartureIcon'),
    ),
  },
  {
    name: 'RingedPlanetIcon',
    label: 'Planet',
    description: 'A planet circled by its rings.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/RingedPlanetIcon'),
    ),
  },
  {
    name: 'RobotIcon',
    label: 'Robot',
    description: 'The square face of a robot.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/RobotIcon'),
    ),
  },
  {
    name: 'RocketIcon',
    label: 'Rocket',
    description: 'A rocket climbing on its exhaust.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/RocketIcon'),
    ),
  },
  {
    name: 'SantaClausIcon',
    label: 'Santa',
    description: 'Santa Claus, red hat and white beard.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/SantaClausIcon'),
    ),
  },
  {
    name: 'SatelliteIcon',
    label: 'Satellite',
    description: 'A satellite with its panels spread.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/SatelliteIcon'),
    ),
  },
  {
    name: 'ScientistIcon',
    label: 'Scientist',
    description: 'A scientist at the microscope.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/ScientistIcon'),
    ),
  },
  {
    name: 'SharkIcon',
    label: 'Shark',
    description: 'A shark, fin first.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/SharkIcon'),
    ),
  },
  {
    name: 'SnowmanIcon',
    label: 'Snowman',
    description: 'A snowman built up in the cold.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/SnowmanIcon'),
    ),
  },
  {
    name: 'SpaceInvadersAlien1Icon',
    label: 'Space invader 1',
    description: 'The first invader of the arcade fleet.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/eggs/SpaceInvadersAlien1Icon'),
    ),
  },
  {
    name: 'SpaceInvadersAlien2Icon',
    label: 'Space invader 2',
    description: 'The second invader of the arcade fleet.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/eggs/SpaceInvadersAlien2Icon'),
    ),
  },
  {
    name: 'SpaceInvadersAlien3Icon',
    label: 'Space invader 3',
    description: 'The third invader of the arcade fleet.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/eggs/SpaceInvadersAlien3Icon'),
    ),
  },
  {
    name: 'SparklerIcon',
    label: 'Sparkler',
    description: 'A hand-held sparkler throwing light.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/SparklerIcon'),
    ),
  },
  {
    name: 'StarIcon',
    label: 'Star',
    description: 'A five-pointed star.',
    Icon: lazyAvatarIcon(() => import('@datalayer/icons-react/data2/StarIcon')),
  },
  {
    name: 'StudentIcon',
    label: 'Student',
    description: 'A student with book and cap.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/StudentIcon'),
    ),
  },
  {
    name: 'StudioMicrophoneIcon',
    label: 'Studio microphone',
    description: 'The microphone of a recording studio.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/StudioMicrophoneIcon'),
    ),
  },
  {
    name: 'SunIcon',
    label: 'Sun',
    description: 'The sun at full strength.',
    Icon: lazyAvatarIcon(() => import('@datalayer/icons-react/data2/SunIcon')),
  },
  {
    name: 'WavingHandIcon',
    label: 'Waving hand',
    description: 'A hand raised in hello.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/WavingHandIcon'),
    ),
  },
  {
    name: 'WhaleSpoutingIcon',
    label: 'Whale',
    description: 'A whale blowing a spout of water.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/WhaleSpoutingIcon'),
    ),
  },
  {
    name: 'WomanTechnologistIcon',
    label: 'Woman technologist',
    description: 'A woman at a laptop, writing code.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/WomanTechnologistIcon'),
    ),
  },
  {
    name: 'WrappedGiftIcon',
    label: 'Wrapped gift',
    description: 'A present tied with a ribbon.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/WrappedGiftIcon'),
    ),
  },
  {
    name: 'WritingHandIcon',
    label: 'Writing hand',
    description: 'A hand writing with a pen.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/WritingHandIcon'),
    ),
  },
  {
    name: 'YinYangIcon',
    label: 'Yin yang',
    description: 'The two halves that make a whole.',
    Icon: lazyAvatarIcon(
      () => import('@datalayer/icons-react/data2/YinYangIcon'),
    ),
  },
] as const;

export const PRINCIPAL_BANNERS = [
  {
    name: 'SvgAboutHero',
    label: 'About',
    Component: lazyBanner(() =>
      import('@datalayer/design/lib/svg/SvgAboutHero').then(m => ({
        default: m.SvgAboutHero,
      })),
    ),
  },
  {
    name: 'SvgAgentsHero',
    label: 'Agents',
    Component: lazyBanner(() =>
      import('@datalayer/design/lib/svg/SvgAgentsHero').then(m => ({
        default: m.SvgAgentsHero,
      })),
    ),
  },
  {
    name: 'SvgAgentsHomeHero',
    label: 'Agents home',
    Component: lazyBanner(() =>
      import('@datalayer/design/lib/svg/SvgAgentsHomeHero').then(m => ({
        default: m.SvgAgentsHomeHero,
      })),
    ),
  },
  {
    name: 'SvgBlogHero',
    label: 'Blog',
    Component: lazyBanner(() =>
      import('@datalayer/design/lib/svg/SvgBlogHero').then(m => ({
        default: m.SvgBlogHero,
      })),
    ),
  },
  {
    name: 'SvgCareersHero',
    label: 'Careers',
    Component: lazyBanner(() =>
      import('@datalayer/design/lib/svg/SvgCareersHero').then(m => ({
        default: m.SvgCareersHero,
      })),
    ),
  },
  {
    name: 'SvgChangelogHero',
    label: 'Changelog',
    Component: lazyBanner(() =>
      import('@datalayer/design/lib/svg/SvgChangelogHero').then(m => ({
        default: m.SvgChangelogHero,
      })),
    ),
  },
  {
    name: 'SvgCommunityHero',
    label: 'Community',
    Component: lazyBanner(() =>
      import('@datalayer/design/lib/svg/SvgCommunityHero').then(m => ({
        default: m.SvgCommunityHero,
      })),
    ),
  },
  {
    name: 'SvgContactHero',
    label: 'Contact',
    Component: lazyBanner(() =>
      import('@datalayer/design/lib/svg/SvgContactHero').then(m => ({
        default: m.SvgContactHero,
      })),
    ),
  },
  {
    name: 'SvgEarthHero',
    label: 'Earth',
    Component: lazyBanner(() =>
      import('@datalayer/design/lib/svg/SvgEarthHero').then(m => ({
        default: m.SvgEarthHero,
      })),
    ),
  },
  {
    name: 'SvgEvalsHero',
    label: 'Evaluations',
    Component: lazyBanner(() =>
      import('@datalayer/design/lib/svg/SvgEvalsHero').then(m => ({
        default: m.SvgEvalsHero,
      })),
    ),
  },
  {
    name: 'SvgEventsHero',
    label: 'Events',
    Component: lazyBanner(() =>
      import('@datalayer/design/lib/svg/SvgEventsHero').then(m => ({
        default: m.SvgEventsHero,
      })),
    ),
  },
  {
    name: 'SvgIntegrationsHero',
    label: 'Integrations',
    Component: lazyBanner(() =>
      import('@datalayer/design/lib/svg/SvgIntegrationsHero').then(m => ({
        default: m.SvgIntegrationsHero,
      })),
    ),
  },
  {
    name: 'SvgLoginHero',
    label: 'Login',
    Component: lazyBanner(() =>
      import('@datalayer/design/lib/svg/SvgLoginHero').then(m => ({
        default: m.SvgLoginHero,
      })),
    ),
  },
  {
    name: 'SvgPartnersHero',
    label: 'Partners',
    Component: lazyBanner(() =>
      import('@datalayer/design/lib/svg/SvgPartnersHero').then(m => ({
        default: m.SvgPartnersHero,
      })),
    ),
  },
  {
    name: 'SvgPricingHero',
    label: 'Pricing',
    Component: lazyBanner(() =>
      import('@datalayer/design/lib/svg/SvgPricingHero').then(m => ({
        default: m.SvgPricingHero,
      })),
    ),
  },
  {
    name: 'SvgPrivacyHero',
    label: 'Privacy',
    Component: lazyBanner(() =>
      import('@datalayer/design/lib/svg/SvgPrivacyHero').then(m => ({
        default: m.SvgPrivacyHero,
      })),
    ),
  },
  {
    name: 'SvgResearchHero',
    label: 'Research',
    Component: lazyBanner(() =>
      import('@datalayer/design/lib/svg/SvgResearchHero').then(m => ({
        default: m.SvgResearchHero,
      })),
    ),
  },
  {
    name: 'SvgStarsHero',
    label: 'Stars',
    Component: lazyBanner(() =>
      import('@datalayer/design/lib/svg/SvgStarsHero').then(m => ({
        default: m.SvgStarsHero,
      })),
    ),
  },
  {
    name: 'SvgTermsHero',
    label: 'Terms',
    Component: lazyBanner(() =>
      import('@datalayer/design/lib/svg/SvgTermsHero').then(m => ({
        default: m.SvgTermsHero,
      })),
    ),
  },
  {
    name: 'SvgTutorialsHero',
    label: 'Tutorials',
    Component: lazyBanner(() =>
      import('@datalayer/design/lib/svg/SvgTutorialsHero').then(m => ({
        default: m.SvgTutorialsHero,
      })),
    ),
  },
  {
    name: 'SvgUsecasesHero',
    label: 'Use cases',
    Component: lazyBanner(() =>
      import('@datalayer/design/lib/svg/SvgUsecasesHero').then(m => ({
        default: m.SvgUsecasesHero,
      })),
    ),
  },
] as const;

export function getPrincipalBannerForSeed(seed: string): string {
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash * 31 + seed.charCodeAt(index)) | 0;
  }
  return PRINCIPAL_BANNERS[Math.abs(hash) % PRINCIPAL_BANNERS.length].name;
}

/** The names of the avatar set: the icons an avatar may be. */
export const PRINCIPAL_AVATAR_ICON_NAMES: ReadonlySet<string> = new Set(
  PRINCIPAL_AVATAR_ICONS.map(option => option.name),
);

/** The avatar a kept value names; throws `AvatarRefused` for anything else. */
export function parsePrincipalAvatar(value: string): AvatarChoice {
  return parseAvatar(value, PRINCIPAL_AVATAR_ICON_NAMES);
}

/**
 * The avatar a kept value names, or `undefined` when there is none or it is
 * refused — said once on the console, in its sentence: a picture that cannot
 * be drawn is drawn as no choice, never as a broken page.
 */
export function principalAvatarOf(
  value: string | undefined,
): AvatarChoice | undefined {
  if (!value) {
    return undefined;
  }
  try {
    return parsePrincipalAvatar(value);
  } catch (error) {
    if (error instanceof AvatarRefused) {
      console.error(`Avatar refused: ${error.message}`);
      return undefined;
    }
    throw error;
  }
}

/**
 * The drawing of a chosen avatar — an emoji or an icon of the set, by its
 * kept value — on nothing: whatever holds it gives it its disc
 * (`UserAvatar`, `PrincipalAvatar`, an application's face). `null` for no
 * choice, or a refused one.
 */
export function ChosenAvatar({
  avatar,
  size,
  label = '',
}: {
  avatar: string | undefined;
  /** Its edge, in pixels. */
  size: number;
  /** What it is called for a screen reader; empty, it is decoration. */
  label?: string;
}): JSX.Element | null {
  const choice = principalAvatarOf(avatar);
  if (!choice) {
    return null;
  }
  if (choice.kind === 'emoji') {
    return <FluentEmoji emoji={choice.emoji} size={size} label={label} />;
  }
  const Icon = PRINCIPAL_AVATAR_ICONS.find(
    option => option.name === choice.name,
  )!.Icon;
  // The plain icon, coloured by the theme — never the `colored` variant,
  // whose fixed palette belongs to the emoji it is drawn from.
  return (
    <Icon
      size={size}
      themed
      colormode
      aria-label={label || undefined}
      aria-hidden={label ? undefined : true}
    />
  );
}

export function PrincipalBannerImage({
  banner,
  height = 180,
}: {
  banner?: string;
  height?: number;
}): JSX.Element | null {
  const Banner = PRINCIPAL_BANNERS.find(
    option => option.name === banner,
  )?.Component;
  if (!Banner) return null;
  return (
    <Box
      key={banner}
      overflow="hidden"
      borderRadius={2}
      bg="canvas.subtle"
      sx={{
        position: 'relative',
        width: '100%',
        height,
        '& > svg': {
          position: 'absolute',
          inset: 0,
          display: 'block',
          width: '100% !important',
          height: '100% !important',
          maxWidth: 'none !important',
          maxHeight: 'none !important',
        },
      }}
    >
      <Banner />
    </Box>
  );
}

export function PrincipalAvatarPicker({
  value,
  onChange,
  disabled = false,
}: {
  value?: string;
  onChange: (name: string) => void;
  disabled?: boolean;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const chosen = principalAvatarOf(value);
  // The colour a chosen avatar is drawn in (`UserAvatar`'s `--datalayer-icon-fg`):
  // the icons are offered as they will look.
  const palette = useColorPalette();
  // The tab the dialog opens on: the icons when an icon is chosen, the emoji
  // otherwise (nothing chosen yet included).
  const openingTab = (): 'emoji' | 'icons' =>
    chosen && chosen.kind !== 'emoji' ? 'icons' : 'emoji';
  const [tab, setTab] = useState<'emoji' | 'icons'>(openingTab);
  const choose = (next: string) => {
    onChange(next);
    setOpen(false);
  };
  const selectedLabel =
    chosen?.kind === 'emoji'
      ? chosen.emoji
      : chosen
        ? PRINCIPAL_AVATAR_ICONS.find(option => option.name === chosen.name)
            ?.label
        : undefined;
  return (
    <>
      <Button
        type="button"
        disabled={disabled}
        onClick={() => {
          setTab(openingTab());
          setOpen(true);
        }}
        leadingVisual={
          chosen ? () => <ChosenAvatar avatar={value} size={16} /> : undefined
        }
      >
        {selectedLabel ? `Change Avatar (${selectedLabel})` : 'Choose Avatar'}
      </Button>
      {open ? (
        <Dialog
          title="Choose an Avatar"
          onClose={() => setOpen(false)}
          // The widest the dialog names — 640px — which is what it falls
          // back to should the width below ever stop applying.
          width="xlarge"
          /*
           * Wider than any name of the scale, for the twelve avatars of a
           * line to have room, and bounded by the window.
           *
           * Under `&&`, which doubles the specificity of the class it
           * generates: the width of a named size is written
           * `.prc-Dialog-Dialog:where([data-width=xlarge])`, whose `:where`
           * weighs nothing, so the rule and a plain `sx` are of the very
           * same specificity and the one applied is whichever the
           * stylesheets happen to order last.
           */
          sx={{
            '&&': {
              width: 'min(1080px, calc(100vw - 32px))',
              maxWidth: 'none',
            },
          }}
        >
          {/* The gap is the wrapper's: SegmentedControl does not apply `sx`. */}
          <Box mb={4}>
            <SegmentedControl
              aria-label="Avatar kind"
              onChange={index => setTab(index === 0 ? 'emoji' : 'icons')}
            >
              <SegmentedControl.Button selected={tab === 'emoji'}>
                Emoji
              </SegmentedControl.Button>
              <SegmentedControl.Button selected={tab === 'icons'}>
                Icons
              </SegmentedControl.Button>
            </SegmentedControl>
          </Box>
          {tab === 'emoji' ? (
            <Box
              display="grid"
              gridTemplateColumns={[
                'repeat(6, minmax(0, 1fr))',
                'repeat(12, minmax(0, 1fr))',
              ]}
              gap={2}
            >
              {FACE_EMOJIS.map(emoji => {
                const next = emojiAvatar(emoji);
                const pressed = value === next;
                return (
                  <Box
                    as="button"
                    key={emoji}
                    type="button"
                    aria-label={emoji}
                    aria-pressed={pressed}
                    onClick={() => choose(next)}
                    display="flex"
                    alignItems="center"
                    justifyContent="center"
                    height={72}
                    width="100%"
                    p={0}
                    appearance="none"
                    cursor="pointer"
                    border="1px solid"
                    borderRadius={2}
                    borderColor={pressed ? 'accent.emphasis' : 'border.default'}
                    bg={pressed ? 'accent.subtle' : 'canvas.default'}
                    hover={{ borderColor: 'accent.emphasis' }}
                  >
                    <FluentEmoji emoji={emoji} size={44} label="" />
                  </Box>
                );
              })}
            </Box>
          ) : null}
          {tab === 'icons' ? (
            <Box
              style={
                { '--datalayer-icon-fg': palette.primary } as Record<
                  string,
                  string
                >
              }
              display="grid"
              // Twelve to a line, whatever the dialog is wide: the columns
              // share it evenly and `minmax(0, …)` lets them shrink under
              // their content, which a long name would otherwise widen.
              gridTemplateColumns={[
                'repeat(6, minmax(0, 1fr))',
                'repeat(12, minmax(0, 1fr))',
              ]}
              gap={2}
            >
              {PRINCIPAL_AVATAR_ICONS.map(
                ({ name, label, description, Icon }) => (
                  // A button drawn as a card rather than a Primer `Button`: the
                  // avatar is named under it, as the banners are under theirs.
                  // The name under a card is clipped when it is long, and a
                  // picture says only so much: the tooltip gives the whole name
                  // and what the picture is of.
                  <Tooltip
                    key={name}
                    text={description ? `${label} — ${description}` : label}
                    direction="n"
                  >
                    <Box
                      as="button"
                      type="button"
                      aria-label={
                        description ? `${label} — ${description}` : label
                      }
                      aria-pressed={value === iconAvatar(name)}
                      onClick={() => choose(iconAvatar(name))}
                      display="block"
                      width="100%"
                      p={0}
                      overflow="hidden"
                      appearance="none"
                      color="fg.default"
                      cursor="pointer"
                      border="1px solid"
                      borderRadius={2}
                      borderColor={
                        value === iconAvatar(name)
                          ? 'accent.emphasis'
                          : 'border.default'
                      }
                      bg={
                        value === iconAvatar(name)
                          ? 'accent.subtle'
                          : 'canvas.default'
                      }
                      hover={{ borderColor: 'accent.emphasis' }}
                    >
                      <Box
                        height={72}
                        display="flex"
                        alignItems="center"
                        justifyContent="center"
                      >
                        {/*
                    The plain icon, coloured by the theme — never the `colored`
                    variant, whose fixed palette belongs to the emoji it is
                    drawn from and ignores the colour mode.
                  */}
                        <Icon size={52} themed colormode />
                      </Box>
                      <Text
                        sx={{
                          display: 'block',
                          px: 2,
                          py: 1,
                          fontSize: 0,
                          textAlign: 'center',
                          // A name too long for the card is cut rather than
                          // stretching the grid it sits in.
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {label}
                      </Text>
                    </Box>
                  </Tooltip>
                ),
              )}
            </Box>
          ) : null}
        </Dialog>
      ) : null}
    </>
  );
}

export function PrincipalBannerPicker({
  value,
  onChange,
  disabled = false,
  showPreview = true,
}: {
  value?: string;
  onChange: (name: string) => void;
  disabled?: boolean;
  /** Off when the surface already shows the banner the picker changes. */
  showPreview?: boolean;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const [selectedName, setSelectedName] = useState(value);
  useEffect(() => setSelectedName(value), [value]);
  const selected = PRINCIPAL_BANNERS.find(
    option => option.name === selectedName,
  );
  return (
    <>
      {/* Only a name of the catalogue previews: an unknown one — from an
          older picker, or a value that never persisted — would render as an
          empty box where the banner should be. */}
      {showPreview && selected ? (
        <Box mb={2}>
          <PrincipalBannerImage banner={selected.name} height={120} />
        </Box>
      ) : null}
      <Button type="button" disabled={disabled} onClick={() => setOpen(true)}>
        {selected ? `Change Banner (${selected.label})` : 'Choose Banner'}
      </Button>
      {open ? (
        <Dialog
          title="Choose a Banner"
          onClose={() => setOpen(false)}
          width="xlarge"
          // Under `&&` for the reason given on the avatar picker: a plain
          // `sx` ties with the named width and may lose to it.
          sx={{
            '&&': {
              width: 'min(960px, calc(100vw - 32px))',
              maxWidth: 'none',
            },
          }}
        >
          <Box
            display="grid"
            // Four to a row, so a banner is seen against its neighbours
            // rather than one at a time; one column on a narrow overlay,
            // where four would be four slivers.
            gridTemplateColumns={['1fr', 'repeat(4, minmax(0, 1fr))']}
            gap={3}
          >
            {PRINCIPAL_BANNERS.map(({ name, label, Component }) => (
              <Box
                as="button"
                key={name}
                type="button"
                aria-label={label}
                aria-pressed={selectedName === name}
                onClick={() => {
                  setSelectedName(name);
                  onChange(name);
                  setOpen(false);
                }}
                display="block"
                width="100%"
                p={0}
                overflow="hidden"
                appearance="none"
                color="fg.default"
                cursor="pointer"
                border="1px solid"
                borderRadius={2}
                borderColor={
                  selectedName === name ? 'accent.emphasis' : 'border.default'
                }
                bg={selectedName === name ? 'accent.subtle' : 'canvas.default'}
                textAlign="left"
                hover={{ borderColor: 'accent.emphasis' }}
              >
                <Box
                  aspectRatio="3 / 1"
                  overflow="hidden"
                  sx={{
                    position: 'relative',
                    width: '100%',
                    '& > svg': {
                      position: 'absolute',
                      inset: 0,
                      width: '100% !important',
                      height: '100% !important',
                      maxWidth: 'none !important',
                      maxHeight: 'none !important',
                    },
                  }}
                >
                  <Component />
                </Box>
                <Text sx={{ display: 'block', px: 2, py: 1, fontSize: 0 }}>
                  {label}
                </Text>
              </Box>
            ))}
          </Box>
        </Dialog>
      ) : null}
    </>
  );
}
