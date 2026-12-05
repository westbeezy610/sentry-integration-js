/**
 * Supabase Insights - an in-process aggregation layer built on top of the
 * instrumentation. While spans and breadcrumbs answer "what happened in this
 * request", insights answer "what is happening in this app overall":
 *
 *   - which tables are the slowest and most error-prone
 *   - which auth methods fail most often
 *   - which buckets and edge functions are hot or failing
 *   - call volume and latency percentiles per operation
 *
 * The store is a module-level singleton, keyed by domain. It has a bounded
 * memory footprint (samples are capped) and never writes to the network on
 * its own. Consumers choose what to do with the data:
 *
 *   - `getSupabaseInsights()`  - read the current snapshot
 *   - `flushSupabaseInsights(Sentry)` - attach it to a Sentry event
 *   - `insights: { flushIntervalMs }` - flush automatically on a timer
 *   - `insights: { onFlush }`  - ship it anywhere (endpoint, log, APM)
 *
 * This is also the data layer for the hosted "Supabase Insights" dashboard
 * described in docs/INSIGHTS.md.
 */

import { isPlainObject } from "./common.js";

const MAX_SAMPLES_PER_KEY = 250;

const DOMAINS = ["db", "auth", "storage", "functions", "realtime"];

// module-level singleton
const store = {
  startedAt: undefined,
  domains: {
    db: new Map(),
    auth: new Map(),
    storage: new Map(),
    functions: new Map(),
    realtime: new Map(),
  },
  totalCalls: 0,
  totalErrors: 0,
  totalDurationMs: 0,
};

function resetStore() {
  store.startedAt = undefined;
  for (const domain of DOMAINS) {
    store.domains[domain] = new Map();
  }
  store.totalCalls = 0;
  store.totalErrors = 0;
  store.totalDurationMs = 0;
}

function recordEntry(entry) {
  if (
    !isPlainObject(entry) ||
    !store.domains[entry.domain] ||
    typeof entry.key !== "string" ||
    entry.key.length === 0
  ) {
    return;
  }

  const duration = typeof entry.durationMs === "number" ? entry.durationMs : 0;
  const ok = entry.ok !== false;

  store.startedAt ??= new Date().toISOString();
  store.totalCalls += 1;
  store.totalDurationMs += duration;
  if (!ok) {
    store.totalErrors += 1;
  }

  const domainMap = store.domains[entry.domain];
  const key = entry.key.slice(0, 200);

  let record = domainMap.get(key);
  if (!record) {
    record = {
      key,
      calls: 0,
      errors: 0,
      totalMs: 0,
      maxMs: 0,
      operations: new Map(),
      samples: [],
    };
    domainMap.set(key, record);
  }

  record.calls += 1;
  record.totalMs += duration;
  if (duration > record.maxMs) {
    record.maxMs = duration;
  }
  if (!ok) {
    record.errors += 1;
  }

  record.operations.set(entry.operation ?? "unknown", (record.operations.get(entry.operation ?? "unknown") ?? 0) + 1);

  // Bounded ring buffer of recent durations for percentile estimation.
  if (typeof entry.durationMs === "number") {
    record.samples.push(entry.durationMs);
    if (record.samples.length > MAX_SAMPLES_PER_KEY) {
      record.samples.shift();
    }
  }
}

