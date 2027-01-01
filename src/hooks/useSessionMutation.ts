/*
 * Copyright (c) 2023-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

import {
  useMutation,
  type UseMutationOptions,
  type UseMutationResult,
} from '@tanstack/react-query';
import { inSession } from '../state/inSession';

/**
 * `useMutation` for a change whose answer is written in the cache: answered
 * after the person who made it has left, it fails instead, and nothing of
 * theirs is written where the next person reads.
 */
export const useSessionMutation = <
  TData = unknown,
  TError = Error,
  TVariables = void,
  TContext = unknown,
>({
  mutationFn,
  ...options
}: UseMutationOptions<TData, TError, TVariables, TContext> & {
  mutationFn: NonNullable<
    UseMutationOptions<TData, TError, TVariables, TContext>['mutationFn']
  >;
}): UseMutationResult<TData, TError, TVariables, TContext> =>
  useMutation({
    ...options,
    mutationFn: (variables, context) =>
      inSession(() => mutationFn(variables, context)),
  });
