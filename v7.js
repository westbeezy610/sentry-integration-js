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

const patchedProtos = new WeakSet();

// Sentry v7 exposes the active trace id on the transaction in scope.
// Optional by design: insights correlation must never be load-bearing.
function getV7TraceId(getCurrentHub) {
  try {
    return getCurrentHub().getScope()?.getTransaction()?.traceId;
  } catch {
    return undefined;
  }
}

export class SupabaseIntegration {
  static id = "SupabaseIntegration";
  name = SupabaseIntegration.id;
  instrumented = new Map();
  options = { ...DEFAULT_OPTIONS };

  constructor(SupabaseClient, options = {}) {
    if (!SupabaseClient) {
      throw new Error("SupabaseClient class constructor is required");
    }

    // We want to allow passing either `SupabaseClient` constructor
    // or an instance returned from `createClient()`.
    if (SupabaseClient.constructor === Function) {
      this.SupabaseClient = SupabaseClient;
      this.clientInstance = undefined;
    } else {
      this.SupabaseClient = SupabaseClient.constructor;
      this.clientInstance = SupabaseClient;
    }

    if (!isPlainObject(options)) {
      throw new TypeError(`SupabaseIntegration options should be an object`);
    }

    const availableOptions = Object.keys(this.options);
    for (const [key, value] of Object.entries(options)) {
      validateOption(availableOptions, key, value);
      this.options[key] = value;
    }
    // Cost preset applies only to fields the user did not set explicitly.
    applySpansPreset(this.options, new Set(Object.keys(options)));

    this.dbg = createDebugLogger(this.options.debug);
    this.registry = createRegistry();
    this.locallyPatchedProtos = new Set();
  }

  setupOnce(addGlobalEventProcessor, getCurrentHub) {
    this.getCurrentHub = getCurrentHub;
    // Insights reporting in v7 goes through the hub, which is only available
    // once the integration is set up.
    this.insights = createInsightsCollector(this.options.insights, {
      captureEvent: (event) => getCurrentHub().captureEvent(event),
    }, this.options.sinks);

    this.instrumentSupabaseClient(this.SupabaseClient, getCurrentHub);
    if (this.clientInstance) {
      this.instrumentInstanceDomains(this.clientInstance, getCurrentHub);
    }
  }

  _restore() {
    this.registry?.restore();
    this.insights?.stop();
    for (const proto of this.locallyPatchedProtos ?? []) {
      patchedProtos.delete(proto);
    }
    this.locallyPatchedProtos?.clear();
    this.instrumented?.clear();
  }

  createCapture(getCurrentHub) {
    const options = this.options;
    const insights = this.insights;

    return {
      startSpan(name, op, attributes, origin) {
        if (!options.tracing) {
          return undefined;
        }
        const scope = getCurrentHub().getScope();
        const transaction = scope.getTransaction();

        return transaction?.startChild({
          description: name,
          op,
          origin,
          data: attributes,
        });
      },
      endSpan(span, ok, message) {
        if (!span) {
          return;
        }
        span.setStatus({
          code: ok ? SPAN_STATUS_OK : SPAN_STATUS_ERROR,
          ...(message ? { message } : {}),
        });
        span.finish();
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
        getCurrentHub().addBreadcrumb(breadcrumb);
      },
      captureException(error, context) {
        getCurrentHub().captureException(error, {
          contexts: {
            supabase: context,
          },
        });
      },
      recordInsight(entry) {
        insights?.record(entry);
      },
      getTraceId() {
        return getV7TraceId(getCurrentHub);
      },
    };
  }

