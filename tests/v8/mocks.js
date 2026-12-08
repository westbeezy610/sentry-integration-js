import { createClient } from "@supabase/supabase-js";
import { mock } from "node:test";

export function initSupabase(responseFn, options = {}) {
  return createClient("http://mock-url.com/1337", "anon", {
    global: {
      fetch: responseFn,
    },
    ...options,
  });
}

export function getSentryMock() {
  const setAttribute = mock.fn();
  const setStatus = mock.fn();
  const end = mock.fn();
  const startInactiveSpan = mock.fn(() => {
    return {
      setAttribute,
      setStatus,
      end,
    };
  });
  const captureException = mock.fn();
  const addBreadcrumb = mock.fn();
  const captureEvent = mock.fn();
<<<<<<< HEAD
=======
  const getCurrentScope = mock.fn(() => ({
    getTraceId: () => "mock-trace",
  }));
>>>>>>> 2c44b7c (feat: agent-native telemetry - MCP server, error taxonomy, N+1 detection, CI gate)

  return {
    setAttribute,
    setStatus,
    end,
    startInactiveSpan,
    captureException,
    addBreadcrumb,
    captureEvent,
<<<<<<< HEAD
=======
    getCurrentScope,
>>>>>>> 2c44b7c (feat: agent-native telemetry - MCP server, error taxonomy, N+1 detection, CI gate)
    SEMANTIC_ATTRIBUTE_SENTRY_ORIGIN: "origin",
    SEMANTIC_ATTRIBUTE_SENTRY_OP: "op",
  };
}
