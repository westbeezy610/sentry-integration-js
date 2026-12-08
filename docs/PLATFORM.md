# Platform architecture: from integration to platform

Companion to [STRATEGY.md](STRATEGY.md) (positioning + open questions) and
[INSIGHTS.md](INSIGHTS.md) (the data layer). This document defines what
"platform" means concretely for this project, the target architecture, and
the phased path to it.

## Definition

A library does a job. A platform is **a contract others build on** plus
**surfaces that compound**. Concretely:

| Platform ingredient | Status |
| ------------------- | ------ |
| Capture engine (db/auth/storage/functions/realtime, v7+v8 adapters) | ✅ built (`domains.js`, `v7.js`, `v8.js`) |
| Data contract (insights snapshot schema) | ✅ exists informally (`insights.js`) — needs formalizing |
| Extensibility (sinks, plugins, processors) | ⚠️ partial (`onFlush`, option callbacks) |
| Destination (control plane: ingest, dashboards, alerts) | ❌ |
| Onboarding surface | ⚠️ doctor CLI stops at diagnosis |
| Vendor neutrality | ❌ hard-coupled to Sentry |

## Target architecture

```
                ┌───────────────────────────────────────────┐
                │              APP RUNTIME                  │
                │                                           │
  supabase-js ──▶  @supabase/observability-core (engine)    │
                │    ├─ domains: db/auth/storage/fn/rt      │
                │    ├─ insights store (bounded)            │
                │    └─ plugin hooks + SINK API             │
                │         │            │           │        │
                │    sentry-v7/v8   otel-export   webhook   │
                │    adapters       (Datadog,     sink      │
                │                   Honeycomb,…)            │
                └─────────┬─────────────┬───────────────────┘
                          │ flush       │ OTel spans
                          ▼             ▼
                ┌─────────────────┐   any APM the user already runs
                │  CONTROL PLANE  │
                │  ingest API     │
                │  timeseries DB  │
                │  Supabase-native dashboards                 │
                │    (slowest queries, RLS failures,          │
                │     error hotspots)                         │
                │  alerts · API · billing                     │
                └─────────────────┘
```

### 1. Engine extraction (the actual platformization)

Split the monolith into packages:

- **`@supabase/observability-core`** - framework-agnostic capture engine +
  insights store. Knows nothing about Sentry.
- **`@supabase/observability-sentry-v7` / `-v8`** - the current adapters (this
  repo's `v7.js`/`v8.js` become thin).
- **`@supabase/observability-otel`** - OpenTelemetry exporter mapping captured
  operations to OTel semantics (`db.system=postgresql`, `db.operation`,
  `db.table`, `peer.service=<project-ref>`).
- **`@supabase/observability-schema`** - the versioned data contract.

The OTel adapter is the highest-leverage single move: it decouples *what we
capture* from *where it goes*. A component that only feeds Sentry is a
feature; one that feeds anything (Datadog, Honeycomb, Grafana, warehouses) is
infrastructure.

### 2. The data contract

Publish the insights snapshot as a versioned schema with stability guarantees
("v1 fields never break; additive changes bump minor"). Consumers - dashboards,
alerting rules, CI gates ("no table's p95 regressed >50%") - build against the
schema, not against our internals.

### 3. Extensibility API

Generalize the existing seams:

- `onFlush` → **sink API**: `sinks: [sentrySink(), otelSink(), webhookSink(url), warehouseSink(...)]`
- **plugin hooks**: `onOperation`, `onAuthEvent`, `onStorageEvent` for
  third-party processors
- **processors**: pluggable redaction/sampling/PII policies (packages)

### 4. Control plane (the monetizable surface)

Ingest endpoint → timeseries storage → Supabase-native UX (slowest-query
leaderboards over time, RLS failure analytics, error hotspots) → alerts →
API + billing. See [INSIGHTS.md](INSIGHTS.md) for the product plan and
pricing shape. The engine ships free everywhere; only the destination charges.

### 5. Onboarding rail

`npx supabase-observability init` - writes config, provisions an ingest key,
runs the doctor's checks, and verifies end-to-end with a synthetic operation.
The doctor CLI (shipped) already earns trust through diagnosis; onboarding is
the next verb and the activation funnel into the control plane.

## Two strategic paths

|  | Path A: own it | Path B: partner |
| --- | --- | --- |
| Play | Build the control plane, free engine + paid hosted dashboard | Pitch schema + engine upstream (Supabase `supabase.telemetry`, or Sentry adopting the schema for the built-in integration) |
| Pros | Full equity, full control | Distribution in weeks, not quarters |
| Cons | Needs funding + infra | Less equity, roadmap dependency |

**The play: build engine + schema regardless.** Both paths require exactly
that work and it is cheap. Then pitch Path B with Path A as the walk-away -
leverage comes from the alternative. This resolves open question #5 in
[STRATEGY.md](STRATEGY.md) operationally.

## Phased roadmap

| Phase | Deliverables | Signal to advance |
| ----- | ------------ | ----------------- |
| 1 - Vendor-neutral engine (weeks) | Monorepo split, sink API, OTel exporter, schema package v1 | Engine installable without Sentry; first external consumer of the schema |
| 2 - Tangible platform touch (weeks) | `init` CLI command, local dev dashboard (`npx` command rendering the snapshot) | Activation: % of instrumented users running `init` |
| 3 - Control plane beta (quarter) | Ingest API, dashboards, alerts; 5-10 design partners | Retention of partner projects; willingness to pay |
| 4 - Ecosystem (quarter+) | Partner sinks, processor packages, Supabase/Sentry partnership resolution | Path A vs B decision lands |

## Trust architecture (non-negotiable)

A platform implies data egress, so the privacy posture becomes product:

- Local redaction and aggregation **before** anything leaves the runtime
  (already enforced: structural identifiers only in `domains.js`)
- Opt-in shipping only (`flushIntervalMs` / `onFlush` / explicit sinks)
- Schema guarantees: no free-form payloads in v1 event types
- Later: SOC2-style posture for the control plane

## Non-goals

- Becoming a generic APM - we lose to Sentry/Datadog on breadth, win on
  Supabase-native depth.
- Gating the engine - the free open capture layer is the distribution moat.
- Building the control plane before Phase 1 - a hosted dashboard without a
  vendor-neutral engine is a feature, not a platform.
