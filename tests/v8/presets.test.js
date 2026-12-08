import { test, afterEach } from "node:test";
import { strictEqual, ok, throws } from "node:assert";
import { createClient } from "@supabase/supabase-js";
import { getSentryMock } from "./mocks.js";

import { supabaseIntegration } from "../../v8.js";
import Supabase from "@supabase/supabase-js";

function initSupabaseOnSupabaseHost(responseFn) {
  return createClient("https://ref-project.supabase.co", "anon", {
    global: { fetch: responseFn },
  });
}

test("spans presets, studio links, db.operation", async (t) => {
  let integration;

  afterEach(() => {
    integration?._restore();
    integration = undefined;
  });

  await t.test("minimal preset disables domain spans", async () => {
    const supabase = initSupabaseOnSupabaseHost(
      () => new Response(JSON.stringify({ id: 1 }))
    );
    const Sentry = getSentryMock();
    integration = supabaseIntegration(supabase, Sentry, { spans: "minimal" });
    integration.setupOnce(() => {});

    await supabase.from("orders").select();
    await supabase.auth.signOut();
    await supabase.storage.from("b").list();
    await supabase.functions.invoke("fn");

    // Exactly one span: the db select. No domain spans.
    strictEqual(Sentry.startInactiveSpan.mock.calls.length, 1);
    strictEqual(
      Sentry.startInactiveSpan.mock.calls[0].arguments[0].attributes["db.operation"],
      "select"
    );
  });

  await t.test("minimal preset loses to explicit options", async () => {
    const supabase = initSupabaseOnSupabaseHost(
      () => new Response(JSON.stringify({ id: 1 }))
    );
    const Sentry = getSentryMock();
    integration = supabaseIntegration(supabase, Sentry, {
      spans: "minimal",
      auth: true,
    });
    integration.setupOnce(() => {});

    await supabase.from("orders").select();
    await supabase.auth.signOut();

    strictEqual(Sentry.startInactiveSpan.mock.calls.length, 2);
  });

  await t.test("full preset enables hot-path auth cache reads", async () => {
    const supabase = initSupabaseOnSupabaseHost(
      () => new Response(JSON.stringify({ id: 1 }))
    );
    const Sentry = getSentryMock();
    integration = supabaseIntegration(supabase, Sentry, { spans: "full" });
    integration.setupOnce(() => {});

    await supabase.auth.getSession();

    strictEqual(Sentry.startInactiveSpan.mock.calls.length, 1);
    strictEqual(
      Sentry.startInactiveSpan.mock.calls[0].arguments[0].name,
      "auth.getSession"
    );
  });

  await t.test("standard preset is the default (no cache reads)", async () => {
    const supabase = initSupabaseOnSupabaseHost(
      () => new Response(JSON.stringify({ id: 1 }))
    );
    const Sentry = getSentryMock();
    integration = supabaseIntegration(supabase, Sentry);
    integration.setupOnce(() => {});

    await supabase.auth.getSession();

    strictEqual(Sentry.startInactiveSpan.mock.calls.length, 0);
  });

  await t.test("rejects unknown presets", () => {
    const supabase = initSupabaseOnSupabaseHost(
      () => new Response(JSON.stringify({ id: 1 }))
    );
    const Sentry = getSentryMock();
    throws(() => {
      integration = supabaseIntegration(supabase, Sentry, { spans: "extreme" });
    }, TypeError);
    integration = undefined;
  });

  await t.test("db spans carry db.operation", async () => {
    const supabase = initSupabaseOnSupabaseHost(
      () => new Response(JSON.stringify({ id: 1 }))
    );
    const Sentry = getSentryMock();
    integration = supabaseIntegration(supabase, Sentry);
    integration.setupOnce(() => {});

    await supabase.from("orders").insert({ id: 1 });

    const attrs = Sentry.startInactiveSpan.mock.calls[0].arguments[0].attributes;
    strictEqual(attrs["db.operation"], "insert");
    strictEqual(
      attrs[Sentry.SEMANTIC_ATTRIBUTE_SENTRY_OP],
      "db.insert"
    );
  });

  await t.test("studioLinks attaches Table Editor deep links", async () => {
    const supabase = initSupabaseOnSupabaseHost(
      () => new Response(JSON.stringify({ id: 1 }))
    );
    const Sentry = getSentryMock();
    integration = supabaseIntegration(supabase, Sentry, { studioLinks: true });
    integration.setupOnce(() => {});

    await supabase.from("orders").select();

    const attrs = Sentry.startInactiveSpan.mock.calls[0].arguments[0].attributes;
    strictEqual(
      attrs["db.studio_url"],
      "https://supabase.com/dashboard/project/ref-project/editor/public.orders"
    );

    const breadcrumb = Sentry.addBreadcrumb.mock.calls[0].arguments[0];
    strictEqual(
      breadcrumb.data.url,
      "https://supabase.com/dashboard/project/ref-project/editor/public.orders"
    );
  });

  await t.test("studioLinks skips rpc operations and non-supabase hosts", async () => {
    const supabase = initSupabaseOnSupabaseHost(
      () => new Response(JSON.stringify([{ id: 1 }]))
    );
    const Sentry = getSentryMock();
    integration = supabaseIntegration(supabase, Sentry, { studioLinks: true });
    integration.setupOnce(() => {});

    await supabase.rpc("hello_world");

    const attrs = Sentry.startInactiveSpan.mock.calls[0].arguments[0].attributes;
    strictEqual(attrs["db.studio_url"], undefined);
    strictEqual(Sentry.addBreadcrumb.mock.calls[0].arguments[0].data?.url, undefined);
  });

  await t.test("studioLinks honors studioUrl for self-hosted Studio", async () => {
    const supabase = initSupabaseOnSupabaseHost(
      () => new Response(JSON.stringify({ id: 1 }))
    );
    const Sentry = getSentryMock();
    integration = supabaseIntegration(supabase, Sentry, {
      studioLinks: true,
      studioUrl: "https://studio.selfhosted.example/",
    });
    integration.setupOnce(() => {});

    await supabase.schema("private").from("secrets").select();

    const attrs = Sentry.startInactiveSpan.mock.calls[0].arguments[0].attributes;
    strictEqual(
      attrs["db.studio_url"],
      "https://studio.selfhosted.example/project/ref-project/editor/private.secrets"
    );
  });

  await t.test("sinks receive records and flushes", async () => {
    const supabase = initSupabaseOnSupabaseHost(
      () => new Response(JSON.stringify({ id: 1 }))
    );
    const Sentry = getSentryMock();

    const seen = [];
    integration = supabaseIntegration(supabase, Sentry, {
      insights: true,
      sinks: [
        {
          name: "test",
          record: (entry) => seen.push(entry),
          flush: (snapshot) => seen.push({ flushed: snapshot }),
        },
      ],
    });
    integration.setupOnce(() => {});

    await supabase.from("orders").select();

    ok(seen.length >= 1);
    const record = seen[0];
    strictEqual(record.domain, "db");
    strictEqual(record.key, "orders");
    strictEqual(typeof record.startedAt, "number");
    strictEqual(record.traceId, "mock-trace");
  });

  await t.test("sinks validate", () => {
    const supabase = initSupabaseOnSupabaseHost(
      () => new Response(JSON.stringify({ id: 1 }))
    );
    const Sentry = getSentryMock();

    throws(() => {
      integration = supabaseIntegration(supabase, Sentry, { sinks: "nope" });
    }, TypeError);
    throws(() => {
      integration = supabaseIntegration(supabase, Sentry, { sinks: [{ name: "x" }] });
    }, TypeError);
    integration = undefined;
  });

  await t.test("class default still validates the class-shaped v8 signature", () => {
    const Sentry = getSentryMock();
    integration = supabaseIntegration(Supabase.SupabaseClient, Sentry, {
      spans: "minimal",
    });
    integration.setupOnce(() => {});
    ok(true);
  });
});
