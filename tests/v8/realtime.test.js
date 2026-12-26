import { test, afterEach } from "node:test";
import { deepStrictEqual, strictEqual, ok } from "node:assert";
import { getSentryMock, initSupabase } from "./mocks.js";

import { supabaseIntegration } from "../../v8.js";

function stubRealtime(supabase) {
  // Realtime channels open a WebSocket connection, which the test fetch mock
  // cannot satisfy. A stub keeps the tests deterministic while still
  // exercising the instrumentation wrapping.
  const channels = [];
  supabase.realtime = {
    channel(name) {
      const ch = {
        topic: `realtime:${name}`,
        subscribe(callback) {
          callback("SUBSCRIBED");
          return ch;
        },
      };
      channels.push(ch);
      return ch;
    },
    removeChannel(ch) {
      return Promise.resolve(ch);
    },
    removeAllChannels() {
      return Promise.resolve([...channels]);
    },
  };
  return channels;
}

test("Realtime instrumentation", async (t) => {
  let integration;

  afterEach(() => {
    integration._restore();
    integration = undefined;
  });

  await t.test("Wraps channel subscribe lifecycle", async () => {
    const supabase = initSupabase(() => new Response(JSON.stringify({})));
    const Sentry = getSentryMock();
    integration = supabaseIntegration(supabase, Sentry);
    integration.setupOnce(() => {});
    stubRealtime(supabase);

    const statuses = [];
    supabase.channel("room-1").subscribe((status) => statuses.push(status));

    // Span was created and closed on SUBSCRIBED
    strictEqual(Sentry.startInactiveSpan.mock.calls.length, 1);
    const spanArgs = Sentry.startInactiveSpan.mock.calls[0].arguments[0];
    strictEqual(spanArgs.name, "realtime.subscribe(realtime:room-1)");
    strictEqual(
      spanArgs.attributes[Sentry.SEMANTIC_ATTRIBUTE_SENTRY_OP],
      "realtime.subscribe"
    );

    deepStrictEqual(Sentry.setStatus.mock.calls[0].arguments, [
      { code: 1, message: undefined },
    ]);
    strictEqual(Sentry.end.mock.calls.length, 1);

    // User callback still receives the status
    deepStrictEqual(statuses, ["SUBSCRIBED"]);

    // Breadcrumbs for channel creation and subscribe status
    const categories = Sentry.addBreadcrumb.mock.calls.map(
      (c) => c.arguments[0].category
    );
    deepStrictEqual(categories, [
      "realtime.channel",
      "realtime.subscribe",
    ]);
    deepStrictEqual(Sentry.addBreadcrumb.mock.calls[1].arguments[0].message, "channel(realtime:room-1) → SUBSCRIBED");
  });

  await t.test("Marks errored subscriptions", async () => {
    const supabase = initSupabase(() => new Response(JSON.stringify({})));
    const Sentry = getSentryMock();
    integration = supabaseIntegration(supabase, Sentry);
    integration.setupOnce(() => {});

    supabase.realtime = {
      channel(name) {
        const ch = {
          topic: `realtime:${name}`,
          subscribe(callback) {
            callback("CHANNEL_ERROR", new Error("Socket closed"));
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

    supabase.channel("room-2").subscribe(() => {});

    deepStrictEqual(Sentry.setStatus.mock.calls[0].arguments, [
      { code: 2, message: "CHANNEL_ERROR" },
    ]);
    const breadcrumb = Sentry.addBreadcrumb.mock.calls[1].arguments[0];
    deepStrictEqual(breadcrumb.data, { error: "Socket closed" });
  });

  await t.test("Breadcrumbs for removeChannel and removeAllChannels", async () => {
    const supabase = initSupabase(() => new Response(JSON.stringify({})));
    const Sentry = getSentryMock();
    integration = supabaseIntegration(supabase, Sentry);
    integration.setupOnce(() => {});
    const channels = stubRealtime(supabase);

    const ch = supabase.channel("room-3");
    await supabase.removeChannel(ch);
    await supabase.removeAllChannels();

    const messages = Sentry.addBreadcrumb.mock.calls.map(
      (c) => c.arguments[0].message
    );
    ok(messages.includes("removeChannel(realtime:room-3)"));
    ok(messages.includes("removeAllChannels()"));
    ok(channels.length >= 1);
  });

  await t.test("realtime: false disables realtime instrumentation", async () => {
    const supabase = initSupabase(() => new Response(JSON.stringify({})));
    const Sentry = getSentryMock();
    integration = supabaseIntegration(supabase, Sentry, { realtime: false });
    integration.setupOnce(() => {});
    stubRealtime(supabase);

    supabase.channel("room-4").subscribe(() => {});

    strictEqual(Sentry.startInactiveSpan.mock.calls.length, 0);
    strictEqual(Sentry.addBreadcrumb.mock.calls.length, 0);
  });
});
