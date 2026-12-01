/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * IAM (Identity and Access Management) API exports.
 *
 * Provides organized access to authentication, OAuth2, and user profile functionality.
 *
 * @module api/iam
 */

export * as authentication from './authentication';
export * as oauth2 from './oauth2';
export * as profile from './profile';
export * as healthz from './healthz';
export * as usage from './usage';
export * as secrets from './secrets';
export * as connectedAgents from './connectedAgents';
export * as trials from './trials';
