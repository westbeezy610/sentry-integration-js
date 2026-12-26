export function isPlainObject(wat) {
  return Object.prototype.toString.call(wat) === "[object Object]";
}

export const AVAILABLE_OPERATIONS = [
  "select",
  "insert",
  "upsert",
  "update",
  "delete",
  "rpc",
];

export const AVAILABLE_AUTH_METHODS = [
  "signUp",
  "signInWithPassword",
  "signInWithOtp",
  "signInWithOAuth",
  "signInWithSSO",
  "signInWithIdToken",
  "signInAnonymously",
  "verifyOtp",
  "resend",
  "resetPasswordForEmail",
  "signOut",
  "getSession",
  "getUser",
  "updateUser",
  "setSession",
  "refreshSession",
  "reauthenticate",
  "exchangeCodeForSession",
  "getUserIdentities",
  "linkIdentity",
  "unlinkIdentity",
];

// Authentication lifecycle operations that make real network requests and are
// worth a span. Hot-path cache reads (`getSession`, `getUser`) are available
// but disabled by default, as they're called on every request in SSR apps and
// would multiply span volume without adding much signal.
export const DEFAULT_AUTH_METHODS = [
  "signUp",
  "signInWithPassword",
  "signInWithOtp",
  "signInWithOAuth",
  "signInWithSSO",
  "signInWithIdToken",
  "signInAnonymously",
  "verifyOtp",
  "resend",
  "resetPasswordForEmail",
  "signOut",
  "updateUser",
  "setSession",
  "refreshSession",
  "reauthenticate",
  "exchangeCodeForSession",
  "getUserIdentities",
  "linkIdentity",
  "unlinkIdentity",
];

export const AVAILABLE_STORAGE_METHODS = [
  "upload",
  "update",
  "move",
  "copy",
  "remove",
  "download",
  "list",
  "exists",
  "createSignedUrl",
  "createSignedUrls",
  "createSignedUploadUrl",
  "uploadToSignedUrl",
];

// Sync methods (`getPublicUrl`, `info`) are intentionally excluded - they
// never touch the network and return plain objects, not promises.
export const DEFAULT_STORAGE_METHODS = [...AVAILABLE_STORAGE_METHODS];

export const AVAILABLE_FUNCTIONS_METHODS = ["invoke"];

export const DEFAULT_OPTIONS = {
  tracing: true,
  breadcrumbs: true,
  errors: false,
  operations: [...AVAILABLE_OPERATIONS],
  auth: true,
  storage: true,
  functions: true,
  realtime: true,
  insights: false,
  sinks: [],
  spans: "standard",
  studioLinks: false,
  studioUrl: "https://supabase.com/dashboard",
  debug: false,
  shouldCreateSpan: undefined,
  shouldCreateBreadcrumb: undefined,
  sanitizeBody: undefined,
};

// Aliases kept for backwards- and forwards-compatibility with supabase-js
// method naming across versions (eg. `verifyOTP` vs `verifyOtp`).
const METHOD_ALIASES = {
  verifyOTP: "verifyOtp",
};

