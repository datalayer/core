/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

import type { Meta, StoryObj } from '@storybook/react-vite';
import { DatalayerThemeProvider } from '@datalayer/primer-addons';
import { coreStore, iamStore } from '../../state';
import { ShareAccessComponent } from './ShareAccessComponent';

/**
 * The share panel, in each of its states. Nothing leaves the page: the
 * sharing, the search and the names are answered by the story itself.
 */

const SHARING = 'https://spacer.story/api/spacer/v1/lexicals/D1/sharing';
const IAM = 'https://iam.story';

const PEOPLE: Record<string, any> = {
  u1: {
    uid: 'u1',
    handle_s: 'ada',
    first_name_t: 'Ada',
    last_name_t: 'Lovelace',
  },
  u2: {
    uid: 'u2',
    handle_s: 'grace',
    first_name_t: 'Grace',
    last_name_t: 'Hopper',
  },
  u3: {
    uid: 'u3',
    handle_s: 'alan',
    first_name_t: 'Alan',
    last_name_t: 'Turing',
  },
  u4: {
    uid: 'u4',
    handle_s: 'katherine',
    first_name_t: 'Katherine',
    last_name_t: 'Johnson',
  },
};

const LINK = {
  uid: 'l1',
  token: 't0k',
  url: 'https://datalayer.ai/s/8fK2mQx71LwZ',
  level: 'view',
  createdBy: 'u1',
  createdAt: '2026-12-01T00:00:00Z',
  expiresAt: '2027-01-26T00:00:00Z',
};

const MANAGED = {
  success: true,
  sharing: {
    canManage: true,
    access: {
      view: { userUids: ['u3'], teamUids: ['t1'] },
      update: { userUids: ['u2', 'u4'] },
    },
    owners: [{ kind: 'user', uid: 'u1' }],
    boundary: {
      kind: 'organization',
      uid: 'o1',
      name: 'Acme',
      externalAllowed: true,
    },
    externalUserUids: ['u4'],
    inherited: [{ kind: 'space', uid: 's1', name: 'Finance' }],
    invites: [
      {
        email: 'jane@example.com',
        level: 'view',
        invitedBy: 'u1',
        createdAt: '2026-12-01T00:00:00Z',
        expiresAt: '2027-01-15T00:00:00Z',
      },
    ],
    links: [] as unknown[],
  },
};

type Answers = Record<
  string,
  { status: number; body?: unknown; never?: boolean }
>;

function answerWith(answers: Answers): void {
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const answer = answers[`${method} ${url}`];
    if (answer?.never) {
      return new Promise(() => undefined);
    }
    let status = answer?.status ?? 404;
    let body: any = answer?.body ?? {};
    if (!answer && url.endsWith('/users/bulk')) {
      const asked: string[] = JSON.parse(String(init?.body)).userIds;
      status = 200;
      body = {
        success: true,
        data: { users: asked.map(uid => PEOPLE[uid]).filter(Boolean) },
      };
    } else if (!answer && url.endsWith('/principals/search')) {
      status = 200;
      body = {
        success: true,
        data: { users: [], teams: [], organizations: [] },
      };
    } else if (!answer && url.endsWith('/principals/shareable')) {
      status = 200;
      body = {
        principals: [
          {
            kind: 'team',
            uid: 't1',
            handle: 'data',
            name: 'Data team',
            organization_handle: 'acme',
          },
          { kind: 'organization', uid: 'o1', handle: 'acme', name: 'Acme' },
        ],
      };
    } else if (!answer && method === 'PUT') {
      status = 200;
      body = { success: true };
    }
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
    } as Response;
  }) as typeof window.fetch;
}

type StoryArgs = React.ComponentProps<typeof ShareAccessComponent> & {
  answers: Answers;
  colorMode: 'light' | 'dark';
};

const meta = {
  title: 'Components/Sharing/ShareAccessComponent',
  component: ShareAccessComponent,
  parameters: { layout: 'fullscreen' },
  args: {
    isOpen: true,
    requestUrl: SHARING,
    resourceLabel: 'Document',
    resourceName: 'Q4 plan',
    resourceUrl: 'https://datalayer.ai/acme/finance/documents/D1',
    allowInvites: true,
    allowLinks: true,
    inheritedLink: () => ({ href: '/acme/finance' }),
    onClose: () => undefined,
    colorMode: 'light',
    answers: { [`GET ${SHARING}`]: { status: 200, body: MANAGED } },
  },
  argTypes: {
    colorMode: { control: 'inline-radio', options: ['light', 'dark'] },
  },
  render: ({ answers, colorMode, ...props }: StoryArgs) => {
    iamStore.setState({
      token: 'a-story-token',
      user: {
        uid: 'u1',
        handle: 'ada',
        displayName: 'Ada Lovelace',
        roles: [],
      } as any,
    });
    coreStore.getState().setConfiguration({ iamUrl: IAM });
    answerWith(answers);
    return (
      <DatalayerThemeProvider colorMode={colorMode}>
        <div
          style={{ minHeight: '100vh', background: 'var(--bgColor-default)' }}
        >
          <ShareAccessComponent {...props} />
        </div>
      </DatalayerThemeProvider>
    );
  },
} satisfies Meta<StoryArgs>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Somebody who manages the sharing: the field, the list, the general access. */
export const Manager: Story = {};

export const ManagerDark: Story = { args: { colorMode: 'dark' } };

/** A view-only link is on: its address, the day it ends, Copy link. */
export const AnyoneWithTheLink: Story = {
  args: {
    answers: {
      [`GET ${SHARING}`]: {
        status: 200,
        body: { ...MANAGED, sharing: { ...MANAGED.sharing, links: [LINK] } },
      },
    },
  },
};

/** Nobody named yet. */
export const OnlyTheOwner: Story = {
  args: {
    answers: {
      [`GET ${SHARING}`]: {
        status: 200,
        body: {
          ...MANAGED,
          sharing: {
            ...MANAGED.sharing,
            access: {},
            invites: [],
            inherited: [],
          },
        },
      },
    },
  },
};

/** Somebody who may open it, not share it: the same panel, read-only. */
export const CannotManage: Story = {
  args: {
    viewerLevel: 'update',
    answers: {
      [`GET ${SHARING}`]: {
        status: 200,
        body: {
          success: false,
          sharing: { canManage: false, inherited: MANAGED.sharing.inherited },
        },
      },
    },
  },
};

export const CannotManageDark: Story = {
  args: { ...CannotManage.args, colorMode: 'dark' },
};

/** The sharing is being read: rows in the shape of the list. */
export const Reading: Story = {
  args: { answers: { [`GET ${SHARING}`]: { status: 200, never: true } } },
};

/** The sharing could not be read: said where the list would be, with a way out. */
export const CouldNotBeRead: Story = {
  args: {
    answers: {
      [`GET ${SHARING}`]: {
        status: 500,
        body: {
          success: false,
          message: 'The service did not answer in time.',
        },
      },
    },
  },
};

/** Inside a page, as a space's settings show it. */
export const InAPage: Story = {
  args: {
    displayMode: 'inline',
    resourceLabel: 'Space',
    resourceName: 'Finance',
  },
};
