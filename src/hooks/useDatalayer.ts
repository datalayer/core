/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

import { useLocation } from './useLocation';
import { useNavigate } from './useNavigate';
import { useToast } from './useToast';
// import { useRuMnock } from './../mocks';
import { useIAMStore } from '../state';
import { inSession } from '../state/inSession';
import { requestDatalayerAPI } from '../api/DatalayerApi';
import { isPublicPath } from '../routes/publicPaths';
import type {
  IRequestDatalayerAPIOptions,
  RunResponseError,
} from '../api/DatalayerApi';

export type IDatalayerRequestProps = {
  /**
   * React router login route
   *
   * @default '/login'
   */
  loginRoute?: string;
  /**
   * Notify user through toast on errors.
   *
   * @default true
   */
  notifyOnError?: boolean;
  /**
   * Answer even when the person who asked is not signed in any more. For
   * the request that ends the session, and no other.
   *
   * @default false
   */
  acrossSessions?: boolean;
};

export interface DatalayerRequest
  extends IDatalayerRequestProps, IRequestDatalayerAPIOptions {}

export function useDatalayer(props: IDatalayerRequestProps = {}) {
  const { loginRoute = '/login', notifyOnError = true } = props;
  const location = useLocation();
  const resolveLoginRoute = (candidateRoute: string): string => {
    if (candidateRoute !== '/login') {
      return candidateRoute;
    }

    const pathname = location.pathname || '';
    const kernelsPrefix = '/jupyter/kernels';
    const iamPrefix = '/jupyter/iam';

    if (pathname.includes(kernelsPrefix)) {
      const [base] = pathname.split(kernelsPrefix);
      return `${base}${kernelsPrefix}/login`;
    }

    if (pathname.includes(iamPrefix)) {
      const [base] = pathname.split(iamPrefix);
      return `${base}${iamPrefix}/login`;
    }

    return candidateRoute;
  };
  /*
  // TODO Fix the conditional hook call.
  const coreStore = useCoreStore();
  // Don't remove === true for the test, otherwise it will always be true???
  if (coreStore.configuration.useMock === true) {
    return useDatalayerMock();
  }
  */
  const { enqueueToast } = useToast();
  const iamStore = useIAMStore();
  const navigate = useNavigate();
  const requestDatalayer = async <T = any>(
    request: DatalayerRequest,
  ): Promise<T> => {
    const {
      loginRoute: loginRoute_ = loginRoute,
      notifyOnError: notifyOnError_ = notifyOnError,
      acrossSessions = false,
      ...apiRequest
    } = request;
    const token = apiRequest.token ?? iamStore.token;
    const ask = () => requestDatalayerAPI<T>({ ...apiRequest, token });
    return (acrossSessions ? ask() : inSession(ask, iamStore.user?.uid))
      .then(resp => {
        return resp;
      })
      .catch(error => {
        if ((error as RunResponseError).name === 'RunResponseError') {
          const responseError = error as RunResponseError;
          const isForbidden = responseError.response.status === 403;
          if (responseError.response.status === 401) {
            console.log('Datalayer sent a 401 return code.');
            const resolvedLoginRoute = resolveLoginRoute(loginRoute_);
            const isPublicRoute = isPublicPath(location.pathname || '');
            const alreadyOnLoginRoute =
              location.pathname === resolvedLoginRoute ||
              location.pathname.endsWith('/login');

            if (!alreadyOnLoginRoute && !isPublicRoute) {
              iamStore.logout();
              navigate(resolvedLoginRoute);
            }
          } else {
            if (notifyOnError_ && !isForbidden) {
              // One toast per failed request, its lines together and each once,
              // rather than a toast for its message and one for its exception.
              const once = (lines: unknown[]): string =>
                Array.from(
                  new Set(
                    lines.map(line => `${line ?? ''}`.trim()).filter(Boolean),
                  ),
                ).join('\n');
              const warnings = once(responseError.warnings ?? []);
              if (warnings) {
                enqueueToast(warnings, { variant: 'warning' });
              }
              enqueueToast(
                once([
                  ...(responseError.errors ?? []),
                  responseError.message || 'API Error',
                  responseError.exceptionMessage,
                ]),
                { variant: 'error' },
              );
            }
          }
          const response = {
            success: false,
            sucess: false,
            message: responseError.message,
            errors: responseError.errors,
            warnings: responseError.warnings,
            detail: responseError.detail,
            status: responseError.response.status,
            code:
              responseError.response.status === 403
                ? 'FORBIDDEN'
                : `HTTP_${responseError.response.status}`,
          } as T;
          return response;
        }
        if (error?.name === 'SessionChangedError') {
          // Nobody to tell: whoever asked has left.
          throw error;
        }
        // The error is not an RunResponseError...log it and throw it.
        console.log('Error', error);
        // An expired token is not an error to show: the application's
        // onTokenExpired listener ends the session and opens the home page.
        if (notifyOnError_ && error?.name !== 'TokenExpiredError') {
          enqueueToast(`${error.message}`, { variant: 'error' });
        }
        throw error;
      });
  };
  return { requestDatalayer };
}

export default useDatalayer;