export function validateOption(availableOptions, key, value) {
  if (!availableOptions.includes(key)) {
    throw new Error(`Unknown option: ${key}`);
  }

  if (key === "operations") {
    if (!Array.isArray(value)) {
      throw new TypeError(`operations should be an array`);
    }

    for (const operation of value) {
      if (!AVAILABLE_OPERATIONS.includes(operation)) {
        throw new Error(`Unknown operation: ${operation}`);
      }
    }
  }

  if (key === "auth" || key === "storage" || key === "functions") {
    validateDomainOption(key, value);
  }

  if (key === "realtime" && typeof value !== "boolean") {
    throw new TypeError(`realtime should be a boolean`);
  }

  if (key === "sinks") {
    if (!Array.isArray(value)) {
      throw new TypeError("`sinks` should be an array of sink objects");
    }
    for (const sink of value) {
      if (!isPlainObject(sink) || typeof sink.name !== "string") {
        throw new TypeError(
          "each sink should be an object with a `name` string"
        );
      }
      if (
        typeof sink.record !== "function" &&
        typeof sink.flush !== "function"
      ) {
        throw new TypeError(
          `sink "${sink.name}" must implement record(), flush(), or both`
        );
      }
    }
  }

  if (key === "spans" && !["minimal", "standard", "full"].includes(value)) {
    throw new TypeError(
      `spans should be one of "minimal", "standard", "full"`
    );
  }

  if (key === "studioLinks" && typeof value !== "boolean") {
    throw new TypeError(`studioLinks should be a boolean`);
  }

  if (
    key === "studioUrl" &&
    (typeof value !== "string" || !value.length)
  ) {
    throw new TypeError(`studioUrl should be a string`);
  }

  if (key === "debug" && typeof value !== "boolean") {
    throw new TypeError(`debug should be a boolean`);
  }

  if (key === "insights" && value !== false && !isPlainObject(value)) {
    if (typeof value !== "boolean") {
      throw new TypeError(
        "insights should be a boolean or an object with `flushIntervalMs` and/or `onFlush` properties"
      );
    }
  }

  if (key === "shouldCreateSpan" && typeof value !== "function") {
    throw new TypeError(
      "shouldCreateSpan should be a function that returns a boolean"
    );
  }

  if (key === "shouldCreateBreadcrumb" && typeof value !== "function") {
    throw new TypeError(
      "shouldCreateBreadcrumb should be a function that returns a boolean"
    );
  }

  if (key === "sanitizeBody" && typeof value !== "function") {
    throw new TypeError(
      "sanitizeBody should be a function that returns a valid data object"
    );
  }
}

function validateDomainOption(key, value) {
  if (typeof value === "boolean") {
    return;
  }

  if (!Array.isArray(value)) {
    throw new TypeError(
      `${key} should be a boolean or an array of method names`
    );
  }

  const available =
    key === "auth"
      ? AVAILABLE_AUTH_METHODS
      : key === "storage"
        ? AVAILABLE_STORAGE_METHODS
        : AVAILABLE_FUNCTIONS_METHODS;

  for (const method of value) {
    const normalized = METHOD_ALIASES[method] ?? method;
    if (!available.includes(normalized)) {
      throw new Error(`Unknown ${key} method: ${method}`);
    }
  }
}

// Resolves `boolean | string[]` domain options into a concrete method list.
export function resolveEnabledMethods(option, defaultMethods, availableMethods) {
  if (option === true) {
    return defaultMethods;
  }
  if (option === false || option === undefined) {
    return [];
  }
  return [...new Set(option.map((m) => METHOD_ALIASES[m] ?? m))].filter((m) =>
    availableMethods.includes(m)
  );
}

/**
 * Applies the `spans` cost preset to the merged options object, but only for
 * fields the user did not pass explicitly - explicit options always win.
 *
 *   - "minimal": query spans only (no auth/storage/functions/realtime spans).
 *     For high-volume SSR apps or strict span budgets.
 *   - "standard": the documented defaults (default).
 *   - "full": standard plus hot-path auth cache reads (getSession/getUser).
 */
export function applySpansPreset(options, explicitlyPassed) {
  switch (options.spans) {
    case "minimal": {
      for (const key of ["auth", "storage", "functions", "realtime"]) {
        if (!explicitlyPassed.has(key)) {
          options[key] = false;
        }
      }
      break;
    }
    case "full": {
      if (!explicitlyPassed.has("auth") && options.auth === true) {
        options.auth = [...AVAILABLE_AUTH_METHODS];
      }
      break;
    }
    default:
      break;
  }
}

/**
 * Builds a Supabase Studio deep link to the Table Editor for a captured
 * query (resolves upstream issue #2). Returns `undefined` when the URL is
 * not a `<project-ref>.supabase.co` host, so self-hosted and custom-domain
 * setups stay clean unless `studioUrl` provides a base explicitly.
 */
export function buildStudioUrl(supabaseUrl, schema, table, studioBase) {
  if (!studioBase) {
    return undefined;
  }
  try {
    const url = new URL(supabaseUrl);
    if (!/(^|\.)supabase\.co$/.test(url.hostname)) {
      return undefined;
    }
    const projectRef = url.hostname.split(".")[0];
    return `${studioBase.replace(/\/+$/, "")}/project/${projectRef}/editor/${
      schema ?? "public"
    }.${table}`;
  } catch {
    return undefined;
  }
}

export function isRpcCall(url) {
  return url.pathname.includes("/rpc/");
}

