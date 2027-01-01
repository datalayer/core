/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * OtelClient – Typed HTTP client for the Datalayer OTEL service.
 *
 * Reads the OTEL service URL from the Datalayer core configuration by default,
 * so callers don't need to pass `baseUrl` unless they want to override it.
 *
 * @example
 * ```ts
 * import { createOtelClient } from '@datalayer/core/otel';
 *
 * const client = createOtelClient({ token: myJwt });
 * const { data: spans } = await client.fetchTraces({ limit: 50 });
 * ```
 */

import { getOtelConsumeUrl } from '../../state/substates/CoreState';
import type { OtelSpan, OtelLog, OtelMetric, OtelQueryResult } from '../types';
import { resolveOtelAuth } from '../auth';
import type {
  OtelSystemData,
  OtelSystemProcess,
  OtelSystemDisk,
  OtelSystemTable,
} from '../hooks';

// ── Fetch helper ────────────────────────────────────────────────────────────

async function otelFetch<T = unknown>(
  url: string,
  token?: string,
  userUid?: string,
  options?: { method?: string; body?: unknown },
): Promise<T> {
  const auth = resolveOtelAuth(token, userUid);
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Cache-Control': 'no-store, no-cache, must-revalidate',
  };
  headers['Authorization'] = `Bearer ${auth.token}`;
  headers['X-Datalayer-User-Uid'] = auth.userUid;
  if (options?.body) {
    headers['Content-Type'] = 'application/json';
  }
  const resp = await fetch(url, {
    method: options?.method ?? 'GET',
    headers,
    body: options?.body != null ? JSON.stringify(options.body) : undefined,
  });
  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    throw new Error(`OTEL API error ${resp.status}: ${text}`);
  }
  return resp.json() as Promise<T>;
}

// ── Options / types ─────────────────────────────────────────────────────────

export interface FetchTokenUsageOptions {
  /** The window, in hours back from now (24 by default). */
  hours?: number;
  /** Only these services (runtimes); every one by default. */
  serviceNames?: string[];
  accountUid?: string;
}

/** One model's tokens in a service, and their list price (`null` when the catalogue names no price). */
export interface OtelTokenUsageModel {
  model: string;
  prompt: number;
  completion: number;
  total: number;
  cost_usd: number | null;
}

/** What `GET /api/otel/v1/metrics/tokens` answers. */
export interface OtelTokenUsage {
  total: number;
  prompt: number;
  completion: number;
  /** The tokens' list price in dollars, those of priced models only. */
  cost_usd: number;
  /** Tokens of models with no price (or no model named): not in `cost_usd`. */
  unpriced_tokens: number;
  by_service: Array<{
    service_name: string;
    total: number;
    prompt: number;
    completion: number;
    cost_usd: number;
    unpriced_tokens: number;
    models: OtelTokenUsageModel[];
  }>;
  window?: { start: number; end: number; hours: number };
  /**
   * When telemetry last reached the store, whatever the account: `at` in
   * unix nanoseconds, from rows ingested since the service started
   * (`ingest`) or from its newest stored file (`files`); `null` with the
   * `reason` when nothing was ever stored or the time could not be read.
   * Absent from a service that does not say it.
   */
  last_received?: OtelLastReceived;
  /**
   * The same for the asked account, known only from what arrived since the
   * service started (`since`, unix nanoseconds): `at` is `null`, with a
   * `reason`, until rows of the account arrive.
   */
  account_last_received?: OtelAccountLastReceived;
}

export interface OtelLastReceived {
  at: number | null;
  source: 'ingest' | 'files' | null;
  reason: string | null;
}

export interface OtelAccountLastReceived {
  at: number | null;
  since: number;
  reason: string | null;
}

export interface OtelClientOptions {
  /**
   * Base URL of the OTEL service.
   * Defaults to `configuration.otelUrl` from the Datalayer core config
   * (i.e. `https://core1.datalayer.run`).
   */
  baseUrl?: string;
  /** JWT bearer token or API key for authentication. */
  token: string;
  /** Explicit user UID; optional when token contains user.uid/sub. */
  userUid?: string;
}

