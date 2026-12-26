import { test, afterEach } from "node:test";
import { deepStrictEqual, strictEqual } from "node:assert";
import { getSentryMock, initSupabase } from "./mocks.js";

import { supabaseIntegration } from "../../v8.js";

test("RPC and schema instrumentation", async (t) => {
  let integration;

  afterEach(() => {
    integration._restore();
    integration = undefined;
  });

  await t.test("Creates spans for rpc() calls", async () => {
    const supabase = initSupabase(
      () => new Response(JSON.stringify([{ value: 42 }]))
    );
    const Sentry = getSentryMock();
    integration = supabaseIntegration(supabase, Sentry);
    integration.setupOnce(() => {});

    await supabase.rpc("hello_world", { name_param: "world" });

    strictEqual(Sentry.startInactiveSpan.mock.calls.length, 1);
    const spanArgs = Sentry.startInactiveSpan.mock.calls[0].arguments[0];
    strictEqual(spanArgs.name, "rpc(hello_world)");
    strictEqual(spanArgs.attributes["db.table"], "hello_world");
    deepStrictEqual(spanArgs.attributes["db.body"], { name_param: "world" });
    strictEqual(
      spanArgs.attributes[Sentry.SEMANTIC_ATTRIBUTE_SENTRY_OP],
      "db.rpc"
    );
    strictEqual(
      spanArgs.attributes[Sentry.SEMANTIC_ATTRIBUTE_SENTRY_ORIGIN],
      "auto.db.supabase"
    );

    strictEqual(Sentry.addBreadcrumb.mock.calls.length, 1);
    deepStrictEqual(Sentry.addBreadcrumb.mock.calls[0].arguments, [
      {
        type: "supabase",
        category: "db.rpc",
        message: "rpc(hello_world)",
        data: { body: { name_param: "world" } },
      },
    ]);
  });

  await t.test("rpc respects sanitizeBody", async () => {
    const supabase = initSupabase(
      () => new Response(JSON.stringify([{ value: 42 }]))
    );
    const Sentry = getSentryMock();
    integration = supabaseIntegration(supabase, Sentry, {
      sanitizeBody: (table, key, value) =>
        key === "secret" ? "***" : value,
    });
    integration.setupOnce(() => {});

    await supabase.rpc("login", { secret: "hunter2", user: "ada" });

    const spanArgs = Sentry.startInactiveSpan.mock.calls[0].arguments[0];
    deepStrictEqual(spanArgs.attributes["db.body"], {
      secret: "***",
      user: "ada",
    });
  });

  await t.test("rpc can be excluded via operations", async () => {
    const supabase = initSupabase(
      () => new Response(JSON.stringify([{ value: 42 }]))
    );
    const Sentry = getSentryMock();
    integration = supabaseIntegration(supabase, Sentry, {
      operations: ["select"],
    });
    integration.setupOnce(() => {});

    await supabase.rpc("hello_world");

    strictEqual(Sentry.startInactiveSpan.mock.calls.length, 0);
    strictEqual(Sentry.addBreadcrumb.mock.calls.length, 0);
  });

  await t.test("Creates spans for schema-scoped queries", async () => {
    const supabase = initSupabase(() => new Response(JSON.stringify({ id: 1 })));
    const Sentry = getSentryMock();
    integration = supabaseIntegration(supabase, Sentry);
    integration.setupOnce(() => {});

    await supabase.schema("private").from("secrets").select().eq("id", 1);

    strictEqual(Sentry.startInactiveSpan.mock.calls.length, 1);
    const spanArgs = Sentry.startInactiveSpan.mock.calls[0].arguments[0];
    strictEqual(spanArgs.name, "from(secrets)");
    strictEqual(spanArgs.attributes["db.table"], "secrets");
    deepStrictEqual(spanArgs.attributes["db.query"], [
      "select(*)",
      "eq(id, 1)",
    ]);
  });
});
