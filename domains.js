import {
  AVAILABLE_AUTH_METHODS,
  AVAILABLE_FUNCTIONS_METHODS,
  AVAILABLE_STORAGE_METHODS,
  DEFAULT_AUTH_METHODS,
  DEFAULT_STORAGE_METHODS,
  resolveEnabledMethods,
} from "./common.js";
import { classifySupabaseError } from "./taxonomy.js";

/**
 * Shared instrumentation for everything beyond PostgREST queries: auth
 * (GoTrue), storage, edge functions and realtime channels.
 *
 * Both the v7 and v8 integrations call into this module, passing a small
 * `capture` adapter that hides the Sentry SDK differences between versions:
 *
 *   {
 *     startSpan(name, op, attributes) -> span | undefined
 *     endSpan(span, ok, message?)
 *     addBreadcrumb(category, message, data?)
 *     captureException(error, context)
 *     recordInsight(entry | undefined)
 *   }
 *
 * Data-capture policy for these domains is deliberately conservative: only
 * structural identifiers are ever recorded (table names, bucket names, file
 * paths, function names, channel topics). Request bodies, credentials, emails
 * and user content are never captured, as they routinely contain PII.
 */

function now() {
  return typeof performance !== "undefined" && performance.now
    ? performance.now()
    : Date.now();
}

// Wraps the result of an instrumented async method and emits spans,
// breadcrumbs, error events and insight records once it settles.
function captureOutcome(result, meta, capture, options) {
  const startedAt = now();

  return Promise.resolve(result).then(
    (res) => {
      const error =
        res && typeof res === "object" && !Array.isArray(res)
          ? res.error
          : undefined;
      const taxonomy = error ? classifySupabaseError(error) : null;

      capture.endSpan(meta.span, !error, error?.message);

      if (error && options.errors) {
        capture.captureException(toError(error, taxonomy), meta.context);
      }

      if (options.breadcrumbs && meta.breadcrumb) {
        capture.addBreadcrumb(
          meta.breadcrumb.category,
          meta.breadcrumb.message,
          meta.breadcrumb.data
        );
      }

      if (meta.insight) {
        const durationMs = now() - startedAt;
        capture.recordInsight({
          ...meta.insight,
          ok: !error,
          durationMs,
          startedAt: Math.round(Date.now() - durationMs),
          errorCategory: taxonomy?.category,
          traceId: capture.getTraceId?.(),
        });
      }

      return res;
    },
    (err) => {
      capture.endSpan(meta.span, false, err?.message);

      if (meta.insight) {
        const durationMs = now() - startedAt;
        capture.recordInsight({
          ...meta.insight,
          ok: false,
          durationMs,
          startedAt: Math.round(Date.now() - durationMs),
          traceId: capture.getTraceId?.(),
        });
      }

      // Thrown exceptions are captured by Sentry itself - rethrow untouched.
      throw err;
    }
  );
}

function toError(sdkError, taxonomy) {
  const err = new Error(sdkError.message ?? "Unknown Supabase error");
  if (sdkError.code) {
    err.code = sdkError.code;
  }
  if (sdkError.details) {
    err.details = sdkError.details;
  }
  if (sdkError.status) {
    err.status = sdkError.status;
  }
  if (taxonomy) {
    err.taxonomy = taxonomy;
  }
  return err;
}

// Finds the prototype in the chain that actually defines `method`, so patches
// work across supabase-js versions that distribute methods over several
// prototype levels (eg. SupabaseAuthClient -> GoTrueClient).
function findOwnerWithMethod(startProto, method) {
  let proto = startProto;
  while (proto && proto !== Object.prototype) {
    const descriptor = Object.getOwnPropertyDescriptor(proto, method);
    if (descriptor && typeof descriptor.value === "function") {
      return proto;
    }
    proto = Object.getPrototypeOf(proto);
  }
  return null;
}

function patchMethod(owner, method, wrapper, registry, dbg) {
  if (!owner || registry.has(owner, method)) {
    return false;
  }

  const original = owner[method];
  if (typeof original !== "function") {
    return false;
  }

  registry.add(owner, { [method]: original });
  owner[method] = wrapper(original);
  dbg(`instrumented ${owner.constructor?.name ?? "object"}.${method}`);
  return true;
}

function isPromiseLike(value) {
  return (
    value &&
    (typeof value === "object" || typeof value === "function") &&
    typeof value.then === "function"
  );
}

