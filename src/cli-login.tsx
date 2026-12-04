/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

import { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Button, Spinner, Text } from '@primer/react';
import { ShieldLockIcon } from '@primer/octicons-react';
import {
  Box,
  Card,
  DatalayerLogoText,
  DatalayerThemeProvider,
  getColorPalette,
  themeConfigs,
  createThemeStore,
  useSystemColorMode,
} from '@datalayer/primer-addons';
import { SvgUsecasesHero } from '@datalayer/design';
import { AppearanceControls } from '@datalayer/primer-addons/lib/components/appearance';
import { ConfettiSuccess } from './components/confetti';
import { formatFriendlyHandle } from './utils/Handles';
import { SignInSimple } from './views/iam/SignInSimple';

const DATALAYER_IAM_USER_KEY = '@datalayer/iam:user';

const DATALAYER_IAM_TOKEN_KEY = '@datalayer/iam:token';

// Metal, following the system's color mode. A new key: the one before kept
// Matrix dark in every browser that had opened the page.
const useCliThemeStore = createThemeStore('datalayer-core-cli-theme-v3', {
  colorMode: 'auto',
  theme: 'metal',
});

type LoginState = 'checking' | 'signin' | 'success';

const getIAMUrl = (): string => {
  const configScript = document.getElementById('datalayer-config-data');
  try {
    const config = JSON.parse(configScript?.textContent || '{}');
    return String(config?.iamUrl || '').replace(/\/$/, '');
  } catch {
    return '';
  }
};

/**
 * Whether IAM accepts the token: one kept in this browser may be revoked or
 * expired, and is never handed to the CLI before IAM says it works.
 */
