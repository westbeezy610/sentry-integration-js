import { test, afterEach } from "node:test";
import { deepStrictEqual, strictEqual, ok } from "node:assert";
import { getSentryMock, initSupabase } from "./mocks.js";

import { supabaseIntegration } from "../../v8.js";

test("Edge Functions instrumentation", async (t) => {
  let integration;

  afterEach(() => {
    integration._restore();
    integration = undefined;
  });

  await t.test("Creates spans and breadcrumbs for invocations", async () => {
    const supabase = initSupabase(
      () =>
        new Response(JSON.stringify({ message: "hello" }), {
          headers: { "Content-Type": "application/json" },
        })
    );
    const Sentry = getSentryMock();
    integration = supabaseIntegration(supabase, Sentry);
    integration.setupOnce(() => {});

    const { error } = await supabase.functions.invoke("hello-world", {
      body: JSON.stringify({ name: "sentry" }),
    });

    strictEqual(error, null);

    strictEqual(Sentry.startInactiveSpan.mock.calls.length, 1);
    const spanArgs = Sentry.startInactiveSpan.mock.calls[0].arguments[0];
    strictEqual(spanArgs.name, "functions.invoke(hello-world)");
    strictEqual(
      spanArgs.attributes[Sentry.SEMANTIC_ATTRIBUTE_SENTRY_OP],
      "functions.invoke"
    );
    strictEqual(
      spanArgs.attributes[Sentry.SEMANTIC_ATTRIBUTE_SENTRY_ORIGIN],
      "auto.functions.supabase"
    );

    const breadcrumb = Sentry.addBreadcrumb.mock.calls[0].arguments[0];
    deepStrictEqual(breadcrumb, {
      type: "supabase",
      category: "functions.invoke",
      message: "functions.invoke(hello-world)",
    });
  });

  await t.test("Captures non-throwable function errors when enabled", async () => {
    const supabase = initSupabase(
      () =>
        new Response(JSON.stringify({ message: "Edge Function returned a non-2xx status code" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        })
    );
    const Sentry = getSentryMock();
    integration = supabaseIntegration(supabase, Sentry, { errors: true });
    integration.setupOnce(() => {});

    const { error } = await supabase.functions.invoke("hello-world");

    ok(error, "invoke should resolve with an error for non-2xx responses");
    strictEqual(Sentry.captureException.mock.calls.length, 1);
    const [err, opts] = Sentry.captureException.mock.calls[0].arguments;
    strictEqual(err.message, "Edge Function returned a non-2xx status code");
    deepStrictEqual(opts.contexts.supabase, { function: "hello-world" });
  });

  await t.test("functions: false disables functions instrumentation", async () => {
    const supabase = initSupabase(
      () =>
        new Response(JSON.stringify({}), {
          headers: { "Content-Type": "application/json" },
        })
    );
    const Sentry = getSentryMock();
    integration = supabaseIntegration(supabase, Sentry, { functions: false });
    integration.setupOnce(() => {});

    await supabase.functions.invoke("hello-world");

    strictEqual(Sentry.startInactiveSpan.mock.calls.length, 0);
  });
});
