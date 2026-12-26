# Changelog

All notable changes to this project are documented in this file.
The format follows [Keep a Changelog](https://keepachangelog.com/) and the
project adheres to [Semantic Versioning](https://semver.org/).

## [0.4.0] - 2026-12-08

### Added

**Full-suite instrumentation** (shared by the v7 and v8 integrations; active when an initialized client instance is passed):

- Auth (GoTrue) spans/breadcrumbs for the default lifecycle method set (`signUp`, `signInWithPassword`, `signInWithOtp`, `verifyOtp`, `signOut`, `updateUser`, ...). Hot-path cache reads (`getSession`, `getUser`) are opt-in via `auth: [...]` or `spans: "full"`. Credentials, emails and bodies are never captured.
- Storage spans/breadcrumbs (`upload`, `download`, `move`, `remove`, signed URLs, ...) with bucket + path identifiers only.
- Edge Functions spans/breadcrumbs (`invoke`).
- Realtime channel subscribe lifecycle spans + removal breadcrumbs.
- `rpc()` and `schema()` query instrumentation (previously invisible - RPC bypasses `from()`), `rpc` as a first-class operation, `sanitizeBody` applied to RPC bodies.
- `db.operation` attribute on query spans (feeds Sentry's Queries view; issue #5).

**Reliability:**

- `instrumentSupabaseClient(client, Sentry)` - instruments per-request clients (Next.js App Router, SvelteKit, Remix, `@supabase/ssr`) on their own supabase-js copy. Fixes the silent server-side no-op ([issue #18](https://github.com/supabase-community/sentry-integration-js/issues/18)). Idempotent, disposer-returning, coexists with init-time integrations.
- `debug` option logging instrumentation decisions.
- Safe handling of `accessToken`-mode clients (throwing auth proxy).
- `supabase-sentry-doctor` CLI: duplicate-span, class-copy-mismatch, error-capture and SDK-version findings.

**Insights:**

- Opt-in aggregation (`insights: true` / `{ flushIntervalMs, onFlush }`): per-table/auth-method/bucket/function/channel volume, errors, avg/p95/max; slowest tables; N+1 candidates; error-taxonomy issues. Serverless-safe unref'd timers; no network writes by default.
- `getSupabaseInsights()`, `flushSupabaseInsights()`, `resetSupabaseInsights()`.
- Trace-correlated `db.repeats` (same-table repetition within a single trace).

**Agent-native telemetry:**

- Supabase-native error taxonomy: `classifySupabaseError()` classifies Postgres/PGRST/GoTrue/storage errors with actionable hints + doc URLs; captured errors carry `error.taxonomy`; insights aggregate `issues`.
- `npx supabase-observability-mcp` - dependency-free Model Context Protocol server exposing insights, diagnosis, classification and the regression gate to AI coding agents. The `insights` tool reads app snapshots from `SUPABASE_OBSERVABILITY_SNAPSHOT_FILE` (or a CLI argument), since the server runs in its own process.
- `npx supabase-observability-gate baseline.json current.json` - CI regression gate over insights snapshots (p95/errors/taxonomy), exit-code based.

**Platform:**

- **Sink API** (`sinks: [sink]`): `{ name, record?, flush? }` objects that decouple capture from destination. Built-ins: `otlpSink()` (OTLP/JSON spans to any OpenTelemetry collector - Datadog, Honeycomb, Grafana Tempo, Jaeger), `webhookSink()` (snapshot POST), `consoleSink()` (dev).
- **Span presets**: `spans: "minimal" | "standard" | "full"` cost control. Explicit options always win over the preset.
- **Studio deep links**: `studioLinks: true` (+ `studioUrl` for self-hosted) attaches Table Editor URLs to query spans/breadcrumbs (issue #2).
- Versioned data contract: `schema/insights-snapshot-v1.schema.json`.

### Changed

- `_restore()` now merges registry entries per object instead of losing all but the last patched method.
- `Payload` type unchanged; `index.d.ts` extended for the full public API.

## [0.3.0] - 2024-09-03

- Maintenance release: dependency and CI updates.

## [0.2.0] - 2024-06-03

- Sentry SDK v8 support (`supabaseIntegration`), with v7 (`SupabaseIntegration`) retained.

## [0.1.0] - 2024-02-13

- Initial release: query instrumentation (select/insert/upsert/update/delete) with spans, breadcrumbs, non-throwable error capture, `sanitizeBody`, `shouldCreateSpan`/`shouldCreateBreadcrumb` filters for Sentry SDK v7.
