# Supabase Insights - from instrumentation to product

The `insights` option (see the [README](../README.md#supabase-insights)) turns
this package from a passive reporter into a data source: it aggregates every
instrumented Supabase operation - queries, auth, storage, functions, realtime -
into a bounded, in-process snapshot with per-key volume, errors and latency
percentiles.

This document describes what that data is worth and how it becomes a product.

## What the data answers

| Question                                              | Snapshot field                  |
| ----------------------------------------------------- | ------------------------------- |
| Which tables are slowest?                             | `db.tables` sorted by `p95Ms` / `db.slowest` |
| Which tables fail most?                               | `db.tables[].errors`            |
| Is this table read- or write-heavy?                   | `db.tables[].operations`        |
| Which auth flows break (signup, OTP, OAuth)?          | `auth.methods[].errors`         |
| Which buckets are hot / failing?                      | `storage.buckets`               |
| Which edge functions are invoked most and error?      | `functions.invocations`         |
| Are realtime channels flapping?                       | `realtime.channels[].errors`    |
| Where is the volume going up week over week?          | flush snapshots over time       |

These are the exact questions support, growth and platform teams ask about a
Supabase backend - and none of them are answerable from raw Sentry spans
without manual triage.

## Distribution story

Every Sentry init that uses this package becomes a potential data source.
The funnel:

1. **Instrumentation package** (free, this repo) - installs in the
   `Sentry.init()` of every Supabase app that adopts it.
2. **Insights aggregation** (free, `insights: true`) - demonstrates the value
   of the data locally; `onFlush` streams snapshots wherever the user wants.
3. **Hosted dashboard** (paid) - persistent ingestion of flush snapshots,
   stored per project, rendered as a purpose-built Supabase UX.

## The hosted product (proposal)

A small SaaS that consumes `onFlush` snapshots from the library:

- **Slowest queries leaderboard** per project, tracked over time, with
  table/operation drill-down.
- **Error hotspots**: "your `sign_up` flow failed 41 times this week, 92% from
  `duplicate key` on `profiles.email`".
- **RLS analytics**: correlate 401/403-style PostgREST errors with the tables
  they hit - the single most common Supabase support pain.
- **N+1 detection**: burst detection over `db.tables` operations within one
  Sentry transaction (needs a small SDK addition: carry `trace_id` into the
  insight record).
- **Anomaly alerts** via Slack/webhook: "storage `upload` p95 went 2x".

Freemium pricing:

| Tier        | Price          | Includes                                       |
| ----------- | -------------- | ---------------------------------------------- |
| Hobby       | free           | 1 project, 7-day retention, weekly digest      |
| Pro         | ~$19/project   | 30-day retention, alerts, slowest-query leaderboards |
| Team        | ~$49/project   | SSO, unlimited projects, RLS analytics, N+1 detection |

Sentry (or Supabase) remain possible acquirers/licensees of exactly this
layer - the aggregation code is deliberately standalone (`insights.js`) with
zero SDK coupling, so it can be lifted into either product.

## Design constraints honored today

- **No network writes without consent**: the store never sends anything on its
  own; only explicit `flushIntervalMs`/`onFlush`/`flushSupabaseInsights()` emit.
- **Serverless-safe**: the flush timer is unref'd where supported and there is
  no background work otherwise.
- **Bounded memory**: samples capped at 250 per key, keys capped in length.
- **Privacy**: only structural identifiers (table/bucket/function/channel
  names) are aggregated - no bodies, no credentials, no user data.