function percentile(samples, p) {
  if (!samples.length) {
    return undefined;
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Math.round(sorted[idx] * 100) / 100;
}

function serializeDomain(domainMap) {
  return [...domainMap.values()]
    .map((record) => {
      const avg = record.calls ? record.totalMs / record.calls : 0;
      return {
        key: record.key,
        calls: record.calls,
        errors: record.errors,
        avgMs: Math.round(avg * 100) / 100,
        p95Ms: percentile(record.samples, 95),
        maxMs: Math.round(record.maxMs * 100) / 100,
        operations: Object.fromEntries(record.operations),
      };
    })
    .sort((a, b) => b.calls - a.calls);
}

function buildSnapshot() {
  if (!store.startedAt) {
    return null;
  }

  const db = serializeDomain(store.domains.db);
  const slowest = [...db]
    .filter((t) => typeof t.p95Ms === "number")
    .sort((a, b) => (b.p95Ms ?? 0) - (a.p95Ms ?? 0))
    .slice(0, 10);

  return {
    startedAt: store.startedAt,
    capturedAt: new Date().toISOString(),
    totals: {
      calls: store.totalCalls,
      errors: store.totalErrors,
      durationMs: Math.round(store.totalDurationMs * 100) / 100,
    },
    db: { tables: db, slowest },
    auth: { methods: serializeDomain(store.domains.auth) },
    storage: { buckets: serializeDomain(store.domains.storage) },
    functions: { invocations: serializeDomain(store.domains.functions) },
    realtime: { channels: serializeDomain(store.domains.realtime) },
  };
}

/**
 * Creates a collector instance bound to the user's `insights` option.
 * Returns `null` when insights are disabled, making the caller-side cost a
 * single null-check.
 *
 * @param {boolean | { flushIntervalMs?: number, onFlush?: (snapshot: object) => void }} option
 * @param {object} [SentryNamespace] namespace used to emit report events
 */
export function createInsightsCollector(option, SentryNamespace) {
  if (!option) {
    return null;
  }

  const config = option === true ? {} : option;
  if (!isPlainObject(config)) {
    return null;
  }

  const { flushIntervalMs, onFlush } = config;
  if (
    flushIntervalMs !== undefined &&
    (typeof flushIntervalMs !== "number" || flushIntervalMs <= 0)
  ) {
    throw new TypeError("`insights.flushIntervalMs` should be a positive number");
  }
  if (onFlush !== undefined && typeof onFlush !== "function") {
    throw new TypeError("`insights.onFlush` should be a function");
  }

  let timer;

  function flush() {
    const snapshot = buildSnapshot();
    if (!snapshot) {
      return snapshot;
    }

    if (typeof onFlush === "function") {
      try {
        onFlush(snapshot);
      } catch {
        // User callbacks must never break instrumentation.
      }
    }

    if (SentryNamespace && typeof SentryNamespace.captureEvent === "function") {
      try {
        SentryNamespace.captureEvent({
          message: "Supabase Insights Report",
          level: "info",
          contexts: { supabase_insights: snapshot },
        });
      } catch {
        // Ignore SDK mismatches (eg. v7 namespace without captureEvent).
      }
    }

    return snapshot;
  }

  if (typeof flushIntervalMs === "number" && flushIntervalMs > 0) {
    timer = setInterval(flush, flushIntervalMs);
    // Don't keep the process alive because of a reporting timer - critical
    // for serverless/edge runtimes.
    if (typeof timer.unref === "function") {
      timer.unref();
    }
  }

  return {
    record: recordEntry,
    flush,
    stop: () => {
      if (timer) {
        clearInterval(timer);
        timer = undefined;
      }
    },
  };
}

/**
 * Returns the current insights snapshot, or `null` if nothing has been
 * recorded yet.
 */
export function getSupabaseInsights() {
  return buildSnapshot();
}

/**
 * Emits the current snapshot as a Sentry event.
 *
 * @param {object} SentryNamespace the Sentry namespace (or v7 hub) you passed
 * to the integration. Needs `captureEvent`.
 * @returns {object | null} the flushed snapshot, if any
 */
export function flushSupabaseInsights(SentryNamespace) {
  const snapshot = buildSnapshot();
  if (!snapshot) {
    return null;
  }

  if (SentryNamespace && typeof SentryNamespace.captureEvent === "function") {
    SentryNamespace.captureEvent({
      message: "Supabase Insights Report",
      level: "info",
      contexts: { supabase_insights: snapshot },
    });
  }

  return snapshot;
}

/** Clears all collected insights. Useful in tests and on process recycle. */
export function resetSupabaseInsights() {
  resetStore();
}
