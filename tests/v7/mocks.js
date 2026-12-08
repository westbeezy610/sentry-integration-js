import { createClient } from "@supabase/supabase-js";
import { mock } from "node:test";

export function initSupabase(responseFn) {
  return createClient("http://mock-url.com/1337", "anon", {
    global: {
      fetch: responseFn,
    },
  });
}

export function initSentry(integration) {
  const setHttpStatus = mock.fn();
  const setStatus = mock.fn();
  const finish = mock.fn();
  const startChild = mock.fn(() => {
    return {
      setHttpStatus,
      setStatus,
      finish,
    };
  });
  const captureException = mock.fn();
  const addBreadcrumb = mock.fn();
  const captureEvent = mock.fn();

  const getCurrentHub = () => ({
    addBreadcrumb,
    captureException,
    captureEvent,
    getScope: () => ({
      getTransaction: () => ({
        startChild,
        traceId: "mock-trace",
      }),
    }),
  });

  // This is basically how Sentry's integrations setup works in v7.
  integration.setupOnce(() => {}, getCurrentHub);

  return {
    setHttpStatus,
    setStatus,
    finish,
    startChild,
    captureException,
    addBreadcrumb,
    captureEvent,
  };
}
