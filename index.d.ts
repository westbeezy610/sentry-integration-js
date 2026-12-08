import { SupabaseClient } from "@supabase/supabase-js";

// Self-contained structural types: the declaration file must not depend on
// the bare `@sentry/types` specifier, so consumers resolve these types
// regardless of their SDK packaging (Sentry SDKs re-export equivalent types).
type SentryEvent = Record<string, unknown>;
type SentryEventProcessor = (event: SentryEvent) => SentryEvent | null | undefined | Promise<SentryEvent | null | undefined>;
type SentryV7Hub = {
  addBreadcrumb: (breadcrumb: unknown) => void;
  captureException: (error: unknown, hint?: unknown) => unknown;
  captureEvent: (event: unknown) => void;
  getScope: () => {
    getTransaction?: () => { startChild: (...args: unknown[]) => { setHttpStatus?: (status: number) => void; setStatus?: (status: unknown) => void; finish: () => void } | undefined } | undefined;
  };
};

export type DbOperation =
  | "select"
  | "insert"
  | "upsert"
  | "update"
  | "delete"
  | "rpc";

export type AuthMethod =
  | "signUp"
  | "signInWithPassword"
  | "signInWithOtp"
  | "signInWithOAuth"
  | "signInWithSSO"
  | "signInWithIdToken"
  | "signInAnonymously"
  | "verifyOtp"
  | "verifyOTP"
  | "resend"
  | "resetPasswordForEmail"
  | "signOut"
  | "getSession"
  | "getUser"
  | "updateUser"
  | "setSession"
  | "refreshSession"
  | "reauthenticate"
  | "exchangeCodeForSession"
  | "getUserIdentities"
  | "linkIdentity"
  | "unlinkIdentity";

export type StorageMethod =
  | "upload"
  | "update"
  | "move"
  | "copy"
  | "remove"
  | "download"
  | "list"
  | "exists"
  | "createSignedUrl"
  | "createSignedUrls"
  | "createSignedUploadUrl"
  | "uploadToSignedUrl";

export type FunctionsMethod = "invoke";

export type InsightsOptions = {
  /** Emit the report as a Sentry event on an interval. Timer is unref'd where supported, so it never keeps the process alive. */
  flushIntervalMs?: number;
  /** Receive every snapshot as it is flushed - ship it to your own endpoint, logger, or APM tool. */
  onFlush?: (snapshot: InsightsSnapshot) => void;
};

export type InsightsRecord = {
  key: string;
  calls: number;
  errors: number;
  avgMs?: number;
  p95Ms?: number;
  maxMs?: number;
  operations: Record<string, number>;
};

export type InsightsIssue = {
  category: string;
  errors: number;
  keys: Array<{ key: string; count: number }>;
};

export type InsightsRepeat = {
  key: string;
  calls: number;
  maxInTrace: number;
  /** true when maxInTrace >= 6 - a likely N+1 query pattern */
  n1: boolean;
};

export type InsightsSnapshot = {
  startedAt: string;
  capturedAt: string;
  totals: { calls: number; errors: number; durationMs: number };
  db: { tables: InsightsRecord[]; slowest: InsightsRecord[]; repeats: InsightsRepeat[] };
  auth: { methods: InsightsRecord[] };
  storage: { buckets: InsightsRecord[] };
  functions: { invocations: InsightsRecord[] };
  realtime: { channels: InsightsRecord[] };
  issues: InsightsIssue[];
};

export type Sink = {
  name: string;
  /** Called synchronously per captured operation. */
  record?: (entry: {
    domain: string;
    key: string;
    operation?: string;
    ok?: boolean;
    durationMs?: number;
    startedAt?: number;
    errorCategory?: string;
    traceId?: string;
  }) => void;
  /** Called with the full insights snapshot when the collector flushes. */
  flush?: (snapshot: InsightsSnapshot) => void | Promise<void>;
};

type IntegrationOptions = {
  tracing: boolean;
  errors: boolean;
  breadcrumbs: boolean;
  operations: DbOperation[];
  /** Instrument auth calls. `true` enables the sensible default set; pass an array of methods for full control. */
  auth: boolean | AuthMethod[];
  /** Instrument storage calls (upload, download, signed URLs, ...). */
  storage: boolean | StorageMethod[];
  /** Instrument edge function invocations. */
  functions: boolean | FunctionsMethod[];
  /** Instrument realtime channel lifecycles. */
  realtime: boolean;
  /** Aggregate per-table/auth/storage/function stats in-process. `getSupabaseInsights()` reads them. */
  insights: boolean | InsightsOptions;
  /** Destinations for captured telemetry (see `otlpSink`, `webhookSink`, `consoleSink`). */
  sinks: Sink[];
  /** Span-budget preset: "minimal" (queries only), "standard" (default), "full" (adds hot-path auth reads). Explicit options always win over the preset. */
  spans: "minimal" | "standard" | "full";
  /** Attach a Supabase Studio Table Editor deep link to query spans/breadcrumbs. */
  studioLinks: boolean;
  /** Base URL for Studio links (change for self-hosted Studio). */
  studioUrl: string;
  /** Log instrumentation decisions to `console.debug` - invaluable when debugging SDK copy mismatches. */
  debug: boolean;
  shouldCreateSpan: (payload: Payload) => boolean;
  shouldCreateBreadcrumb: (payload: Payload) => boolean;
  sanitizeBody(table: string, key: string, value: unknown): any;
};