export function instrumentAuthClient(authInstance, capture, options, registry, dbg) {
  const methods = resolveEnabledMethods(
    options.auth,
    DEFAULT_AUTH_METHODS,
    AVAILABLE_AUTH_METHODS
  );
  if (!methods.length) {
    return;
  }

  let startProto;
  try {
    startProto = Object.getPrototypeOf(authInstance);
  } catch {
    // When the client is configured with the `accessToken` option,
    // `supabase.auth` is a restricted proxy that throws on any property
    // access - auth instrumentation is impossible there.
    dbg(
      "auth client is a restricted proxy (`accessToken` mode) - skipping auth instrumentation"
    );
    return;
  }

  if (!startProto) {
    dbg("no auth client found on Supabase instance - skipping auth instrumentation");
    return;
  }

  for (const method of methods) {
    const owner = findOwnerWithMethod(startProto, method);
    if (!owner) {
      dbg(`auth method "${method}" not found on this supabase-js version - skipping`);
      continue;
    }
    if (registry.has(owner, method)) {
      continue;
    }

    patchMethod(
      owner,
      method,
      (original) =>
        function (...args) {
          const result = original.apply(this, args);
          if (!isPromiseLike(result)) {
            return result;
          }

          const span = capture.startSpan(
            `auth.${method}`,
            `auth.${method}`,
            undefined,
            "auto.auth.supabase"
          );

          return captureOutcome(result, {
            span,
            context: { method },
            breadcrumb: {
              category: `auth.${method}`,
              message: `auth.${method}`,
            },
            insight: { domain: "auth", key: method, operation: method },
          }, capture, options);
        },
      registry,
      dbg
    );
  }
}

export function instrumentStorageClient(storageInstance, capture, options, registry, dbg) {
  const methods = resolveEnabledMethods(
    options.storage,
    DEFAULT_STORAGE_METHODS,
    AVAILABLE_STORAGE_METHODS
  );
  if (!methods.length) {
    return;
  }

  let storageProto;
  try {
    storageProto = Object.getPrototypeOf(storageInstance);
  } catch {
    dbg("storage client is a restricted proxy - skipping storage instrumentation");
    return;
  }

  if (!storageProto || typeof storageProto.from !== "function") {
    dbg("no storage client found on Supabase instance - skipping storage instrumentation");
    return;
  }

  // `storage.from(bucket)` returns a `StorageFileApi` instance. We patch
  // `StorageClient.prototype.from` (to learn the bucket and reach the file API
  // class), and then patch the file API prototype itself - which is shared
  // across all `from()` calls of this client copy.
  patchMethod(
    storageProto,
    "from",
    (original) =>
      function (...args) {
        const rv = original.apply(this, args);
        const apiProto = rv && Object.getPrototypeOf(rv);

        if (!apiProto) {
          return rv;
        }

        for (const method of methods) {
          const owner = findOwnerWithMethod(apiProto, method);
          if (!owner || registry.has(owner, method)) {
            continue;
          }

          patchMethod(
            owner,
            method,
            (originalMethod) =>
              function (...methodArgs) {
                const result = originalMethod.apply(this, methodArgs);
                if (!isPromiseLike(result)) {
                  return result;
                }

                const bucket = this.bucketId ?? args[0] ?? "unknown";
                const path = describeStoragePath(method, methodArgs);
                const description = path
                  ? `storage.from(${bucket}).${method}(${path})`
                  : `storage.from(${bucket}).${method}`;

                const span = capture.startSpan(
                  description,
                  `storage.${method}`,
                  undefined,
                  "auto.storage.supabase"
                );

                return captureOutcome(result, {
                  span,
                  context: { bucket },
                  breadcrumb: {
                    category: `storage.${method}`,
                    message: description,
                    data: { bucket },
                  },
                  insight: {
                    domain: "storage",
                    key: bucket,
                    operation: method,
                  },
                }, capture, options);
              },
            registry,
            dbg
          );
        }

        return rv;
      },
    registry,
    dbg
  );
}

function describeStoragePath(method, args) {
  if (method === "move" || method === "copy") {
    const [from, to] = args;
    if (typeof from === "string" && typeof to === "string") {
      return `${from} -> ${to}`;
    }
    return undefined;
  }
  const path = args[0];
  return typeof path === "string" && path.length ? path : undefined;
}