  instrumentSupabaseClient(SupabaseClient, getCurrentHub) {
    if (patchedProtos.has(SupabaseClient.prototype)) {
      this.dbg(
        "SupabaseClient.prototype is already instrumented - skipping duplicate patch"
      );
      return;
    }

    this.dbg(
      `instrumenting SupabaseClient (queries via prototype.from), copy: ${SupabaseClient.name ?? "anonymous"}`
    );

    this.registry.add(SupabaseClient.prototype, {
      from: SupabaseClient.prototype.from,
    });
    patchedProtos.add(SupabaseClient.prototype);
    this.locallyPatchedProtos.add(SupabaseClient.prototype);

    const self = this;
    SupabaseClient.prototype.from = new Proxy(SupabaseClient.prototype.from, {
      apply(target, thisArg, argumentsList) {
        const rv = Reflect.apply(target, thisArg, argumentsList);
        const PostgrestQueryBuilder = rv.constructor;

        self.instrumentPostgrestQueryBuilder(
          PostgrestQueryBuilder,
          getCurrentHub
        );

        return rv;
      },
    });

    // `client.rpc(fn, args)` returns a PostgrestFilterBuilder directly,
    // bypassing `from()` entirely - without this, RPC calls are invisible.
    if (typeof SupabaseClient.prototype.rpc === "function") {
      this.registry.add(SupabaseClient.prototype, {
        rpc: SupabaseClient.prototype.rpc,
      });

      SupabaseClient.prototype.rpc = new Proxy(SupabaseClient.prototype.rpc, {
        apply(target, thisArg, argumentsList) {
          const rv = Reflect.apply(target, thisArg, argumentsList);
          const PostgrestFilterBuilder = rv?.constructor;

          if (PostgrestFilterBuilder) {
            self.instrumentPostgrestFilterBuilder(
              PostgrestFilterBuilder,
              getCurrentHub
            );
          }

          return rv;
        },
      });
    }

    // `client.schema(name)` returns a scoped PostgrestClient whose `from()`
    // does not go through SupabaseClient.prototype.from.
    if (typeof SupabaseClient.prototype.schema === "function") {
      this.registry.add(SupabaseClient.prototype, {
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
              patchedProtos.add(PostgrestClient.prototype);
              self.locallyPatchedProtos.add(PostgrestClient.prototype);
              self.registry.add(PostgrestClient.prototype, {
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

                    self.instrumentPostgrestQueryBuilder(
                      PostgrestQueryBuilder,
                      getCurrentHub
                    );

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

    const capture = this.createCapture(getCurrentHub);
    instrumentRealtimeRemoval(
      SupabaseClient.prototype,
      capture,
      this.options,
      this.registry,
      this.dbg
    );

    if (typeof SupabaseClient.prototype.channel === "function") {
      this.registry.add(SupabaseClient.prototype, {
        channel: SupabaseClient.prototype.channel,
      });

      SupabaseClient.prototype.channel = new Proxy(
        SupabaseClient.prototype.channel,
        {
          apply(target, thisArg, argumentsList) {
            const rv = Reflect.apply(target, thisArg, argumentsList);
            return instrumentRealtimeChannel(
              rv,
              capture,
              self.options,
              self.dbg
            );
          },
        }
      );
    }
  }

  instrumentInstanceDomains(instance, getCurrentHub) {
    const capture = this.createCapture(getCurrentHub);

    try {
      if (instance.auth) {
        instrumentAuthClient(
          instance.auth,
          capture,
          this.options,
          this.registry,
          this.dbg
        );
      }
    } catch (error) {
      this.dbg("failed to instrument auth:", error?.message);
    }

    try {
      if (instance.storage) {
        instrumentStorageClient(
          instance.storage,
          capture,
          this.options,
          this.registry,
          this.dbg
        );
      }
    } catch (error) {
      this.dbg("failed to instrument storage:", error?.message);
    }

    try {
      if (instance.functions) {
        instrumentFunctionsClient(
          instance.functions,
          capture,
          this.options,
          this.registry,
          this.dbg
        );
      }
    } catch (error) {
      this.dbg("failed to instrument functions:", error?.message);
    }
  }

  instrumentPostgrestQueryBuilder(PostgrestQueryBuilder, getCurrentHub) {
    if (patchedProtos.has(PostgrestQueryBuilder.prototype)) {
      return;
    }

    patchedProtos.add(PostgrestQueryBuilder.prototype);
    this.locallyPatchedProtos.add(PostgrestQueryBuilder.prototype);

    // We need to wrap _all_ operations despite them sharing the same `PostgrestFilterBuilder`
    // constructor, as we don't know which method will be called first, an we don't want to miss any calls.
    for (const operation of DEFAULT_OPTIONS.operations) {
      if (typeof PostgrestQueryBuilder.prototype[operation] !== "function") {
        // `rpc` lives on the PostgrestClient, not on the query builder.
        continue;
      }

      this.registry.add(PostgrestQueryBuilder.prototype, {
        [operation]: PostgrestQueryBuilder.prototype[operation],
      });

      const self = this;
      PostgrestQueryBuilder.prototype[operation] = new Proxy(
        PostgrestQueryBuilder.prototype[operation],
        {
          apply(target, thisArg, argumentsList) {
            const rv = Reflect.apply(target, thisArg, argumentsList);
            const PostgrestFilterBuilder = rv.constructor;

            self.instrumentPostgrestFilterBuilder(
              PostgrestFilterBuilder,
              getCurrentHub
            );

            return rv;
          },
        }
      );
    }
  }

  // This is the only "instrumented" part of the SDK for queries. The rest of
  // instrumentation methods are only used as a mean to get to the
  // `PostgrestFilterBuilder` constructor itself.
  instrumentPostgrestFilterBuilder(PostgrestFilterBuilder, getCurrentHub) {
    if (patchedProtos.has(PostgrestFilterBuilder.prototype)) {
      return;
    }

    patchedProtos.add(PostgrestFilterBuilder.prototype);
    this.locallyPatchedProtos.add(PostgrestFilterBuilder.prototype);
    this.registry.add(PostgrestFilterBuilder.prototype, {
      then: PostgrestFilterBuilder.prototype.then,
    });

    const self = this;
    PostgrestFilterBuilder.prototype.then = new Proxy(
      PostgrestFilterBuilder.prototype.then,
      {
        apply(target, thisArg, argumentsList) {
          const operations = self.options.operations;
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
                typeof self.options.sanitizeBody === "function"
                  ? self.options.sanitizeBody(table, key, value)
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
            typeof self.options.shouldCreateSpan === "function"
              ? self.options.shouldCreateSpan(shouldCreatePayload)
              : true;

          let span;

          if (self.options.tracing && shouldCreateSpan) {
            const scope = getCurrentHub().getScope();
            const transaction = scope.getTransaction();

            const studioUrl =
              self.options.studioLinks && !isRpc
                ? buildStudioUrl(
                    thisArg.url.origin,
                    thisArg.schema,
                    table,
                    self.options.studioUrl
                  )
                : undefined;

            const data = {
              "db.table": table,
              "db.schema": thisArg.schema,
              "db.operation": operation,
              "db.url": thisArg.url.origin,
              "db.sdk": thisArg.headers["X-Client-Info"],
              ...(studioUrl ? { "db.studio_url": studioUrl } : {}),
            };

            if (query.length) {
              data["db.query"] = query;
            }

            if (Object.keys(body).length) {
              data["db.body"] = body;
            }

            span = transaction?.startChild({
              description,
              op: `db.${operation}`,
              origin: "auto.db.supabase",
              data,
            });
          }

          return Reflect.apply(target, thisArg, [])
            .then(
              (res) => {
                span?.setHttpStatus(res.status);
                span?.finish();

                if (self.options.errors && res.error) {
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

                  getCurrentHub().captureException(err, {
                    contexts: {
                      supabase: supabaseContext,
                    },
                  });
                }

                const shouldCreateBreadcrumb =
                  typeof self.options.shouldCreateBreadcrumb === "function"
                    ? self.options.shouldCreateBreadcrumb(shouldCreatePayload)
                    : true;

                if (self.options.breadcrumbs && shouldCreateBreadcrumb) {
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
                    self.options.studioLinks && !isRpc
                      ? buildStudioUrl(
                          thisArg.url.origin,
                          thisArg.schema,
                          table,
                          self.options.studioUrl
                        )
                      : undefined;
                  if (studioUrl) {
                    data["url"] = studioUrl;
                  }

                  if (Object.keys(data).length) {
                    breadcrumb["data"] = data;
                  }

                  getCurrentHub().addBreadcrumb(breadcrumb);
                }

                self.insights?.record({
                  domain: "db",
                  key: table,
                  operation,
                  ok: !res.error,
                  durationMs: Date.now() - startedAt,
                  startedAt,
                  errorCategory: res.error
                    ? classifySupabaseError(res.error)?.category
                    : undefined,
                  traceId: getV7TraceId(getCurrentHub),
                });

                return res;
              },
              (err) => {
                span?.setHttpStatus(500);
                span?.finish();

                self.insights?.record({
                  domain: "db",
                  key: table,
                  operation,
                  ok: false,
                  durationMs: Date.now() - startedAt,
                  startedAt,
                  traceId: getV7TraceId(getCurrentHub),
                });

                throw err;
              }
            )
            .then(...argumentsList);
        },
      }
    );
  }
}
