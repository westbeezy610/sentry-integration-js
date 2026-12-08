import { test } from "node:test";
import { createServer } from "node:http";
import { strictEqual, ok, deepStrictEqual, throws } from "node:assert";

import {
  otlpSink,
  webhookSink,
  consoleSink,
  createSinkRegistry,
} from "../sinks.js";
import { toOtlpSpan, toOtlpRequest } from "../otel.js";

function listenOnce(handler) {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        handler(req, body);
        res.writeHead(200);
        res.end("{}");
      });
    });
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, url: `http://127.0.0.1:${port}/` });
    });
  });
}

test("OTLP sink", async (t) => {
  const entry = {
    domain: "db",
    key: "orders",
    operation: "select",
    ok: false,
    durationMs: 42,
    startedAt: 1733700000000,
    errorCategory: "rls_violation",
    traceId: "0af7651916cd43dd8448eb211c80319c",
  };

  await t.test("Builds valid OTLP/JSON spans", () => {
    const span = toOtlpSpan(entry);
    strictEqual(span.traceId, "0af7651916cd43dd8448eb211c80319c");
    strictEqual(span.spanId.length, 16);
    strictEqual(span.name, "db.select orders");
    strictEqual(span.kind, 3);
    strictEqual(span.startTimeUnixNano, "1733700000000000000");
    strictEqual(span.endTimeUnixNano, "1733700000042000000");
    strictEqual(span.status.code, 2);
    strictEqual(span.status.message, "rls_violation");

    const attr = Object.fromEntries(
      span.attributes.map((a) => [a.key, a.value.stringValue])
    );
    strictEqual(attr["supabase.domain"], "db");
    strictEqual(attr["db.operation"], "select");
    strictEqual(attr["error.type"], "rls_violation");
  });

  await t.test("Generates ids when no trace id is available", () => {
    const span = toOtlpSpan({ domain: "auth", key: "signOut", operation: "signOut", ok: true, durationMs: 5 });
    strictEqual(span.traceId.length, 32);
    strictEqual(span.status.code, 1);
    strictEqual(span.status.message, undefined);
  });

  await t.test("Resource attributes carry service identity", () => {
    const request = toOtlpRequest([toOtlpSpan(entry)], {
      serviceName: "my-app",
      serviceVersion: "1.2.3",
    });
    const resourceSpan = request.resourceSpans[0];
    const attrs = Object.fromEntries(
      resourceSpan.resource.attributes.map((a) => [a.key, a.value.stringValue])
    );
    strictEqual(attrs["service.name"], "my-app");
    strictEqual(attrs["service.version"], "1.2.3");
    strictEqual(resourceSpan.scopeSpans[0].spans.length, 1);
  });

  await t.test("POSTs OTLP batches to the endpoint on flush", async () => {
    const received = [];
    const { server, url } = await listenOnce((req, body) => {
      received.push({ url: req.url, contentType: req.headers["content-type"], body });
    });

    try {
      const sink = otlpSink({ url, serviceName: "test-app" });
      sink.record(entry);
      await sink.flush();

      strictEqual(received.length, 1);
      strictEqual(received[0].contentType, "application/json");
      const parsed = JSON.parse(received[0].body);
      strictEqual(
        parsed.resourceSpans[0].resource.attributes.find(
          (a) => a.key === "service.name"
        ).value.stringValue,
        "test-app"
      );
      ok(parsed.resourceSpans[0].scopeSpans[0].spans.length >= 1);
      deepStrictEqual(sink.stats(), { pending: 0, dropped: 0 });
    } finally {
      server.close();
    }
  });

  await t.test("Counts drops instead of failing when the endpoint is down", async () => {
    const sink = otlpSink({ url: "http://127.0.0.1:1/v1/traces" });
    sink.record(entry);
    await sink.flush();
    strictEqual(sink.stats().dropped, 1);
  });

  await t.test("Rejects missing url", () => {
    throws(() => otlpSink({}), TypeError);
  });
});

test("webhook and console sinks", async (t) => {
  await t.test("POSTs the snapshot on flush", async () => {
    const received = [];
    const { server, url } = await listenOnce((req, body) => {
      received.push({ body, auth: req.headers.authorization });
    });
    try {
      const snapshot = { capturedAt: "now", totals: { calls: 3 } };
      const sink = webhookSink(url, { headers: { authorization: "Bearer t" } });
      await sink.flush(snapshot);

      strictEqual(received.length, 1);
      strictEqual(received[0].auth, "Bearer t");
      deepStrictEqual(JSON.parse(received[0].body).totals, { calls: 3 });
    } finally {
      server.close();
    }
  });

  await t.test("Swallows delivery failures", async () => {
    const sink = webhookSink("http://127.0.0.1:1/nope");
    await sink.flush({ capturedAt: "now" });
    ok(true);
  });

  await t.test("Rejects missing url", () => {
    throws(() => webhookSink(), TypeError);
  });

  await t.test("consoleSink logs via the injected logger", () => {
    const lines = [];
    const sink = consoleSink({ logger: { log: (...args) => lines.push(args) } });
    sink.flush({ capturedAt: "now", totals: { calls: 1 } });
    strictEqual(lines.length, 1);
    ok(lines[0][0].includes("supabase-observability"));
  });
});

test("sink registry", async (t) => {
  await t.test("Fans out record and flush to all sinks", async () => {
    const seen = [];
    const failing = {
      name: "failing",
      record() {
        throw new Error("sink blew up");
      },
      flush() {
        throw new Error("sink blew up");
      },
    };
    const good = {
      name: "good",
      record: (entry) => seen.push(entry),
      flush: () => seen.push("flushed"),
    };

    const registry = createSinkRegistry([failing, good]);
    registry.record({ domain: "db", key: "t" });
    await registry.flush({ capturedAt: "now" });

    deepStrictEqual(seen, [{ domain: "db", key: "t" }, "flushed"]);
  });
});