export function instrumentFunctionsClient(functionsInstance, capture, options, registry, dbg) {
  const methods = resolveEnabledMethods(
    options.functions,
    AVAILABLE_FUNCTIONS_METHODS,
    AVAILABLE_FUNCTIONS_METHODS
  );
  if (!methods.length) {
    return;
  }

  let functionsProto;
  try {
    functionsProto = Object.getPrototypeOf(functionsInstance);
  } catch {
    dbg("functions client is a restricted proxy - skipping functions instrumentation");
    return;
  }

  if (!functionsProto) {
    dbg("no functions client found on Supabase instance - skipping functions instrumentation");
    return;
  }

  for (const method of methods) {
    const owner = findOwnerWithMethod(functionsProto, method);
    if (!owner || registry.has(owner, method)) {
      continue;
    }

    patchMethod(
      owner,
      method,
      (original) =>
        function (...args) {
          const result = original.apply(this, args);
          if (!isPromiseLike(result)) {
            return result;
          }

          const name = args[0];
          const description =
            typeof name === "string" && name.length
              ? `functions.invoke(${name})`
              : `functions.invoke`;

          const span = capture.startSpan(
            description,
            "functions.invoke",
            undefined,
            "auto.functions.supabase"
          );

          return captureOutcome(result, {
            span,
            context: { function: name },
            breadcrumb: {
              category: "functions.invoke",
              message: description,
            },
            insight: {
              domain: "functions",
              key: typeof name === "string" ? name : "unknown",
              operation: "invoke",
            },
          }, capture, options);
        },
      registry,
      dbg
    );
  }
}

// Wraps an individual realtime channel returned by `SupabaseClient.channel()`.
// Wrapping happens per channel instance rather than on the RealtimeChannel
// prototype, so it works with any channel-like object and needs no knowledge
// of supabase-js internals.
export function instrumentRealtimeChannel(channel, capture, options, dbg) {
  if (
    !options.realtime ||
    !channel ||
    typeof channel.subscribe !== "function" ||
    channel.__sentrySupabaseInstrumented
  ) {
    return channel;
  }

  const topic = channel.topic ?? "unknown";
  const description = `channel(${topic})`;

  try {
    Object.defineProperty(channel, "__sentrySupabaseInstrumented", {
      value: true,
      enumerable: false,
      configurable: true,
    });
  } catch {
    return channel;
  }

  if (options.breadcrumbs) {
    capture.addBreadcrumb("realtime.channel", description);
  }

  const originalSubscribe = channel.subscribe;
  channel.subscribe = function (callback, timeout) {
    const startedAt = now();
    const span = capture.startSpan(
      `realtime.subscribe(${topic})`,
      "realtime.subscribe",
      undefined,
      "auto.realtime.supabase"
    );

    const wrappedCallback =
      typeof callback === "function"
        ? (status, err) => {
            const ok = status === "SUBSCRIBED";
            capture.endSpan(span, ok, ok ? undefined : status);
            if (options.breadcrumbs) {
              capture.addBreadcrumb(
                "realtime.subscribe",
                `${description} → ${status}`,
                err ? { error: String(err?.message ?? err) } : undefined
              );
            }
            const durationMs = now() - startedAt;
            capture.recordInsight({
              domain: "realtime",
              key: topic,
              operation: "subscribe",
              ok,
              durationMs,
              startedAt: Math.round(Date.now() - durationMs),
              traceId: capture.getTraceId?.(),
            });
            return callback(status, err);
          }
        : callback;

    return originalSubscribe.call(this, wrappedCallback, timeout);
  };

  dbg(`instrumented realtime channel ${topic}`);
  return channel;
}

// Breadcrumbs for channel teardown (`removeChannel`, `removeAllChannels`).
// These live on the SupabaseClient prototype and are wired up by the v7/v8
// integrations via `instrumentRealtimeRemoval`.
export function instrumentRealtimeRemoval(clientProto, capture, options, registry, dbg) {
  if (!options.realtime) {
    return;
  }

  patchMethod(
    clientProto,
    "removeChannel",
    (original) =>
      function (...args) {
        const rv = original.apply(this, args);
        if (options.breadcrumbs) {
          capture.addBreadcrumb(
            "realtime.removeChannel",
            `removeChannel(${args[0]?.topic ?? "unknown"})`
          );
        }
        return rv;
      },
    registry,
    dbg
  );

  patchMethod(
    clientProto,
    "removeAllChannels",
    (original) =>
      function (...args) {
        const rv = original.apply(this, args);
        if (options.breadcrumbs) {
          capture.addBreadcrumb(
            "realtime.removeAllChannels",
            "removeAllChannels()"
          );
        }
        return rv;
      },
    registry,
    dbg
  );
}
