import { test, afterEach } from "node:test";
import { deepStrictEqual, strictEqual, ok, throws } from "node:assert";
import { getSentryMock, initSupabase } from "./mocks.js";

import { supabaseIntegration } from "../../v8.js";
import {
  getSupabaseInsights,
  flushSupabaseInsights,
  resetSupabaseInsights,
} from "../../insights.js";

test("Supabase Insights", async (t) => {
  let integration;

  afterEach(() => {
    integration?._restore();
    integration = undefined;
    resetSupabaseInsights();
  });

  await t.test("Aggregates db operations per table", async () => {
    resetSupabaseInsights();
    const supabase = initSupabase(() => new Response(JSON.stringify({ id: 1 })));
    const Sentry = getSentryMock();
    integration = supabaseIntegration(supabase, Sentry, { insights: true });
    integration.setupOnce(() => {});

    await supabase.from("users").select().eq("id", 1);
    await supabase.from("users").insert({ name: "ada" });
    await supabase.from("orders").select();

    const snapshot = getSupabaseInsights();
    ok(snapshot, "snapshot should exist after recorded operations");

    strictEqual(snapshot.totals.calls, 3);
    strictEqual(snapshot.totals.errors, 0);
    ok(typeof snapshot.totals.durationMs === "number");

    const users = snapshot.db.tables.find((t) => t.key === "users");
    deepStrictEqual(users.operations, { select: 1, insert: 1 });
    strictEqual(users.calls, 2);
    strictEqual(users.errors, 0);

    const orders = snapshot.db.tables.find((t) => t.key === "orders");
    deepStrictEqual(orders.operations, { select: 1 });

    ok(snapshot.capturedAt, "snapshot carries timestamps");
  });

  await t.test("Tracks auth, storage, functions and realtime domains", async () => {
    resetSupabaseInsights();
    const supabase = initSupabase(() => new Response(JSON.stringify({ id: 1 })));
    const Sentry = getSentryMock();
    integration = supabaseIntegration(supabase, Sentry, { insights: true });
    integration.setupOnce(() => {});

    await supabase.auth.signOut();
    await supabase.functions.invoke("hello-world");
    supabase.realtime = {
      channel(name) {
        const ch = { topic: `realtime:${name}`, subscribe(cb) { cb("SUBSCRIBED"); return ch; } };
        return ch;
      },
      removeChannel() { return Promise.resolve(); },
      removeAllChannels() { return Promise.resolve(); },
    };
    supabase.channel("room-1").subscribe(() => {});

    const snapshot = getSupabaseInsights();
    strictEqual(snapshot.auth.methods[0].key, "signOut");
    strictEqual(snapshot.functions.invocations[0].key, "hello-world");
    strictEqual(snapshot.realtime.channels[0].key, "realtime:room-1");
    strictEqual(snapshot.realtime.channels[0].calls, 1);
  });

  await t.test("Counts errors and ranks slowest tables", async () => {
    resetSupabaseInsights();
    const supabase = initSupabase(
      () => new Response("nope", { status: 404 })
    );
    const Sentry = getSentryMock();
    integration = supabaseIntegration(supabase, Sentry, { insights: true });
    integration.setupOnce(() => {});

    await supabase.from("broken").select();

    const snapshot = getSupabaseInsights();
    strictEqual(snapshot.totals.errors, 1);
    const broken = snapshot.db.tables.find((t) => t.key === "broken");
    strictEqual(broken.errors, 1);
  });

  await t.test("Returns null when nothing was recorded", () => {
    resetSupabaseInsights();
    strictEqual(getSupabaseInsights(), null);
  });

  await t.test("Is disabled by default", async () => {
    const supabase = initSupabase(() => new Response(JSON.stringify({ id: 1 })));
    const Sentry = getSentryMock();
    integration = supabaseIntegration(supabase, Sentry);
    integration.setupOnce(() => {});

    await supabase.from("users").select();

    strictEqual(getSupabaseInsights(), null);
  });

  await t.test("flushSupabaseInsights emits a Sentry event", async () => {
    resetSupabaseInsights();
    const supabase = initSupabase(() => new Response(JSON.stringify({ id: 1 })));
    const Sentry = getSentryMock();
    integration = supabaseIntegration(supabase, Sentry, { insights: true });
    integration.setupOnce(() => {});

    await supabase.from("users").select();

    const snapshot = flushSupabaseInsights(Sentry);
    ok(snapshot);
    strictEqual(Sentry.captureEvent.mock.calls.length, 1);
    const event = Sentry.captureEvent.mock.calls[0].arguments[0];
    strictEqual(event.message, "Supabase Insights Report");
    strictEqual(event.level, "info");
    strictEqual(event.contexts.supabase_insights.totals.calls, 1);
  });

  await t.test("Interval flushing with onFlush callback", async () => {
    resetSupabaseInsights();
    const supabase = initSupabase(() => new Response(JSON.stringify({ id: 1 })));
    const Sentry = getSentryMock();

    let flushed = null;
    integration = supabaseIntegration(supabase, Sentry, {
      insights: { flushIntervalMs: 10, onFlush: (snapshot) => { flushed = snapshot; } },
    });
    integration.setupOnce(() => {});

    await supabase.from("users").select();

    // Wait past the flush interval (timer is unref'd, so it won't hang tests)
    await new Promise((resolve) => setTimeout(resolve, 60));

    ok(flushed, "onFlush should receive the snapshot");
    strictEqual(flushed.totals.calls, 1);
    ok(Sentry.captureEvent.mock.calls.length >= 1, "interval flush should emit a Sentry event");
  });

<<<<<<< HEAD
=======
  await t.test("Flags N+1 repetition patterns per trace", async () => {
    resetSupabaseInsights();
    const supabase = initSupabase(() => new Response(JSON.stringify({ id: 1 })));
    const Sentry = getSentryMock();
    integration = supabaseIntegration(supabase, Sentry, { insights: true });
    integration.setupOnce(() => {});

    // The v8 mock scope always returns traceId "mock-trace", so six selects
    // against the same table count as six ops within one trace.
    for (let i = 0; i < 6; i++) {
      await supabase.from("orders").select().eq("id", i);
    }

    const snapshot = getSupabaseInsights();
    const repeat = snapshot.db.repeats.find((r) => r.key === "orders");
    ok(repeat, "repeated same-table operations should be flagged");
    strictEqual(repeat.maxInTrace, 6);
    strictEqual(repeat.n1, true);
    strictEqual(repeat.calls, 6);
  });

  await t.test("Classifies errors and aggregates taxonomy issues", async () => {
    resetSupabaseInsights();
    const supabase = initSupabase(
      () =>
        new Response(
          JSON.stringify({
            code: "42501",
            message: 'new row violates row-level security policy for table "users"',
            details: null,
            hint: null,
          }),
          { status: 403 }
        )
    );
    const Sentry = getSentryMock();
    integration = supabaseIntegration(supabase, Sentry, {
      insights: true,
      errors: true,
    });
    integration.setupOnce(() => {});

    await supabase.from("users").insert({ name: "ada" });

    // Captured errors carry the taxonomy attachment
    strictEqual(Sentry.captureException.mock.calls.length, 1);
    const [err] = Sentry.captureException.mock.calls[0].arguments;
    strictEqual(err.taxonomy.category, "rls_violation");
    ok(err.taxonomy.hint.includes("policy"));

    // Insights aggregate the issue per category with affected keys
    const snapshot = getSupabaseInsights();
    strictEqual(snapshot.issues.length, 1);
    strictEqual(snapshot.issues[0].category, "rls_violation");
    strictEqual(snapshot.issues[0].errors, 1);
    deepStrictEqual(snapshot.issues[0].keys, [{ key: "users", count: 1 }]);
  });

>>>>>>> 2c44b7c (feat: agent-native telemetry - MCP server, error taxonomy, N+1 detection, CI gate)
  await t.test("Rejects invalid insights options", () => {
    const supabase = initSupabase(() => new Response(JSON.stringify({ id: 1 })));
    const Sentry = getSentryMock();

    throws(() => {
      integration = supabaseIntegration(supabase, Sentry, {
        insights: { flushIntervalMs: -1 },
      });
    }, TypeError);

    throws(() => {
      integration = supabaseIntegration(supabase, Sentry, {
        insights: { onFlush: "nope" },
      });
    }, TypeError);
  });
});
