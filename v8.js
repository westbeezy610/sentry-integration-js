import {
  DEFAULT_OPTIONS,
  SPAN_STATUS_ERROR,
  SPAN_STATUS_OK,
  applySpansPreset,
  buildStudioUrl,
  createDebugLogger,
  createRegistry,
  extractOperation,
  isPlainObject,
  isRpcCall,
  translateFiltersIntoMethods,
  validateOption,
} from "./common.js";
import {
  instrumentAuthClient,
  instrumentFunctionsClient,
  instrumentRealtimeChannel,
  instrumentRealtimeRemoval,
  instrumentStorageClient,
} from "./domains.js";
import { createInsightsCollector } from "./insights.js";
import { classifySupabaseError } from "./taxonomy.js";

// Module-level guard so that an init-time `supabaseIntegration` and
// per-request `instrumentSupabaseClient` calls never double-wrap the same
// prototype (which would emit duplicate spans).
const patchedProtos = new WeakSet();

// Sentry v8 exposes the active trace id through the current scope. Optional
// by design: older SDK builds and test doubles may not implement it, and
// insights correlation must never be load-bearing for instrumentation.
function getTraceId(Sentry) {
  try {
    if (typeof Sentry?.getCurrentScope === "function") {
      return Sentry.getCurrentScope()?.getTraceId?.();
    }
  } catch {
    // Scope access can throw in exotic runtimes - correlation is optional.
  }
  return undefined;
}

export function supabaseIntegration(SupabaseClient, Sentry, userOptions = {}) {
  const instrumentation = createSupabaseInstrumentation(
    SupabaseClient,
    Sentry,
    userOptions
  );

  return {
    name: "SupabaseIntegration",
    setupOnce() {
      instrumentation.setupOnce();
    },
    _restore: instrumentation._restore,
  };
}

/**
 * Instruments an *initialized* Supabase client instance on demand - the
 * reliable way to instrument per-request clients in Next.js App Router,
 * SvelteKit, Remix and @supabase/ssr setups, where Sentry's config file and
 * the application code can end up with different copies of supabase-js
 * (see https://github.com/supabase-community/sentry-integration-js/issues/18).
 *
 * @example
 * Sentry.init({ integrations: [supabaseIntegration(supabase, Sentry)] });
 * // or, for per-request clients:
 * const client = createServerClient(...);
 * instrumentSupabaseClient(client, Sentry);
 *
 * @returns {() => void} disposer that unpatches everything this call wrapped
 */
export function instrumentSupabaseClient(supabaseClient, Sentry, userOptions = {}) {
  if (
    !supabaseClient ||
    typeof supabaseClient !== "object" ||
    supabaseClient.constructor === Function
  ) {
    throw new TypeError(
      "instrumentSupabaseClient expects an initialized Supabase client instance, eg. `createClient(...)`"
    );
  }

  const instrumentation = createSupabaseInstrumentation(
    supabaseClient,
    Sentry,
    userOptions
  );
  instrumentation.instrumentNow();
  return instrumentation._restore;
}

