import { test, afterEach } from "node:test";
import { deepStrictEqual, strictEqual, ok } from "node:assert";
import { initSentry, initSupabase } from "./mocks.js";

import { SupabaseIntegration } from "../../v7.js";
import Supabase from "@supabase/supabase-js";

test("v7 domains (auth, storage, rpc, realtime)", async (t) => {
  let integration;

  afterEach(() => {
    integration._restore();
    integration = undefined;
  });

  await t.test("Creates spans for auth calls when an instance is passed", async () => {
    const supabase = initSupabase(() => new Response(JSON.stringify({ id: 1 })));
    const sentry = initSentry(
      (integration = new SupabaseIntegration(supabase, { auth: true }))
    );

    await supabase.auth.signOut();

    strictEqual(sentry.startChild.mock.calls.length, 1);
    strictEqual(
      sentry.startChild.mock.calls[0].arguments[0].description,
      "auth.signOut"
    );
    strictEqual(
      sentry.startChild.mock.calls[0].arguments[0].op,
      "auth.signOut"
    );
    strictEqual(sentry.finish.mock.calls.length, 1);
    strictEqual(sentry.addBreadcrumb.mock.calls.length, 1);
    strictEqual(
      sentry.addBreadcrumb.mock.calls[0].arguments[0].category,
      "auth.signOut"
    );
  });

  await t.test("Creates spans for rpc() calls", async () => {
    const supabase = initSupabase(
      () => new Response(JSON.stringify([{ value: 42 }]))
    );
    const sentry = initSentry(
      (integration = new SupabaseIntegration(Supabase.SupabaseClient))
    );

    await supabase.rpc("hello_world", { name_param: "world" });

    strictEqual(sentry.startChild.mock.calls.length, 1);
    const spanArgs = sentry.startChild.mock.calls[0].arguments[0];
    strictEqual(spanArgs.description, "rpc(hello_world)");
    strictEqual(spanArgs.op, "db.rpc");
    deepStrictEqual(spanArgs.data["db.body"], { name_param: "world" });
  });

  await t.test("Creates spans for storage uploads when an instance is passed", async () => {
    const supabase = initSupabase(
      () => new Response(JSON.stringify({ Key: "avatars/x.txt" }))
    );
    const sentry = initSentry(
      (integration = new SupabaseIntegration(supabase))
    );

    await supabase.storage.from("avatars").upload("x.txt", new Blob(["hi"]));

    strictEqual(sentry.startChild.mock.calls.length, 1);
    strictEqual(
      sentry.startChild.mock.calls[0].arguments[0].description,
      "storage.from(avatars).upload(x.txt)"
    );
  });

  await t.test("Records db insights when enabled", async () => {
    const supabase = initSupabase(() => new Response(JSON.stringify({ id: 1 })));
    const sentry = initSentry(
      (integration = new SupabaseIntegration(Supabase.SupabaseClient, {
        insights: true,
      }))
    );

    await supabase.from("mock-table").select();

    ok(sentry.captureEvent.mock.calls.length === 0, "no auto-flush by default");

    // The snapshot is available via the insights API
    const { getSupabaseInsights } = await import("../../insights.js");
    const snapshot = getSupabaseInsights();
    ok(snapshot, "insights should be recorded");
    strictEqual(snapshot.totals.calls, 1);
  });

  await t.test("Realtime channel breadcrumbs", async () => {
    const supabase = initSupabase(() => new Response(JSON.stringify({ id: 1 })));
    const sentry = initSentry(
      (integration = new SupabaseIntegration(Supabase.SupabaseClient))
    );

    supabase.realtime = {
      channel(name) {
        const ch = {
          topic: `realtime:${name}`,
          subscribe(cb) {
            cb("SUBSCRIBED");
            return ch;
          },
        };
        return ch;
      },
      removeChannel() {
        return Promise.resolve();
      },
      removeAllChannels() {
        return Promise.resolve();
      },
    };

    supabase.channel("room-1").subscribe(() => {});

    strictEqual(sentry.startChild.mock.calls.length, 1);
    strictEqual(
      sentry.startChild.mock.calls[0].arguments[0].description,
      "realtime.subscribe(realtime:room-1)"
    );
    strictEqual(sentry.finish.mock.calls.length, 1);
    ok(
      sentry.addBreadcrumb.mock.calls.some(
        (c) => c.arguments[0].category === "realtime.channel"
      )
    );
  });
});