export interface FetchTracesOptions {
  serviceName?: string;
  limit?: number;
}

export interface FetchLogsOptions {
  serviceName?: string;
  severity?: string;
  traceId?: string;
  limit?: number;
}

export interface FetchMetricsOptions {
  serviceName?: string;
  metricName?: string;
  limit?: number;
  /** Optional billing/account scope for account-scoped OTEL queries. */
  accountUid?: string;
}

export interface FetchMetricTotalOptions {
  serviceName?: string;
  limit?: number;
  fallbackWithoutService?: boolean;
  /** Optional billing/account scope for account-scoped OTEL queries. */
  accountUid?: string;
}

function parseMetricValue(raw: Record<string, unknown>): number {
  const candidates = [raw.value, raw.value_double, raw.value_int];
  for (const candidate of candidates) {
    if (typeof candidate === 'number' && Number.isFinite(candidate)) {
      return candidate;
    }
    if (typeof candidate === 'string') {
      const parsed = Number(candidate);
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }
  return 0;
}

function parseMetricTimestamp(raw: Record<string, unknown>): string {
  const candidate =
    raw.timestamp ??
    raw.Timestamp ??
    raw.timestamp_unix_nano ??
    raw.start_time_unix_nano;
  if (typeof candidate === 'string' && candidate.trim().length > 0) {
    return candidate;
  }
  const numeric = Number(candidate);
  if (!Number.isFinite(numeric)) {
    return '';
  }
  if (numeric > 1e15) {
    return new Date(numeric / 1e6).toISOString();
  }
  if (numeric > 1e12) {
    return new Date(numeric / 1e3).toISOString();
  }
  return new Date(numeric).toISOString();
}

function normalizeMetric(raw: Record<string, unknown>): OtelMetric {
  // Preserve the raw nanosecond timestamp for time-series charts.
  let timestampUnixNano: string | undefined;
  const rawNano = raw.timestamp_unix_nano;
  if (typeof rawNano === 'number' && Number.isFinite(rawNano) && rawNano > 0) {
    timestampUnixNano = String(Math.trunc(rawNano));
  } else if (typeof rawNano === 'string') {
    const trimmed = rawNano.trim();
    if (/^\d+$/.test(trimmed) && trimmed !== '0') {
      timestampUnixNano = trimmed;
    }
  }

  return {
    metric_name: String(
      raw.metric_name ?? raw.MetricName ?? raw.name ?? raw.Name ?? '',
    ),
    service_name: String(raw.service_name ?? raw.ServiceName ?? ''),
    value: parseMetricValue(raw),
    unit:
      raw.metric_unit != null
        ? String(raw.metric_unit)
        : raw.MetricUnit != null
          ? String(raw.MetricUnit)
          : raw.unit != null
            ? String(raw.unit)
            : raw.Unit != null
              ? String(raw.Unit)
              : undefined,
    timestamp: parseMetricTimestamp(raw),
    timestamp_unix_nano: timestampUnixNano,
    metric_type:
      raw.metric_type != null
        ? String(raw.metric_type)
        : raw.MetricType != null
          ? String(raw.MetricType)
          : undefined,
    attributes:
      typeof raw.attributes === 'object' && raw.attributes !== null
        ? (raw.attributes as Record<string, unknown>)
        : undefined,
  };
}

// ── OtelClient class ─────────────────────────────────────────────────────────

/**
 * Typed HTTP client for all OTEL service endpoints.
 *
 * Construct via `createOtelClient()` or `new OtelClient(options)`.
 */
export class OtelClient {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly userUid: string;

  constructor(options: OtelClientOptions) {
    this.baseUrl = options.baseUrl ?? getOtelConsumeUrl();
    const auth = resolveOtelAuth(options.token, options.userUid);
    this.token = auth.token;
    this.userUid = auth.userUid;
  }

  // ── Traces ────────────────────────────────────────────────────────────────

  /** List recent spans / traces. */
  async fetchTraces(
    options: FetchTracesOptions = {},
  ): Promise<{ data: OtelSpan[]; count: number }> {
    const params = new URLSearchParams({ limit: String(options.limit ?? 50) });
    if (options.serviceName) params.set('service_name', options.serviceName);
    const resp = await otelFetch<{ data?: OtelSpan[] } | OtelSpan[]>(
      `${this.baseUrl}/api/otel/v1/traces/?${params}`,
      this.token,
      this.userUid,
    );
    const rows = (Array.isArray(resp) ? resp : (resp as any).data) ?? [];
    return { data: rows, count: rows.length };
  }

  /** Fetch all spans for a single trace by `traceId`. */
  async fetchTrace(traceId: string): Promise<{ data: OtelSpan[] }> {
    const resp = await otelFetch<{ data?: OtelSpan[] } | OtelSpan[]>(
      `${this.baseUrl}/api/otel/v1/traces/${traceId}`,
      this.token,
      this.userUid,
    );
    const rows = (Array.isArray(resp) ? resp : (resp as any).data) ?? [];
    return { data: rows };
  }

  // ── Logs ──────────────────────────────────────────────────────────────────

  /** List recent log records. */
  async fetchLogs(
    options: FetchLogsOptions = {},
  ): Promise<{ data: OtelLog[]; count: number }> {
    const params = new URLSearchParams({ limit: String(options.limit ?? 100) });
    if (options.serviceName) params.set('service_name', options.serviceName);
    if (options.severity) params.set('severity', options.severity);
    if (options.traceId) params.set('trace_id', options.traceId);
    const resp = await otelFetch<{ data?: OtelLog[] } | OtelLog[]>(
      `${this.baseUrl}/api/otel/v1/logs/?${params}`,
      this.token,
      this.userUid,
    );
    const rows = (Array.isArray(resp) ? resp : (resp as any).data) ?? [];
    return { data: rows, count: rows.length };
  }

  // ── Metrics ───────────────────────────────────────────────────────────────

  /** List recent metric data points. */
  async fetchMetrics(
    options: FetchMetricsOptions = {},
  ): Promise<{ data: OtelMetric[]; count: number }> {
    const params = new URLSearchParams({ limit: String(options.limit ?? 50) });
    if (options.serviceName) params.set('service_name', options.serviceName);
    if (options.metricName) params.set('metric_name', options.metricName);
    if (options.accountUid) params.set('account_uid', options.accountUid);
    const resp = await otelFetch<{ data?: OtelMetric[] } | OtelMetric[]>(
      `${this.baseUrl}/api/otel/v1/metrics/?${params}`,
      this.token,
      this.userUid,
    );
    const rows = (Array.isArray(resp) ? resp : (resp as any).data) ?? [];
    const normalized = Array.isArray(rows)
      ? rows.map(row =>
          normalizeMetric(row as unknown as Record<string, unknown>),
        )
      : [];
    return { data: normalized, count: normalized.length };
  }

  /**
   * The tokens agents counted over the last `hours` (24 by default): total,
   * prompt and completion, overall and per service, in one request — the
   * service reads each counter's increase over the window in one scan. The
   * answer also says when telemetry last reached the store (`last_received`),
   * so a total of 0 can be told from a store that stopped receiving.
   */
  async fetchTokenUsage(
    options: FetchTokenUsageOptions = {},
  ): Promise<OtelTokenUsage> {
    const params = new URLSearchParams({ hours: String(options.hours ?? 24) });
    for (const name of options.serviceNames ?? []) {
      params.append('service_name', name);
    }
    if (options.accountUid) params.set('account_uid', options.accountUid);
    const resp = await otelFetch<OtelTokenUsage>(
      `${this.baseUrl}/api/otel/v1/metrics/tokens?${params}`,
      this.token,
      this.userUid,
    );
    return {
      total: Number(resp.total ?? 0),
      prompt: Number(resp.prompt ?? 0),
      completion: Number(resp.completion ?? 0),
      cost_usd: Number(resp.cost_usd ?? 0),
      unpriced_tokens: Number(resp.unpriced_tokens ?? 0),
      by_service: Array.isArray(resp.by_service) ? resp.by_service : [],
      window: resp.window,
      last_received: resp.last_received,
      account_last_received: resp.account_last_received,
    };
  }

  /** Sum all values for one metric name, with optional service filter. */
  async fetchMetricTotal(
    metricName: string,
    options: FetchMetricTotalOptions = {},
  ): Promise<number> {
    const {
      serviceName,
      limit = 500,
      fallbackWithoutService = true,
      accountUid,
    } = options;
    const filtered = await this.fetchMetrics({
      metricName,
      serviceName,
      limit,
      accountUid,
    });
    const filteredTotal = filtered.data.reduce(
      (sum, row) => sum + Number(row.value || 0),
      0,
    );
    if (filteredTotal > 0 || !serviceName || !fallbackWithoutService) {
      return filteredTotal;
    }

    const unfiltered = await this.fetchMetrics({
      metricName,
      limit,
      accountUid,
    });
    return unfiltered.data.reduce(
      (sum, row) => sum + Number(row.value || 0),
      0,
    );
  }

  // ── Services ──────────────────────────────────────────────────────────────

  /** List known service names observed in traces. */
  async fetchServices(): Promise<string[]> {
    const resp = await otelFetch<
      | { services?: string[] }
      | { data?: Array<{ service_name: string }> }
      | string[]
    >(
      `${this.baseUrl}/api/otel/v1/traces/services/list`,
      this.token,
      this.userUid,
    );
    if (Array.isArray(resp)) return resp as string[];
    const byServices = (resp as any).services;
    if (Array.isArray(byServices)) return byServices;
    const byData = (resp as any).data;
    if (Array.isArray(byData)) {
      return byData.map((r: Record<string, unknown>) =>
        String(r.service_name ?? r.name ?? ''),
      );
    }
    return [];
  }

  // ── Stats ─────────────────────────────────────────────────────────────────

  /** Fetch storage / ingestion statistics. */
  async fetchStats(): Promise<Record<string, unknown>> {
    return otelFetch<Record<string, unknown>>(
      `${this.baseUrl}/api/otel/v1/stats/`,
      this.token,
      this.userUid,
    );
  }

  // ── SQL query ─────────────────────────────────────────────────────────────

  /**
   * Execute an ad-hoc DataFusion SQL query against the OTEL service.
   *
   * Available tables: `spans`, `logs`, `metrics`.
   */
  async executeQuery(sql: string): Promise<OtelQueryResult> {
    return otelFetch<OtelQueryResult>(
      `${this.baseUrl}/api/otel/v1/query/`,
      this.token,
      this.userUid,
      { method: 'POST', body: { sql } },
    );
  }

  // ── System ────────────────────────────────────────────────────────────────

  /**
   * Fetch system statistics (platform_admin only).
   *
   * Returns process memory/CPU, disk usage, and per-table row counts.
   */
  async fetchSystem(): Promise<OtelSystemData> {
    const resp = await otelFetch<{ data?: OtelSystemData } | OtelSystemData>(
      `${this.baseUrl}/api/otel/v1/system/`,
      this.token,
      this.userUid,
    );
    return ((resp as any).data ?? resp) as OtelSystemData;
  }
}

// ── Factory ──────────────────────────────────────────────────────────────────

/**
 * Create a new `OtelClient`.
 *
 * The `baseUrl` defaults to `configuration.otelUrl` from the Datalayer core
 * configuration store, so only pass it when you want to override the default.
 *
 * @example
 * ```ts
 * const client = createOtelClient({ token: jwt });
 * const services = await client.fetchServices();
 * ```
 */
export function createOtelClient(options: OtelClientOptions): OtelClient {
  return new OtelClient(options);
}

// Re-export system data types for convenience.
export type {
  OtelSystemData,
  OtelSystemProcess,
  OtelSystemDisk,
  OtelSystemTable,
};