function createSupabaseInstrumentation(SupabaseClientArg, Sentry, userOptions = {}) {
  if (!SupabaseClientArg) {
    throw new Error("SupabaseClient class constructor is required");
  }

  // We want to allow passing either `SupabaseClient` constructor
  // or an instance returned from `createClient()`.
  const isInstance = SupabaseClientArg.constructor !== Function;
  const SupabaseClient = isInstance
    ? SupabaseClientArg.constructor
    : SupabaseClientArg;
  const clientInstance = isInstance ? SupabaseClientArg : undefined;

  if (!isPlainObject(userOptions)) {
    throw new TypeError(`SupabaseIntegration options should be an object`);
  }

  const options = { ...DEFAULT_OPTIONS };
  const availableOptions = Object.keys(DEFAULT_OPTIONS);
  for (const [key, value] of Object.entries(userOptions)) {
    validateOption(availableOptions, key, value);
    options[key] = value;
  }
  // Cost preset applies only to fields the user did not set explicitly.
  applySpansPreset(options, new Set(Object.keys(userOptions)));

  const dbg = createDebugLogger(options.debug);
  const registry = createRegistry();
  const insights = createInsightsCollector(options.insights, Sentry, options.sinks);
  // Prototypes this instrumentation instance marked as patched. Cleared on
  // restore, so instrumentation can be re-applied afterwards (tests,
  // short-lived environments, hot reloads).
  const locallyPatchedProtos = new Set();

  function markPatched(proto) {
    patchedProtos.add(proto);
    locallyPatchedProtos.add(proto);
  }

  const capture = {
    startSpan(name, op, attributes, origin) {
      if (!options.tracing) {
        return undefined;
      }
      return Sentry.startInactiveSpan({
        name,
        attributes: {
          ...attributes,
          [Sentry.SEMANTIC_ATTRIBUTE_SENTRY_ORIGIN]: origin,
          [Sentry.SEMANTIC_ATTRIBUTE_SENTRY_OP]: op,
        },
      });
    },
    endSpan(span, ok, message) {
      if (!span) {
        return;
      }
      span.setStatus({
        code: ok ? SPAN_STATUS_OK : SPAN_STATUS_ERROR,
        message,
      });
      span.end();
    },
    addBreadcrumb(category, message, data) {
      const breadcrumb = {
        type: "supabase",
        category,
        message,
      };
      if (data && Object.keys(data).length) {
        breadcrumb.data = data;
      }
      Sentry.addBreadcrumb(breadcrumb);
    },
    captureException(error, context) {
      Sentry.captureException(error, {
        contexts: {
          supabase: context,
        },
      });
    },
    getTraceId() {
      return getTraceId(Sentry);
    },
    recordInsight(entry) {
      insights?.record(entry);
    },
  };

  function instrumentSupabaseClient(SupabaseClient) {
    if (patchedProtos.has(SupabaseClient.prototype)) {
      dbg(
        "SupabaseClient.prototype is already instrumented - skipping duplicate patch"
      );
      return;
    }

    dbg(
      `instrumenting SupabaseClient (queries via prototype.from), copy: ${SupabaseClient.name ?? "anonymous"}`
    );

    registry.add(SupabaseClient.prototype, {
      from: SupabaseClient.prototype.from,
    });
    markPatched(SupabaseClient.prototype);
    SupabaseClient.prototype.from = new Proxy(SupabaseClient.prototype.from, {
      apply(target, thisArg, argumentsList) {
        const rv = Reflect.apply(target, thisArg, argumentsList);
        const PostgrestQueryBuilder = rv.constructor;

        instrumentPostgrestQueryBuilder(PostgrestQueryBuilder);

        return rv;
      },
    });

    // `client.rpc(fn, args)` returns a PostgrestFilterBuilder directly,
    // bypassing `from()` entirely - without this, RPC calls are invisible.
    if (typeof SupabaseClient.prototype.rpc === "function") {
      registry.add(SupabaseClient.prototype, {
        rpc: SupabaseClient.prototype.rpc,
      });

      SupabaseClient.prototype.rpc = new Proxy(SupabaseClient.prototype.rpc, {
        apply(target, thisArg, argumentsList) {
          const rv = Reflect.apply(target, thisArg, argumentsList);
          const PostgrestFilterBuilder = rv?.constructor;

          if (PostgrestFilterBuilder) {
            instrumentPostgrestFilterBuilder(PostgrestFilterBuilder);
          }

          return rv;
        },
      });
    }

    // `client.schema(name)` returns a scoped PostgrestClient whose `from()`
    // does not go through SupabaseClient.prototype.from - instrument it so
    // non-public-schema queries are covered too.
    if (typeof SupabaseClient.prototype.schema === "function") {
      registry.add(SupabaseClient.prototype, {
        schema: SupabaseClient.prototype.schema,
      });

      SupabaseClient.prototype.schema = new Proxy(
        SupabaseClient.prototype.schema,
        {
          apply(target, thisArg, argumentsList) {
            const rv = Reflect.apply(target, thisArg, argumentsList);
            const PostgrestClient = rv?.constructor;

            if (
              PostgrestClient?.prototype?.from &&
              !patchedProtos.has(PostgrestClient.prototype)
            ) {
              markPatched(PostgrestClient.prototype);
              registry.add(PostgrestClient.prototype, {
                from: PostgrestClient.prototype.from,
              });

              PostgrestClient.prototype.from = new Proxy(
                PostgrestClient.prototype.from,
                {
                  apply(innerTarget, innerThisArg, innerArgs) {
                    const innerRv = Reflect.apply(
                      innerTarget,
                      innerThisArg,
                      innerArgs
                    );
                    const PostgrestQueryBuilder = innerRv.constructor;

                    instrumentPostgrestQueryBuilder(PostgrestQueryBuilder);

                    return innerRv;
                  },
                }
              );
            }

            return rv;
          },
        }
      );
    }

    instrumentRealtimeRemoval(SupabaseClient.prototype, capture, options, registry, dbg);

    // Realtime channel creation is a client-level method, so it works
    // regardless of whether an instance or class was passed.
    if (typeof SupabaseClient.prototype.channel === "function") {
      registry.add(SupabaseClient.prototype, {
        channel: SupabaseClient.prototype.channel,
      });

      SupabaseClient.prototype.channel = new Proxy(
        SupabaseClient.prototype.channel,
        {
          apply(target, thisArg, argumentsList) {
            const rv = Reflect.apply(target, thisArg, argumentsList);
            return instrumentRealtimeChannel(rv, capture, options, dbg);
          },
        }
      );
    }
  }

  function instrumentInstanceDomains(instance) {
    // Auth, storage and functions sub-clients are created per instance
    // (storage/functions are even getters that build a fresh client on every
    // access). We instrument their class prototypes, which covers every
    // client of the same supabase-js copy.
    try {
      if (instance.auth) {
        instrumentAuthClient(instance.auth, capture, options, registry, dbg);
      }
    } catch (error) {
      dbg("failed to instrument auth:", error?.message);
    }

    try {
      if (instance.storage) {
        instrumentStorageClient(instance.storage, capture, options, registry, dbg);
      }
    } catch (error) {
      dbg("failed to instrument storage:", error?.message);
    }

    try {
      if (instance.functions) {
        instrumentFunctionsClient(instance.functions, capture, options, registry, dbg);
      }
    } catch (error) {
      dbg("failed to instrument functions:", error?.message);
    }
  }

  function instrumentPostgrestQueryBuilder(PostgrestQueryBuilder) {
    if (patchedProtos.has(PostgrestQueryBuilder.prototype)) {
      return;
    }

    markPatched(PostgrestQueryBuilder.prototype);

    // We need to wrap _all_ operations despite them sharing the same `PostgrestFilterBuilder`
    // constructor, as we don't know which method will be called first, an we don't want to miss any calls.
    for (const operation of DEFAULT_OPTIONS.operations) {
      if (typeof PostgrestQueryBuilder.prototype[operation] !== "function") {
        // `rpc` lives on the PostgrestClient, not on the query builder.
        continue;
      }

      registry.add(PostgrestQueryBuilder.prototype, {
        [operation]: PostgrestQueryBuilder.prototype[operation],
      });

      PostgrestQueryBuilder.prototype[operation] = new Proxy(
        PostgrestQueryBuilder.prototype[operation],
        {
          apply(target, thisArg, argumentsList) {
            const rv = Reflect.apply(target, thisArg, argumentsList);
            const PostgrestFilterBuilder = rv.constructor;

            instrumentPostgrestFilterBuilder(PostgrestFilterBuilder);

            return rv;
          },
        }
      );
    }
  }

  // This is the only "instrumented" part of the SDK for queries. The rest of
  // instrumentation methods are only used as a mean to get to the
  // `PostgrestFilterBuilder` constructor itself.
  function instrumentPostgrestFilterBuilder(PostgrestFilterBuilder) {
    if (patchedProtos.has(PostgrestFilterBuilder.prototype)) {
      return;
    }

    markPatched(PostgrestFilterBuilder.prototype);
    registry.add(PostgrestFilterBuilder.prototype, {
      then: PostgrestFilterBuilder.prototype.then,
    });

    PostgrestFilterBuilder.prototype.then = new Proxy(
      PostgrestFilterBuilder.prototype.then,
      {
        apply(target, thisArg, argumentsList) {
          const operations = options.operations;
          const isRpc = isRpcCall(thisArg.url);
          const operation = isRpc
            ? "rpc"
            : extractOperation(thisArg.method, thisArg.headers);

          if (!operations.includes(operation)) {
            return Reflect.apply(target, thisArg, argumentsList);
          }

          const table = isRpc
            ? thisArg.url.pathname.split("/rpc/")[1]
            : thisArg.url.pathname.split("/").slice(-1)[0];
          const description = isRpc ? `rpc(${table})` : `from(${table})`;
          const startedAt = Date.now();

          const query = [];
          for (const [key, value] of thisArg.url.searchParams.entries()) {
            // It's possible to have multiple entries for the same key, eg. `id=eq.7&id=eq.3`,
            // so we need to use array instead of object to collect them.
            query.push(translateFiltersIntoMethods(key, value));
          }

          const body = {};
          if (isPlainObject(thisArg.body)) {
            for (const [key, value] of Object.entries(thisArg.body)) {
              body[key] =
                typeof options.sanitizeBody === "function"
                  ? options.sanitizeBody(table, key, value)
                  : value;
            }
          }

          const shouldCreatePayload = {
            method: thisArg.method,
            url: thisArg.url,
            headers: thisArg.headers,
            schema: thisArg.schema,
            body: thisArg.body,
          };

          const shouldCreateSpan =
            typeof options.shouldCreateSpan === "function"
              ? options.shouldCreateSpan(shouldCreatePayload)
              : true;

          let span;

          if (options.tracing && shouldCreateSpan) {
            const studioUrl =
              options.studioLinks && !isRpc
                ? buildStudioUrl(
                    thisArg.url.origin,
                    thisArg.schema,
                    table,
                    options.studioUrl
                  )
                : undefined;

            const attributes = {
              "db.table": table,
              "db.schema": thisArg.schema,
              "db.operation": operation,
              "db.url": thisArg.url.origin,
              "db.sdk": thisArg.headers["X-Client-Info"],
              ...(studioUrl ? { "db.studio_url": studioUrl } : {}),
              [Sentry.SEMANTIC_ATTRIBUTE_SENTRY_ORIGIN]: "auto.db.supabase",
              [Sentry.SEMANTIC_ATTRIBUTE_SENTRY_OP]: `db.${operation}`,
            };

            if (query.length) {
              attributes["db.query"] = query;
            }

            if (Object.keys(body).length) {
              attributes["db.body"] = body;
            }

            span = Sentry.startInactiveSpan({
              name: description,
              attributes,
            });
          }

          return Reflect.apply(target, thisArg, [])
            .then(
              (res) => {
                if (span) {
                  setHttpStatus(span, res.status);
                  span.end();
                }

                if (options.errors && res.error) {
                  const err = new Error(res.error.message);
                  if (res.error.code) {
                    err.code = res.error.code;
                  }
                  if (res.error.details) {
                    err.details = res.error.details;
                  }
                  const taxonomy = classifySupabaseError(res.error);
                  if (taxonomy) {
                    err.taxonomy = taxonomy;
                  }

                  const supabaseContext = {};
                  if (query.length) {
                    supabaseContext["query"] = query;
                  }
                  if (Object.keys(body).length) {
                    supabaseContext["body"] = body;
                  }

                  Sentry.captureException(err, {
                    contexts: {
                      supabase: supabaseContext,
                    },
                  });
                }

                const shouldCreateBreadcrumb =
                  typeof options.shouldCreateBreadcrumb === "function"
                    ? options.shouldCreateBreadcrumb(shouldCreatePayload)
                    : true;

                if (options.breadcrumbs && shouldCreateBreadcrumb) {
                  const breadcrumb = {
                    type: "supabase",
                    category: `db.${operation}`,
                    message: description,
                  };

                  const data = {};

                  if (query.length) {
                    data["query"] = query;
                  }

                  if (Object.keys(body).length) {
                    data["body"] = body;
                  }

                  const studioUrl =
                    options.studioLinks && !isRpc
                      ? buildStudioUrl(
                          thisArg.url.origin,
                          thisArg.schema,
                          table,
                          options.studioUrl
                        )
                      : undefined;
                  if (studioUrl) {
                    data["url"] = studioUrl;
                  }

                  if (Object.keys(data).length) {
                    breadcrumb["data"] = data;
                  }

                  Sentry.addBreadcrumb(breadcrumb);
                }

                insights?.record({
                  domain: "db",
                  key: table,
                  operation,
                  ok: !res.error,
                  durationMs: Date.now() - startedAt,
                  startedAt,
                  errorCategory: res.error
                    ? classifySupabaseError(res.error)?.category
                    : undefined,
                  traceId: getTraceId(Sentry),
                });

                return res;
              },
              (err) => {
                if (span) {
                  setHttpStatus(span, 500);
                  span.end();
                }

                insights?.record({
                  domain: "db",
                  key: table,
                  operation,
                  ok: false,
                  durationMs: Date.now() - startedAt,
                  startedAt,
                  traceId: getTraceId(Sentry),
                });

                throw err;
              }
            )
            .then(...argumentsList);
        },
      }
    );
  }

  function setupOnce() {
    instrumentSupabaseClient(SupabaseClient);
    if (clientInstance) {
      instrumentInstanceDomains(clientInstance);
    }
  }

  function _restore() {
    registry.restore();
    insights?.stop();
    for (const proto of locallyPatchedProtos) {
      patchedProtos.delete(proto);
    }
    locallyPatchedProtos.clear();
  }

  return {
    setupOnce,
    instrumentNow() {
      setupOnce();
    },
    _restore,
  };
}

