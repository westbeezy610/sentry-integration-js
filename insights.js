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
<<<<<<< HEAD
=======
const MAX_TRACES = 500;
// Same (table, operation) repeated this many times within one trace is a
// suspected N+1; six or more is reported as confirmed.
const N1_SUSPECTED = 3;
const N1_CONFIRMED = 6;
>>>>>>> 2c44b7c (feat: agent-native telemetry - MCP server, error taxonomy, N+1 detection, CI gate)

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
<<<<<<< HEAD
=======
  issues: new Map(), // error category -> { errors, affected: Map(key -> count) }
  traces: new Map(), // traceId -> Map("domain:key" -> op count)
>>>>>>> 2c44b7c (feat: agent-native telemetry - MCP server, error taxonomy, N+1 detection, CI gate)
  totalCalls: 0,
  totalErrors: 0,
  totalDurationMs: 0,
};

function resetStore() {
  store.startedAt = undefined;
  for (const domain of DOMAINS) {
    store.domains[domain] = new Map();
  }
<<<<<<< HEAD
=======
  store.issues = new Map();
  store.traces = new Map();
>>>>>>> 2c44b7c (feat: agent-native telemetry - MCP server, error taxonomy, N+1 detection, CI gate)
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
<<<<<<< HEAD
=======

  // Error taxonomy aggregation.
  if (!ok && typeof entry.errorCategory === "string" && entry.errorCategory) {
    let issue = store.issues.get(entry.errorCategory);
    if (!issue) {
      issue = { errors: 0, affected: new Map() };
      store.issues.set(entry.errorCategory, issue);
    }
    issue.errors += 1;
    issue.affected.set(key, (issue.affected.get(key) ?? 0) + 1);
  }

  // Per-trace operation counts for N+1 detection. Bounded: oldest trace
  // entries are dropped (insertion order) once MAX_TRACES is reached.
  if (typeof entry.traceId === "string" && entry.traceId) {
    let trace = store.traces.get(entry.traceId);
    if (!trace) {
      if (store.traces.size >= MAX_TRACES) {
        const oldest = store.traces.keys().next().value;
        if (oldest !== undefined) {
          store.traces.delete(oldest);
        }
      }
      trace = new Map();
      store.traces.set(entry.traceId, trace);
    }
    const traceKey = `${entry.domain}:${key}`;
    trace.set(traceKey, (trace.get(traceKey) ?? 0) + 1);
  }
>>>>>>> 2c44b7c (feat: agent-native telemetry - MCP server, error taxonomy, N+1 detection, CI gate)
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

<<<<<<< HEAD
=======
  // N+1 candidates: highest same-key operation count within a single trace.
  const maxInTrace = new Map();
  for (const trace of store.traces.values()) {
    for (const [traceKey, count] of trace) {
      const known = maxInTrace.get(traceKey) ?? 0;
      if (count > known) {
        maxInTrace.set(traceKey, count);
      }
    }
  }
  const repeats = [];
  for (const [traceKey, count] of maxInTrace) {
    if (!traceKey.startsWith("db:") || count < N1_SUSPECTED) {
      continue;
    }
    const tableKey = traceKey.slice(3);
    const record = store.domains.db.get(tableKey);
    if (record) {
      repeats.push({
        key: tableKey,
        calls: record.calls,
        maxInTrace: count,
        n1: count >= N1_CONFIRMED,
      });
    }
  }
  repeats.sort((a, b) => b.maxInTrace - a.maxInTrace);

  // Aggregated error taxonomy ("issues").
  const issues = [...store.issues.entries()]
    .map(([category, issue]) => ({
      category,
      errors: issue.errors,
      keys: [...issue.affected.entries()]
        .map(([k, count]) => ({ key: k, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 3),
    }))
    .sort((a, b) => b.errors - a.errors)
    .slice(0, 10);

>>>>>>> 2c44b7c (feat: agent-native telemetry - MCP server, error taxonomy, N+1 detection, CI gate)
  return {
    startedAt: store.startedAt,
    capturedAt: new Date().toISOString(),
    totals: {
      calls: store.totalCalls,
      errors: store.totalErrors,
      durationMs: Math.round(store.totalDurationMs * 100) / 100,
    },
<<<<<<< HEAD
    db: { tables: db, slowest },
=======
    db: { tables: db, slowest, repeats: repeats.slice(0, 10) },
>>>>>>> 2c44b7c (feat: agent-native telemetry - MCP server, error taxonomy, N+1 detection, CI gate)
    auth: { methods: serializeDomain(store.domains.auth) },
    storage: { buckets: serializeDomain(store.domains.storage) },
    functions: { invocations: serializeDomain(store.domains.functions) },
    realtime: { channels: serializeDomain(store.domains.realtime) },
<<<<<<< HEAD
=======
    issues,
>>>>>>> 2c44b7c (feat: agent-native telemetry - MCP server, error taxonomy, N+1 detection, CI gate)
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
