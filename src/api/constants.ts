/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * API base paths for different service domains
 */
export const API_BASE_PATHS = {
  AI_AGENTS: '/api/ai-agents/v1',
  CONTENTS: '/api/contents/v1',
  IAM: '/api/iam/v1',
  MCP: '/api/mcp/v1',
  OTEL: '/api/otel/v1',
  RUNTIMES: '/api/runtimes/v1',
  SCHEDULER: '/api/scheduler/v1',
  SPACER: '/api/spacer/v1',
} as const;

/**
 * Default service URLs for the Datalayer platform
 */
export const DEFAULT_SERVICE_URLS = {
  /** Default URL for AI Agents (durable agent management) service */
  AI_AGENTS: 'https://run1.datalayer.run',
  /**
   * Default URL for the Contents service.
   *
   * The same host as RUNTIMES: Contents runs on the runtimes plane, where the NFS that backs the Home Folder and Volumes lives,
   * so the service sits beside the storage it serves rather than a network
   * away from it.
   */
  CONTENTS: 'https://run1.datalayer.run',
  /** Default URL for IAM (Identity and Access Management) service */
  IAM: 'https://core1.datalayer.run',
  /**
   * Default URL of the Jupyter MCP Server, the hosted MCP endpoint.
   *
   * This is the MCP resource itself — the URL an agent connects to and the
   * audience a token names — so it ends in `/mcp`. The gateway's REST
   * routes (`/api/mcp/v1/...`) live on the same host, one path segment up.
   */
  JUPYTER_MCP_SERVER: 'https://mcp.datalayer.run/mcp',
  /** Default URL for OTEL (OpenTelemetry observability) service */
  OTEL: 'https://core1.datalayer.run',
  /** Default URL for Runtimes service */
  RUNTIMES: 'https://run1.datalayer.run',
  /** Default URL for Scheduler (cron schedules and runs) service */
  SCHEDULER: 'https://core1.datalayer.run',
  /** Default URL for Spacer (workspaces and collaboration) service */
  SPACER: 'https://core1.datalayer.run',
} as const;