const SPAN_STATUS_OK_CODE = 1;
const SPAN_STATUS_ERROR_CODE = 2;

function getSpanStatusFromHttpCode(httpStatus) {
  if (httpStatus < 400 && httpStatus >= 100) {
    return { code: SPAN_STATUS_OK_CODE };
  }

  if (httpStatus >= 400 && httpStatus < 500) {
    switch (httpStatus) {
      case 401:
        return { code: SPAN_STATUS_ERROR_CODE, message: "unauthenticated" };
      case 403:
        return { code: SPAN_STATUS_ERROR_CODE, message: "permission_denied" };
      case 404:
        return { code: SPAN_STATUS_ERROR_CODE, message: "not_found" };
      case 409:
        return { code: SPAN_STATUS_ERROR_CODE, message: "already_exists" };
      case 413:
        return { code: SPAN_STATUS_ERROR_CODE, message: "failed_precondition" };
      case 429:
        return { code: SPAN_STATUS_ERROR_CODE, message: "resource_exhausted" };
      case 499:
        return { code: SPAN_STATUS_ERROR_CODE, message: "cancelled" };
      default:
        return { code: SPAN_STATUS_ERROR_CODE, message: "invalid_argument" };
    }
  }

  if (httpStatus >= 500 && httpStatus < 600) {
    switch (httpStatus) {
      case 501:
        return { code: SPAN_STATUS_ERROR_CODE, message: "unimplemented" };
      case 503:
        return { code: SPAN_STATUS_ERROR_CODE, message: "unavailable" };
      case 504:
        return { code: SPAN_STATUS_ERROR_CODE, message: "deadline_exceeded" };
      default:
        return { code: SPAN_STATUS_ERROR_CODE, message: "internal_error" };
    }
  }

  return { code: SPAN_STATUS_ERROR_CODE, message: "unknown_error" };
}

function setHttpStatus(span, httpStatus) {
  span.setAttribute("http.response.status_code", httpStatus);

  const spanStatus = getSpanStatusFromHttpCode(httpStatus);
  if (spanStatus.message !== "unknown_error") {
    span.setStatus(spanStatus);
  }
}
