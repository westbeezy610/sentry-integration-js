/**
 * Sink API - the extensibility layer of the package.
 *
 * Sinks receive telemetry as it is captured, decoupling *what* we capture
 * from *where* it goes. A sink is a plain object:
 *
 *   {
 *     name: string,
 *     record?(entry): void            - called per operation, synchronously
 *     flush?(snapshot): void|Promise  - called when the insights collector flushes
 *   }
 *
 * Built-ins:
 *   - otlpSink()    - OTLP/JSON spans to any OpenTelemetry collector (otel.js)
 *   - webhookSink() - POSTs the full insights snapshot to an HTTP endpoint
 *   - consoleSink() - logs the snapshot (local development)
 *
 * User sinks need nothing from us - `{ name, record, flush }` is the whole
 * contract, which is the point: third parties can build destinations without
 * this package depending on them.
 */

import { otlpSink } from "./otel.js";
import { isPlainObject } from "./common.js";

export { otlpSink };

export function validateSinks(value) {
  if (!Array.isArray(value)) {
    throw new TypeError("`sinks` should be an array of sink objects");
  }
  for (const sink of value) {
    if (!isPlainObject(sink) || typeof sink.name !== "string") {
      throw new TypeError("each sink should be an object with a `name` string");
    }
    if (
      typeof sink.record !== "function" &&
      typeof sink.flush !== "function"
    ) {
      throw new TypeError(
        `sink "${sink.name}" must implement record(), flush(), or both`
      );
    }
  }
}

/**
 * POSTs the full insights snapshot to an HTTP endpoint on every flush.
 * Failures are swallowed - telemetry must never break the app.
 *
 * @param {string} url destination endpoint (POST, JSON body)
 * @param {{ headers?: Record<string, string> }} [options]
 */
export function webhookSink(url, { headers = {} } = {}) {
  if (!url || typeof url !== "string") {
    throw new TypeError("`webhookSink` requires a `url`");
  }

  return {
    name: "webhook",
    async flush(snapshot) {
      if (!snapshot) {
        return;
      }
      try {
        const response = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...headers },
          body: JSON.stringify(snapshot),
        });
        void response;
      } catch {
        // Never let delivery failures break the application.
      }
    },
  };
}

/**
 * Logs the insights snapshot on every flush. Handy for local development
 * and for verifying the pipeline before wiring a real destination.
 */
export function consoleSink({ logger = console } = {}) {
  return {
    name: "console",
    flush(snapshot) {
      if (!snapshot) {
        return;
      }
      try {
        logger.log(
          "[supabase-observability] insights snapshot:",
          JSON.stringify(snapshot, null, 2)
        );
      } catch {
        // Ignore logging failures (eg. circular environments).
      }
    },
  };
}

/** Dispatches to every sink defensively - user code cannot break capture. */
export function createSinkRegistry(sinks = []) {
  return {
    record(entry) {
      for (const sink of sinks) {
        if (typeof sink.record === "function") {
          try {
            sink.record(entry);
          } catch {
            // Swallow sink errors.
          }
        }
      }
    },
    async flush(snapshot) {
      for (const sink of sinks) {
        if (typeof sink.flush === "function") {
          try {
            await sink.flush(snapshot);
          } catch {
            // Swallow sink errors, including async rejections.
          }
        }
      }
    },
  };
}