const isTokenAccepted = async (token: string): Promise<boolean> => {
  const response = await fetch(`${getIAMUrl()}/api/iam/v1/whoami`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.ok;
};

const forgetStoredAuth = () => {
  window.localStorage.removeItem(DATALAYER_IAM_TOKEN_KEY);
  window.localStorage.removeItem(DATALAYER_IAM_USER_KEY);
};

const readStoredAuth = (): { token: string; userHandle: string } | null => {
  const token = window.localStorage.getItem(DATALAYER_IAM_TOKEN_KEY) || '';
  const rawUser = window.localStorage.getItem(DATALAYER_IAM_USER_KEY) || '';
  if (!token || !rawUser) {
    return null;
  }
  try {
    const user = JSON.parse(rawUser);
    const userHandle = String(user?.handle || user?.handle_s || '').trim();
    if (!userHandle) {
      return null;
    }
    return { token, userHandle };
  } catch {
    return null;
  }
};

function SignInCLIApp() {
  const [state, setState] = useState<LoginState>('checking');
  const [message, setMessage] = useState('');
  const [closeHelp, setCloseHelp] = useState('');
  const { colorMode, theme: themeVariant } = useCliThemeStore();
  // The logo follows the theme, as in the anonymous pages' header.
  const systemMode = useSystemColorMode();
  const logoMode = colorMode === 'auto' ? systemMode : colorMode;
  const cfg = themeConfigs[themeVariant];

  const handleCloseWindow = useCallback(() => {
    setCloseHelp('');

    // Browsers allow window.close() only for windows/tabs opened by script.
    window.close();

    setTimeout(() => {
      if (!document.hidden) {
        try {
          // Some browsers require a same-tab self-target before closing.
          window.open('', '_self');
          window.close();
        } catch {
          // Ignore and show manual-close help below.
        }
      }

      if (!document.hidden) {
        setCloseHelp(
          'Authentication is complete. Your browser blocked auto-close for this tab, so you can safely close it manually.',
        );
      }
    }, 150);
  }, []);

  const finalizeCliAuthentication = useCallback(async () => {
    const auth = readStoredAuth();
    if (!auth) {
      setState('signin');
      return;
    }
    if (!(await isTokenAccepted(auth.token))) {
      // A refused sign-in is dropped, and the sign-in form shown.
      forgetStoredAuth();
      setState('signin');
      return;
    }
    const response = await fetch('/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        user_handle: auth.userHandle,
        token: auth.token,
      }),
    });
    if (!response.ok) {
      const text = await response.text();
      throw new Error(text || 'Failed to finalize CLI authentication.');
    }
    setMessage(
      `Successfully logged in as ${formatFriendlyHandle(auth.userHandle)}.`,
    );
    setState('success');
  }, []);

  useEffect(() => {
    finalizeCliAuthentication().catch((error: unknown) => {
      setMessage(
        error instanceof Error ? error.message : 'Authentication failed.',
      );
      setState('signin');
    });
  }, [finalizeCliAuthentication]);

  const renderLayout = (content: React.ReactNode) => (
    <DatalayerThemeProvider
      colorMode={colorMode}
      theme={cfg.primerTheme}
      themeStyles={cfg.themeStyles}
    >
      <Box
        minHeight="100vh"
        bg="canvas.default"
        color="fg.default"
        position="relative"
      >
        <Box
          position="fixed"
          top={0}
          right={0}
          zIndex={20}
          p={3}
          display="flex"
          justifyContent="flex-end"
        >
          <AppearanceControls layout="inline" useStore={useCliThemeStore} />
        </Box>
        {content}
      </Box>
    </DatalayerThemeProvider>
  );

  if (state === 'checking') {
    return renderLayout(
      <Box
        display="flex"
        alignItems="center"
        justifyContent="center"
        minHeight="100vh"
      >
        <Spinner />
      </Box>,
    );
  }

  if (state === 'success') {
    return renderLayout(
      <Box
        minHeight="100vh"
        display="flex"
        alignItems="center"
        justifyContent="center"
        px={3}
        position="relative"
        overflow="hidden"
      >
        <Box position="absolute" inset={0} opacity={0.45} pointerEvents="none">
          {/* In the page's own theme (its appearance menu), not the global store's. */}
          <SvgUsecasesHero palette={getColorPalette(themeVariant, logoMode)} />
        </Box>
        <Box position="absolute" inset={0} pointerEvents="none" zIndex={2}>
          <ConfettiSuccess />
        </Box>
        <Card
          border
          shadow="medium"
          display="block"
          position="relative"
          zIndex={3}
          textAlign="center"
          maxWidth={560}
          p={4}
          data-cli-signin-success=""
        >
          <Box display="flex" justifyContent="center" mb={3}>
            <DatalayerLogoText
              size={32}
              inverse
              variant={themeVariant}
              colorMode={logoMode}
            />
          </Box>
          <Text
            as="h2"
            sx={{ display: 'block', fontSize: 3, fontWeight: 600, mb: 2 }}
          >
            {message || 'Successfully logged in.'}
          </Text>
          <Text as="p" sx={{ color: 'fg.muted', mb: 3 }}>
            You can close this window.
          </Text>
          {closeHelp && (
            <Text as="p" sx={{ color: 'fg.accent', mb: 3 }}>
              {closeHelp}
            </Text>
          )}
          <Box display="flex" justifyContent="center">
            <Button onClick={handleCloseWindow}>Close this window</Button>
          </Box>
        </Card>
      </Box>,
    );
  }

  return renderLayout(
    // The sign-in on a primer-addons Card, so it wears the theme's surface.
    <Box
      minHeight="100vh"
      display="flex"
      alignItems="center"
      justifyContent="center"
      px={3}
      py={4}
    >
      <Card
        border
        shadow="medium"
        display="block"
        width="100%"
        maxWidth={520}
        p={4}
        data-cli-signin=""
      >
        <SignInSimple
          name="Datalayer CLI"
          description="Sign in to continue in your CLI session."
          icon={<ShieldLockIcon size={24} />}
          github
          google
          linkedin
          signUp
          apiKey={false}
          socialSignInNavigationTarget={null}
          onSignIn={async (token, handle) => {
            window.localStorage.setItem(DATALAYER_IAM_TOKEN_KEY, token);
            window.localStorage.setItem(
              DATALAYER_IAM_USER_KEY,
              JSON.stringify({
                handle,
                displayName: handle,
                uid: '',
                firstName: '',
                lastName: '',
                email: '',
              }),
            );
            try {
              await finalizeCliAuthentication();
            } catch (error) {
              setMessage(
                error instanceof Error
                  ? error.message
                  : 'Authentication failed.',
              );
            }
          }}
        />
      </Card>
    </Box>,
  );
}

const rootElement = document.getElementById('root');
if (rootElement) {
  createRoot(rootElement).render(<SignInCLIApp />);
}
