import { test, afterEach } from "node:test";
import { deepStrictEqual, strictEqual } from "node:assert";
import { getSentryMock, initSupabase } from "./mocks.js";

import { supabaseIntegration } from "../../v8.js";

test("Storage instrumentation", async (t) => {
  let integration;

  afterEach(() => {
    integration._restore();
    integration = undefined;
  });

  await t.test("Creates spans and breadcrumbs for uploads", async () => {
    const supabase = initSupabase(
      () => new Response(JSON.stringify({ Key: "avatars/photos/hello.txt" }))
    );
    const Sentry = getSentryMock();
    integration = supabaseIntegration(supabase, Sentry);
    integration.setupOnce(() => {});

    await supabase.storage
      .from("avatars")
      .upload("photos/hello.txt", new Blob(["hello"]), {
        contentType: "text/plain",
      });

    strictEqual(Sentry.startInactiveSpan.mock.calls.length, 1);
    const spanArgs = Sentry.startInactiveSpan.mock.calls[0].arguments[0];
    strictEqual(spanArgs.name, "storage.from(avatars).upload(photos/hello.txt)");
    strictEqual(
      spanArgs.attributes[Sentry.SEMANTIC_ATTRIBUTE_SENTRY_OP],
      "storage.upload"
    );
    strictEqual(
      spanArgs.attributes[Sentry.SEMANTIC_ATTRIBUTE_SENTRY_ORIGIN],
      "auto.storage.supabase"
    );

    const breadcrumb = Sentry.addBreadcrumb.mock.calls[0].arguments[0];
    deepStrictEqual(breadcrumb, {
      type: "supabase",
      category: "storage.upload",
      message: "storage.from(avatars).upload(photos/hello.txt)",
      data: { bucket: "avatars" },
    });
  });

  await t.test("Captures storage errors when enabled", async () => {
    const supabase = initSupabase(
      () =>
        new Response(JSON.stringify({ message: "Bucket not found" }), {
          status: 400,
        })
    );
    const Sentry = getSentryMock();
    integration = supabaseIntegration(supabase, Sentry, { errors: true });
    integration.setupOnce(() => {});

    await supabase.storage.from("missing").list();

    strictEqual(Sentry.captureException.mock.calls.length, 1);
    const [err, opts] = Sentry.captureException.mock.calls[0].arguments;
    strictEqual(err.message, "Bucket not found");
    deepStrictEqual(opts.contexts.supabase, { bucket: "missing" });
  });

  await t.test("Describes move/copy operations with both paths", async () => {
    const supabase = initSupabase(
      () => new Response(JSON.stringify({ message: "The resource was moved successfully." }))
    );
    const Sentry = getSentryMock();
    integration = supabaseIntegration(supabase, Sentry);
    integration.setupOnce(() => {});

    await supabase.storage.from("avatars").move("a.png", "b.png");

    strictEqual(
      Sentry.startInactiveSpan.mock.calls[0].arguments[0].name,
      "storage.from(avatars).move(a.png -> b.png)"
    );
  });

  await t.test("Works for list without a path argument", async () => {
    const supabase = initSupabase(() => new Response(JSON.stringify([])));
    const Sentry = getSentryMock();
    integration = supabaseIntegration(supabase, Sentry);
    integration.setupOnce(() => {});

    await supabase.storage.from("avatars").list();

    strictEqual(Sentry.startInactiveSpan.mock.calls.length, 1);
    strictEqual(
      Sentry.startInactiveSpan.mock.calls[0].arguments[0].name,
      "storage.from(avatars).list"
    );
  });

  await t.test("storage: false disables storage instrumentation", async () => {
    const supabase = initSupabase(() => new Response(JSON.stringify([])));
    const Sentry = getSentryMock();
    integration = supabaseIntegration(supabase, Sentry, { storage: false });
    integration.setupOnce(() => {});

    await supabase.storage.from("avatars").list();

    strictEqual(Sentry.startInactiveSpan.mock.calls.length, 0);
  });

  await t.test("Custom storage method list is respected", async () => {
    const supabase = initSupabase(
      () => new Response(JSON.stringify({ Key: "avatars/x.txt" }))
    );
    const Sentry = getSentryMock();
    integration = supabaseIntegration(supabase, Sentry, {
      storage: ["createSignedUrl"],
    });
    integration.setupOnce(() => {});

    await supabase.storage.from("avatars").createSignedUrl("x.txt", 60);
    strictEqual(Sentry.startInactiveSpan.mock.calls.length, 1);
    strictEqual(
      Sentry.startInactiveSpan.mock.calls[0].arguments[0].name,
      "storage.from(avatars).createSignedUrl(x.txt)"
    );
  });
});
