import { test, afterEach } from "node:test";
import { strictEqual, throws, ok } from "node:assert";
import { getSentryMock, initSupabase } from "./mocks.js";

import { supabaseIntegration, instrumentSupabaseClient } from "../../v8.js";
import Supabase from "@supabase/supabase-js";

test("instrumentSupabaseClient", async (t) => {
  const disposers = [];

  afterEach(() => {
    for (const restore of disposers.splice(0)) {
      restore();
    }
  });

  await t.test("Instruments an initialized client instance", async () => {
    const supabase = initSupabase(() => new Response(JSON.stringify({ id: 1 })));
    const Sentry = getSentryMock();

    disposers.push(instrumentSupabaseClient(supabase, Sentry));

    await supabase.from("mock-table").select();

    strictEqual(Sentry.startInactiveSpan.mock.calls.length, 1);
    strictEqual(
      Sentry.startInactiveSpan.mock.calls[0].arguments[0].name,
      "from(mock-table)"
    );

    // Also covers auth domains, since an instance was passed
    await supabase.auth.signOut();
    strictEqual(Sentry.startInactiveSpan.mock.calls.length, 2);
    strictEqual(
      Sentry.startInactiveSpan.mock.calls[1].arguments[0].name,
      "auth.signOut"
    );
  });

  await t.test("Disposer fully unpatches the client", async () => {
    const supabase = initSupabase(() => new Response(JSON.stringify({ id: 1 })));
    const Sentry = getSentryMock();

    const restore = instrumentSupabaseClient(supabase, Sentry);
    await supabase.from("mock-table").select();
    strictEqual(Sentry.startInactiveSpan.mock.calls.length, 1);

    restore();
    await supabase.from("mock-table").select();
    strictEqual(Sentry.startInactiveSpan.mock.calls.length, 1);
  });

  await t.test("Rejects classes - only accepts instances", () => {
    const Sentry = getSentryMock();
    throws(() => instrumentSupabaseClient(Supabase.SupabaseClient, Sentry), TypeError);
    throws(() => instrumentSupabaseClient(undefined, Sentry), TypeError);
  });

  await t.test("Never double-instruments the same copy", async () => {
    const supabase = initSupabase(() => new Response(JSON.stringify({ id: 1 })));
    const Sentry = getSentryMock();

    disposers.push(instrumentSupabaseClient(supabase, Sentry));
    disposers.push(instrumentSupabaseClient(supabase, Sentry));

    await supabase.from("mock-table").select();
    await supabase.auth.signOut();

    // Exactly one span per operation - no duplicates
    strictEqual(Sentry.startInactiveSpan.mock.calls.length, 2);
  });

  await t.test("Coexists with an init-time integration without duplicating spans", async () => {
    const supabase = initSupabase(() => new Response(JSON.stringify({ id: 1 })));
    const Sentry = getSentryMock();

    const integration = supabaseIntegration(supabase, Sentry);
    integration.setupOnce(() => {});
    disposers.push(integration._restore);

    disposers.push(instrumentSupabaseClient(supabase, Sentry));

    await supabase.from("mock-table").select();
    await supabase.auth.signOut();

    strictEqual(Sentry.startInactiveSpan.mock.calls.length, 2);
  });

  await t.test("Survives clients in accessToken mode", async () => {
    // `supabase.auth` is a throwing proxy in this mode
    const supabase = initSupabase(() => new Response(JSON.stringify({ id: 1 })), {
      accessToken: () => "token",
    });
    const Sentry = getSentryMock();

    disposers.push(instrumentSupabaseClient(supabase, Sentry));

    await supabase.from("mock-table").select();
    strictEqual(Sentry.startInactiveSpan.mock.calls.length, 1);
  });

  await t.test("Instrumentation can be re-applied after restore", async () => {
    const supabase = initSupabase(() => new Response(JSON.stringify({ id: 1 })));
    const Sentry = getSentryMock();

    const restore = instrumentSupabaseClient(supabase, Sentry);
    restore();
    disposers.push(instrumentSupabaseClient(supabase, Sentry));

    await supabase.from("mock-table").select();
    strictEqual(Sentry.startInactiveSpan.mock.calls.length, 1);
    ok(true);
  });
});
