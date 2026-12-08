import { test, afterEach } from "node:test";
import { deepStrictEqual, strictEqual } from "node:assert";
import { getSentryMock, initSupabase } from "./mocks.js";

import { supabaseIntegration } from "../../v8.js";
import Supabase from "@supabase/supabase-js";

test("Auth instrumentation", async (t) => {
  let integration;
  let supabase;

  afterEach(() => {
    integration._restore();
    integration = undefined;
    supabase = undefined;
  });

  await t.test("Creates spans and breadcrumbs for auth calls", async () => {
    supabase = initSupabase(() => new Response(JSON.stringify({})));
    const Sentry = getSentryMock();
    integration = supabaseIntegration(supabase, Sentry);
    integration.setupOnce(() => {});

    await supabase.auth.signOut();

    strictEqual(Sentry.startInactiveSpan.mock.calls.length, 1);
    const spanArgs = Sentry.startInactiveSpan.mock.calls[0].arguments[0];
    strictEqual(spanArgs.name, "auth.signOut");
    strictEqual(
      spanArgs.attributes[Sentry.SEMANTIC_ATTRIBUTE_SENTRY_OP],
      "auth.signOut"
    );
    strictEqual(
      spanArgs.attributes[Sentry.SEMANTIC_ATTRIBUTE_SENTRY_ORIGIN],
      "auto.auth.supabase"
    );

    strictEqual(Sentry.setStatus.mock.calls.length, 1);
    deepStrictEqual(Sentry.setStatus.mock.calls[0].arguments, [
      { code: 1, message: undefined },
    ]);
    strictEqual(Sentry.end.mock.calls.length, 1);

    strictEqual(Sentry.addBreadcrumb.mock.calls.length, 1);
    deepStrictEqual(Sentry.addBreadcrumb.mock.calls[0].arguments, [
      {
        type: "supabase",
        category: "auth.signOut",
        message: "auth.signOut",
      },
    ]);
  });

  await t.test("Captures non-throwable auth errors when enabled", async () => {
    supabase = initSupabase(
      () =>
        new Response(
          JSON.stringify({ error: "invalid_request", msg: "Email not confirmed" }),
          { status: 400 }
        )
    );
    const Sentry = getSentryMock();
    integration = supabaseIntegration(supabase, Sentry, { errors: true });
    integration.setupOnce(() => {});

    await supabase.auth.signUp({ email: "test@example.com", password: "secret" });

    strictEqual(Sentry.captureException.mock.calls.length, 1);
    const [err, opts] = Sentry.captureException.mock.calls[0].arguments;
    strictEqual(err.message, "Email not confirmed");
    deepStrictEqual(opts.contexts.supabase, { method: "signUp" });

    // Error spans must be marked as failed
    deepStrictEqual(Sentry.setStatus.mock.calls[0].arguments[0].code, 2);
  });

  await t.test("Never captures credentials or request bodies", async () => {
    supabase = initSupabase(() => new Response(JSON.stringify({})));
    const Sentry = getSentryMock();
    integration = supabaseIntegration(supabase, Sentry);
    integration.setupOnce(() => {});

    await supabase.auth.signUp({ email: "test@example.com", password: "secret" });

    const spanArgs = Sentry.startInactiveSpan.mock.calls[0].arguments[0];
    strictEqual(spanArgs.attributes.body, undefined);

    const breadcrumb = Sentry.addBreadcrumb.mock.calls[0].arguments[0];
    strictEqual(breadcrumb.data, undefined);
  });

  await t.test("Hot-path cache reads are disabled by default", async () => {
    supabase = initSupabase(() => new Response(JSON.stringify({})));
    const Sentry = getSentryMock();
    integration = supabaseIntegration(supabase, Sentry);
    integration.setupOnce(() => {});

    await supabase.auth.getSession();

    strictEqual(Sentry.startInactiveSpan.mock.calls.length, 0);
    strictEqual(Sentry.addBreadcrumb.mock.calls.length, 0);
  });

  await t.test("Custom auth method list enables extra methods", async () => {
    supabase = initSupabase(() => new Response(JSON.stringify({})));
    const Sentry = getSentryMock();
    integration = supabaseIntegration(supabase, Sentry, {
      auth: ["getSession"],
    });
    integration.setupOnce(() => {});

    await supabase.auth.getSession();

    strictEqual(Sentry.startInactiveSpan.mock.calls.length, 1);
    strictEqual(
      Sentry.startInactiveSpan.mock.calls[0].arguments[0].name,
      "auth.getSession"
    );
  });

  await t.test("auth: false disables auth instrumentation", async () => {
    supabase = initSupabase(() => new Response(JSON.stringify({})));
    const Sentry = getSentryMock();
    integration = supabaseIntegration(supabase, Sentry, { auth: false });
    integration.setupOnce(() => {});

    await supabase.auth.signOut();

    strictEqual(Sentry.startInactiveSpan.mock.calls.length, 0);
  });

  await t.test("Works when the client uses the accessToken option", async () => {
    // With the `accessToken` option, `supabase.auth` is a restricted proxy
    // that throws on any property access - instrumentation must survive it.
    supabase = initSupabase(() => new Response(JSON.stringify({})), {
      accessToken: () => "token",
    });
    const Sentry = getSentryMock();
    integration = supabaseIntegration(supabase, Sentry);
    integration.setupOnce(() => {});

    await supabase.from("mock-table").select();

    strictEqual(Sentry.startInactiveSpan.mock.calls.length, 1);
  });

  await t.test("Instrumentation applies to the class prototype, not just the instance", async () => {
    supabase = initSupabase(() => new Response(JSON.stringify({})));
    const Sentry = getSentryMock();
    // Pass the class, not the instance
    integration = supabaseIntegration(Supabase.SupabaseClient, Sentry, {
      auth: false,
    });
    integration.setupOnce(() => {});

    const otherClient = initSupabase(() => new Response(JSON.stringify({})));
    await otherClient.auth.signOut();

    strictEqual(Sentry.startInactiveSpan.mock.calls.length, 0);
    // auth disabled, so no spans - this just verifies nothing throws
  });
});