/**
@returns Sentry JavaScript SDK v8 Integration that can be used to instrument Supabase JavaScript SDK instrumentation.

https://docs.sentry.io/platforms/javascript/configuration/integrations/

@example
```
import * as Sentry from "@sentry/browser";
import { createClient } from "@supabase/supabase-js";
import { supabaseIntegration } from "@supabase/sentry-js-integration";

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

Sentry.init({
  dsn: SENTRY_DSN,
  integrations: [
    supabaseIntegration(supabase, Sentry, {
      tracing: true,
      breadcrumbs: true,
      errors: true,
    }),
  ],
});
```
*/
export function supabaseIntegration(
  SupabaseClient: any,
  SentryNamespace: {
    startInactiveSpan: (...args: any[]) => any;
    captureException: (...args: any[]) => any;
    addBreadcrumb: (...args: any[]) => any;
  },
  options?: Partial<IntegrationOptions>
);

/**
Instruments an initialized Supabase client instance on demand. The reliable way to cover per-request clients in Next.js App Router, SvelteKit, Remix and @supabase/ssr setups, where Sentry's config file and application code can end up with different copies of supabase-js.

@example
```
import * as Sentry from "@sentry/node";
import { instrumentSupabaseClient } from "@supabase/sentry-js-integration";

export function createRequestClient() {
  const client = createServerClient(SUPABASE_URL, SUPABASE_KEY, { cookies });
  instrumentSupabaseClient(client, Sentry);
  return client;
}
```
*/
export function instrumentSupabaseClient(
  supabaseClient: SupabaseClient,
  SentryNamespace: {
    startInactiveSpan: (...args: any[]) => any;
    captureException: (...args: any[]) => any;
    addBreadcrumb: (...args: any[]) => any;
  },
  options?: Partial<IntegrationOptions>
): () => void;

/**
@returns Sentry JavaScript SDK v7 Integration that can be used to instrument Supabase JavaScript SDK instrumentation.

https://docs.sentry.io/platforms/javascript/configuration/integrations/

@example
```
import * as Sentry from "@sentry/browser";
import { SupabaseClient } from "@supabase/supabase-js";
import { SupabaseIntegration } from "@supabase/sentry-js-integration";

Sentry.init({
  dsn: SENTRY_DSN,
  integrations: [
    new SupabaseIntegration(SupabaseClient, {
      tracing: true,
      breadcrumbs: true,
      errors: true,
    }),
  ],
});
```
*/
export class SupabaseIntegration {
  name: string;
  constructor(SupabaseClient: any, options?: Partial<IntegrationOptions>);
  setupOnce(): void;
  setupOnce(
    addGlobalEventProcessor: (callback: SentryEventProcessor) => void,
    getCurrentHub: () => SentryV7Hub
  ): void;
}

/**
Returns the current Supabase Insights snapshot, or `null` if nothing has been recorded yet.
Requires `insights: true` (or an insights object) in the integration options.
*/
export function getSupabaseInsights(): InsightsSnapshot | null;

/**
Emits the current insights snapshot as a Sentry event (`captureEvent`).
Returns the flushed snapshot, or `null` if nothing has been recorded.
*/
export function flushSupabaseInsights(
  SentryNamespace: { captureEvent: (event: unknown) => void }
): InsightsSnapshot | null;

/** Clears all collected insights. */
export function resetSupabaseInsights(): void;

/**
Creates an OpenTelemetry OTLP/JSON span sink. Queues one span per captured operation and POSTs OTLP/JSON batches to the endpoint when the insights collector flushes. Works with any OTLP/HTTP collector (OpenTelemetry Collector, Datadog, Honeycomb, Grafana Tempo, Jaeger, ...).
*/
export function otlpSink(options: {
  url: string;
  headers?: Record<string, string>;
  serviceName?: string;
  serviceVersion?: string;
  maxBatchSize?: number;
}): Sink & { stats(): { pending: number; dropped: number } };

/**
POSTs the full insights snapshot to an HTTP endpoint on every flush.
*/
export function webhookSink(
  url: string,
  options?: { headers?: Record<string, string> }
): Sink;

/**
Logs the insights snapshot on every flush (local development).
*/
export function consoleSink(options?: { logger?: Console }): Sink;

/**
Composes several sinks into one defensive registry (record/flush fan-out).
*/
export function createSinkRegistry(sinks: Sink[]): {
  record(entry: Parameters<Sink["record"]>[0]): void;
  flush(snapshot: InsightsSnapshot): Promise<void>;
};

export type SupabaseErrorTaxonomy = {
  category: string;
  title: string;
  hint: string;
  severity: "error" | "warning";
  actionable: boolean;
  docUrl: string;
};

/**
Classifies a Supabase error (PostgREST/Postgres/GoTrue/storage) into a stable, Supabase-native taxonomy with an actionable fix hint and documentation URL. Returns `null` when the error matches no known pattern.

Captured errors carry this automatically as `error.taxonomy` when a specific pattern matches, and insights aggregate categories under `issues`.
*/
export function classifySupabaseError(
  error: { code?: string; message?: string; details?: string; status?: number }
): SupabaseErrorTaxonomy | null;

/** The stable list of taxonomy categories (part of the data contract). */
export const TAXONOMY_CATEGORIES: string[];

/**
Compares two insights snapshots for CI regression gating: p95 latency increases, error-count regressions, new failing keys, and error-taxonomy growth.
*/
export function compareInsightSnapshots(
  baseline: InsightsSnapshot,
  current: InsightsSnapshot,
  options?: { p95IncreasePct?: number; minCalls?: number }
): {
  ok: boolean;
  regressions: Array<Record<string, unknown>>;
  newIssues: Array<Record<string, unknown>>;
  summary: Record<string, unknown>;
};

export type Payload = {
  method: "GET" | "HEAD" | "POST" | "PATCH" | "DELETE";
  url: URL;
  headers: Record<string, string>;
  schema?: string;
  body?: unknown;
};