export function extractOperation(method, headers = {}) {
  switch (method) {
    case "GET": {
      return "select";
    }
    case "POST": {
      if (headers["Prefer"]?.includes("resolution=")) {
        return "upsert";
      } else {
        return "insert";
      }
    }
    case "PATCH": {
      return "update";
    }
    case "DELETE": {
      return "delete";
    }
  }
}

export const SPAN_STATUS_OK = 1;
export const SPAN_STATUS_ERROR = 2;

export function createDebugLogger(enabled) {
  if (!enabled || typeof console === "undefined") {
    return () => {};
  }
  return (...args) => {
    try {
      console.debug("[supabaseIntegration]", ...args);
    } catch {
      // Console can be unavailable in exotic sandboxes - never let debugging break the app.
    }
  };
}

/**
 * Tracks which objects have been instrumented and keeps their original method
 * implementations, so they can be restored later (used by tests and by the
 * `instrumentSupabaseClient` disposer).
 *
 * Entries are merged per object, so patching multiple methods of the same
 * object never loses previously-captured originals.
 *
 * The registry is also globally aware: two instrumentation instances (eg. an
 * init-time `supabaseIntegration` plus per-request `instrumentSupabaseClient`
 * calls) can never double-patch the same method, which would emit duplicate
 * spans. Restoring releases the global marks, so instrumentation can be
 * re-applied afterwards.
 */
const globallyPatched = new WeakMap(); // owner -> Set<method>

export function createRegistry() {
  const map = new Map();

  return {
    has(obj, method) {
      const entry = map.get(obj);
      if (entry && Object.prototype.hasOwnProperty.call(entry, method)) {
        return true;
      }
      const globalSet = globallyPatched.get(obj);
      return globalSet ? globalSet.has(method) : false;
    },
    add(obj, methods) {
      map.set(obj, { ...map.get(obj), ...methods });

      let globalSet = globallyPatched.get(obj);
      if (!globalSet) {
        globalSet = new Set();
        globallyPatched.set(obj, globalSet);
      }
      for (const method of Object.keys(methods)) {
        globalSet.add(method);
      }
    },
    restore() {
      for (const [obj, methods] of map.entries()) {
        for (const [method, impl] of Object.entries(methods)) {
          try {
            obj[method] = impl;
          } catch {
            // Read-only properties (eg. getters on frozen objects) - skip.
          }
          const globalSet = globallyPatched.get(obj);
          if (globalSet) {
            globalSet.delete(method);
            if (!globalSet.size) {
              globallyPatched.delete(obj);
            }
          }
        }
      }
      map.clear();
    },
  };
}

export const FILTER_MAPPINGS = {
  eq: "eq",
  neq: "neq",
  gt: "gt",
  gte: "gte",
  lt: "lt",
  lte: "lte",
  like: "like",
  "like(all)": "likeAllOf",
  "like(any)": "likeAnyOf",
  ilike: "ilike",
  "ilike(all)": "ilikeAllOf",
  "ilike(any)": "ilikeAnyOf",
  is: "is",
  in: "in",
  cs: "contains",
  cd: "containedBy",
  sr: "rangeGt",
  nxl: "rangeGte",
  sl: "rangeLt",
  nxr: "rangeLte",
  adj: "rangeAdjacent",
  ov: "overlaps",
  fts: "",
  plfts: "plain",
  phfts: "phrase",
  wfts: "websearch",
  not: "not",
};

export function translateFiltersIntoMethods(key, query) {
  if (query === "" || query === "*") {
    return `select(*)`;
  }

  if (key === "select") {
    return `select(${query})`;
  }

  if (key === "or" || key.endsWith(".or")) {
    return `${key}${query}`;
  }

  const [filter, ...value] = query.split(".");

  let method;
  // Handle optional `configPart` of the filter
  if (filter.startsWith("fts")) {
    method = "textSearch";
  } else if (filter.startsWith("plfts")) {
    method = "textSearch[plain]";
  } else if (filter.startsWith("phfts")) {
    method = "textSearch[phrase]";
  } else if (filter.startsWith("wfts")) {
    method = "textSearch[websearch]";
  } else {
    method = FILTER_MAPPINGS[filter] || "filter";
  }

  return `${method}(${key}, ${value.join(".")})`;
}
