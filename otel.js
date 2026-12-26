/**
 * OpenTelemetry OTLP/JSON span export.
 *
 * Converts captured Supabase operations into OTLP/JSON spans
 * (https://opentelemetry.io/docs/specs/otlp/#json-protobuf-encoding) so the
 * telemetry flows into any OpenTelemetry-aware backend - Datadog, Honeycomb,
 * Grafana Tempo, New Relic, Jaeger, or a plain collector - not just Sentry.
 *
 * This is what makes the package vendor-neutral: the instrumentation engine
 * and the destination are decoupled. The sink speaks OTLP/JSON over HTTP
 * (the format OTel HTTP collectors accept with `Content-Type: application/json`).
 *
 * No dependencies: spans are constructed by hand and shipped with `fetch`.
 */

const HEX = "0123456789abcdef";

// crypto.getRandomValues is available in browsers, Node 18+ and workers.
// The fallback keeps exotic runtimes alive - a telemetry sink must never
// be able to break the host application.
function randomHex(byteLength) {
  const bytes = new Uint8Array(byteLength);
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === "function") {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += HEX[bytes[i] & 0xf] + HEX[(bytes[i] >> 4) & 0xf];
  }
  return out;
}

// OTLP requires a 16-byte (32 hex char) trace id and 8-byte (16 hex char)
// span id. Sentry trace ids are already 32 hex chars; anything else we
// generate ourselves.
function sanitizeTraceId(traceId) {
  if (typeof traceId === "string" && /^[0-9a-fA-F]{32}$/.test(traceId)) {
    return traceId.toLowerCase();
  }
  return randomHex(16);
}

function toKeyValue(attributes) {
  const out = [];
  for (const [key, value] of Object.entries(attributes)) {
    if (value === undefined || value === null) {
      continue;
    }
    out.push({
      key,
      value:
        typeof value === "number"
          ? { doubleValue: value }
          : typeof value === "boolean"
            ? { boolValue: value }
            : { stringValue: String(value) },
    });
  }
  return out;
}

// Maps a captured insight record ({domain, key, operation, ok, durationMs,
// startedAt, errorCategory, traceId}) onto an OTLP span.
export function toOtlpSpan(entry) {
  const startedAtMs =
    typeof entry.startedAt === "number"
      ? entry.startedAt
      : Date.now() - (entry.durationMs ?? 0);
  const attributes = {
    "supabase.domain": entry.domain,
    "supabase.key": entry.key,
    "db.operation": entry.operation,
    ...(entry.errorCategory ? { "error.type": entry.errorCategory } : {}),
  };

  const span = {
    traceId: sanitizeTraceId(entry.traceId),
    spanId: randomHex(8),
    name: `${entry.domain}.${entry.operation ?? "call"} ${entry.key}`,
    kind: 3, // SPAN_KIND_CLIENT
    startTimeUnixNano: String(Math.round(startedAtMs) * 1_000_000),
    endTimeUnixNano: String(
      Math.round(startedAtMs + (entry.durationMs ?? 0)) * 1_000_000
    ),
    attributes: toKeyValue(attributes),
    status: {
      code: entry.ok === false ? 2 : 1, // STATUS_CODE_ERROR : STATUS_CODE_OK
    },
  };
  if (entry.errorCategory) {
    span.status.message = entry.errorCategory;
  }
  return span;
}
export function toOtlpRequest(spans, { serviceName, serviceVersion }) {
  return {
    resourceSpans: [
      {
        resource: {
          attributes: toKeyValue({
            "service.name": serviceName,
            ...(serviceVersion ? { "service.version": serviceVersion } : {}),
            "telemetry.sdk.name": "supabase-observability",
            "telemetry.sdk.language": "javascript",
          }),
        },
        scopeSpans: [
          {
            scope: {
              name: "@supabase/sentry-js-integration",
              ...(serviceVersion ? { version: serviceVersion } : {}),
            },
            spans,
          },
        ],
      },
    ],
  };
}

/**
 * Creates an OTLP/JSON span sink.
 *
 * @param {object} [options]
 * @param {string} options.url OTLP/HTTP endpoint, eg.
 *   `http://localhost:4318/v1/traces` (collector), or your vendor's OTLP
 *   endpoint. Required.
 * @param {Record<string, string>} [options.headers] extra headers (auth).
 * @param {string} [options.serviceName] `service.name` resource attribute
 *   (default: "supabase-js").
 * @param {string} [options.serviceVersion] `service.version` attribute.
 * @param {number} [options.maxBatchSize] max queued spans before dropping
 *   (default 1000) - hard bound so a collector outage cannot grow memory.
 *
 * Spans are queued on every instrumented call and POSTed when the insights
 * collector flushes (interval or manual). Transport failures are counted
 * (see `stats()`), never thrown.
 */
export function otlpSink({
  url,
  headers = {},
  serviceName = "supabase-js",
  serviceVersion,
  maxBatchSize = 1000,
} = {}) {
  if (!url || typeof url !== "string") {
    throw new TypeError("`otlpSink` requires an `url` option");
  }

  const queue = [];
  let dropped = 0;

  return {
    name: "otlp",
    record(entry) {
      if (queue.length >= maxBatchSize) {
        dropped += 1;
        return;
      }
      try {
        queue.push(toOtlpSpan(entry));
      } catch {
        dropped += 1;
      }
    },
    async flush() {
      if (!queue.length) {
        return;
      }
      const batch = queue.splice(0, queue.length);
      const body = toOtlpRequest(batch, { serviceName, serviceVersion });
      try {
        const response = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...headers },
          body: JSON.stringify(body),
        });
        if (!response.ok) {
          dropped += batch.length;
        }
      } catch {
        dropped += batch.length;
      }
    },
    stats() {
      return { pending: queue.length, dropped };
    },
  };
}
