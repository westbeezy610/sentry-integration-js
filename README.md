<br/>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="logos/supabase-wordmark--dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="logos/supabase-wordmark--light.svg" />
    <img alt="Supabase logo" src="logos/supabase-wordmark--dark.svg" width="320" />
  </picture>
  <br />
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="logos/sentry-wordmark--dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="logos/sentry-wordmark--light.svg" />
    <img alt="Sentry logo" src="logos/sentry-wordmark--dark.svg" width="256" />
  </picture>
</p>

# @supabase/sentry-js-integration

Sentry JavaScript SDK Integration that can be used to instrument Supabase JavaScript SDK and collect traces, breadcrumbs and errors. The integration supports browser, Node, and edge environments.

See [Showcase](#showcase) section for detailed screenshots of what is captured.

> [!IMPORTANT]
> If you are using Sentry JavaScript SDK v7, reference [README-v7.md](README-v7.md) instead.

## Install

```sh
npm install @supabase/sentry-js-integration
```

## Usage

```js
import * as Sentry from "@sentry/browser";
import { SupabaseClient } from "@supabase/supabase-js";
import { supabaseIntegration } from "@supabase/sentry-js-integration";

Sentry.init({
  dsn: SENTRY_DSN,
  integrations: [
    supabaseIntegration(SupabaseClient, Sentry, {
      tracing: true,
      breadcrumbs: true,
      errors: true,
    }),
  ],
});
```

or

```js
import * as Sentry from "@sentry/browser";
import { createClient } from "@supabase/supabase-js";
import { supabaseIntegration } from "@supabase/sentry-js-integration";

const supabaseClient = createClient(SUPABASE_URL, SUPABASE_KEY);

Sentry.init({
  dsn: SENTRY_DSN,
  integrations: [
    supabaseIntegration(supabaseClient, Sentry, {
      tracing: true,
      breadcrumbs: true,
      errors: true,
    }),
  ],
});
```

## Options

| Option                   | Description                                                                                                                                         | Default   |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `tracing`                | Enable tracing instrumentation for database calls                                                                                                   | **true**  |
| `breadcrumbs`            | Enable capturing breadcrumbs for database calls                                                                                                     | **true**  |
| `errors`                 | Enable capturing non-throwable database errors as Sentry exceptions                                                                                 | **false** |
| `operations`             | Configures which query operations should be instrumented (`select`, `insert`, `upsert`, `update`, `delete`, `rpc`)                                  | **all**   |
| `sanitizeBody`           | Allows for modifying captured body values that are passed to insert, upsert, update, and rpc operations, before assigned to a span, breadcrumb, or error | -     |
| `shouldCreateSpan`       | Decide whether a span should be created based on the query payload used to capture this data                                                        | -         |
| `shouldCreateBreadcrumb` | Decide whether a breadcrumb should be created based on the query payload used to capture this data                                                  | -         |
| `auth`                   | Instrument auth (GoTrue) calls. `true` enables the default lifecycle set (`signUp`, `signIn*`, `verifyOtp`, `signOut`, `updateUser`, ...); pass an array of method names for full control. Hot-path cache reads (`getSession`, `getUser`) are available but off by default | **true** |
| `storage`                | Instrument storage calls (`upload`, `download`, `move`, `remove`, signed URLs, ...)                                                                 | **true**  |
| `functions`              | Instrument edge function invocations                                                                                                                | **true**  |
| `realtime`               | Instrument realtime channel lifecycles (subscribe status, removal)                                                                                  | **true**  |
| `insights`               | Aggregate per-table/auth/storage/function stats in-process (see [Supabase Insights](#supabase-insights))                                            | **false** |
| `sinks`                  | Destinations for captured telemetry (see [Sinks](#sinks--vendor-neutrality))                                                                        | **[]**    |
| `spans`                  | Span-budget preset: `"minimal"` (queries only), `"standard"` (defaults), `"full"` (adds hot-path auth reads). Explicit options always win.          | **"standard"** |
| `studioLinks`            | Attach a Supabase Studio Table Editor deep link to query spans/breadcrumbs (see [Studio deep links](#studio-deep-links))                            | **false** |
| `studioUrl`              | Base URL for Studio links - change for self-hosted Studio                                                                                           | **"https://supabase.com/dashboard"** |
| `debug`                  | Log instrumentation decisions to `console.debug` - invaluable when debugging SDK copy mismatches                                                     | **false** |

See https://github.com/supabase-community/sentry-integration-js/blob/master/index.d.ts for detailed options types.

> [!NOTE]
> Auth, storage, functions and realtime instrumentation are new in `0.4.0` and enabled by default. They only activate when an **initialized client instance** is passed to the integration (see [Per-request clients](#per-request-clients-nextjs-app-router-supabaasessr)). Set them to `false` if you don't want the extra spans.

### Auth, storage, functions & realtime

When a client **instance** is passed, the integration instruments the full Supabase surface - not just PostgREST queries:

```js
import * as Sentry from "@sentry/browser";
import { createClient } from "@supabase/supabase-js";
import { supabaseIntegration } from "@supabase/sentry-js-integration";

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

Sentry.init({
  dsn: SENTRY_DSN,
  integrations: [
    supabaseIntegration(supabase, Sentry, {
      // queries (default config shown)
      tracing: true,
      breadcrumbs: true,
      errors: true,
      // other domains (all default to true)
      auth: true,                 // or: ["signUp", "signInWithPassword", ...]
      storage: true,              // or: ["upload", "download", ...]
      functions: true,
      realtime: true,
    }),
  ],
});
```

Resulting spans/breadcrumbs:

| Domain    | Span name                          | Op                     | Notes                                                        |
| --------- | ---------------------------------- | ---------------------- | ------------------------------------------------------------ |
| queries   | `from(table)` / `rpc(fn)`          | `db.<operation>`       | as before, plus `rpc()` and `schema()` support               |
| auth      | `auth.signInWithPassword`          | `auth.<method>`        | never captures credentials, emails or request bodies         |
| storage   | `storage.from(bucket).upload(path)`| `storage.<method>`     | captures bucket and path identifiers only                    |
| functions | `functions.invoke(name)`           | `functions.invoke`     |                                                              |
| realtime  | `realtime.subscribe(topic)`        | `realtime.subscribe`   | span ends when the subscribe status callback fires           |

> [!IMPORTANT]
> Only structural identifiers are ever captured for these domains (table names, bucket names, file paths, function names, channel topics). Credentials, emails, file contents and user data are never recorded.

### Per-request clients (Next.js App Router, @supabase/ssr)

If you create clients per request (the `@supabase/ssr` / `createServerClient()` pattern), instrumentation must be applied to **each client**, because your Sentry config file and your application code can resolve to *different copies* of supabase-js - patching one does nothing for the other ([issue #18](https://github.com/supabase-community/sentry-integration-js/issues/18)).

Use `instrumentSupabaseClient` right where you create the client:

```js
import * as Sentry from "@sentry/nextjs";
import { instrumentSupabaseClient } from "@supabase/sentry-js-integration";

export function createRequestClient() {
  const client = createServerClient(SUPABASE_URL, SUPABASE_KEY, { cookies });
  instrumentSupabaseClient(client, Sentry); // idempotent - never double-instruments
  return client;
}
```

It's safe to combine with an init-time `supabaseIntegration` (the same copy is never patched twice), and it returns a disposer that unpatches everything it wrapped. Full walkthroughs: [Next.js guide](docs/guides/nextjs.md), [SvelteKit guide](docs/guides/sveltekit.md), [Remix guide](docs/guides/remix.md), [Nuxt guide](docs/guides/nuxt.md).

### Supabase Insights

Spans answer "what happened in this request". Insights answer "what is happening in this app":

```js
supabaseIntegration(supabase, Sentry, { insights: true });
```

```js
import { getSupabaseInsights, flushSupabaseInsights } from "@supabase/sentry-js-integration";

getSupabaseInsights();
// {
//   totals: { calls: 1240, errors: 17, durationMs: 89345 },
//   db: { tables: [{ key: "orders", calls: 400, errors: 3, avgMs: 42, p95Ms: 180, maxMs: 980, operations: { select: 380, insert: 20 } }], slowest: [...] },
//   auth: { methods: [...] },
//   storage: { buckets: [...] },
//   functions: { invocations: [...] },
//   realtime: { channels: [...] },
// }
```

Ship it anywhere:

```js
supabaseIntegration(supabase, Sentry, {
  insights: {
    flushIntervalMs: 60_000, // emit as a Sentry event every minute
    onFlush: (snapshot) => myAnalyticsEndpoint.post("/insights", snapshot),
  },
});
```

The aggregation layer is bounded in memory, never sends data on its own, and is the data layer for the planned hosted insights dashboard - see [docs/INSIGHTS.md](docs/INSIGHTS.md).

### Sinks & vendor neutrality

Sinks decouple *what* is captured from *where it goes*. A sink is a plain object - `{ name, record?, flush? }` - and user-provided sinks need nothing from this package:

```js
import { supabaseIntegration, otlpSink, webhookSink } from "@supabase/sentry-js-integration";

supabaseIntegration(supabase, Sentry, {
  insights: true, // sinks hook into the insights collector
  sinks: [
    // OTLP/JSON spans to any OpenTelemetry collector: Datadog, Honeycomb,
    // Grafana Tempo, Jaeger, New Relic, or a plain collector...
    otlpSink({ url: "http://localhost:4318/v1/traces", serviceName: "my-app" }),

    // ...or your own endpoint (receives the full snapshot on every flush)
    webhookSink("https://example.com/telemetry", { headers: { authorization: `Bearer ${token}` } }),
  ],
});
```

`otlpSink` queues one span per captured operation and POSTs OTLP/JSON batches on flush, with a hard memory bound (`maxBatchSize`) and drop-counting on transport failures - telemetry never breaks your app. Custom sinks:

```js
sinks: [
  {
    name: "my-warehouse",
    record: (entry) => batcher.add(entry),   // per operation, synchronous
    flush: async (snapshot) => warehouse.write(snapshot), // per flush
  },
]
```

### Span presets

Cost control in one option - `spans: "minimal" | "standard" | "full"`:

- **minimal** - query spans only (auth/storage/functions/realtime spans off). For high-volume SSR apps or strict span budgets.
- **standard** - the documented defaults (default).
- **full** - standard plus hot-path auth cache reads (`getSession`, `getUser`).

Explicit options always win over the preset, so `spans: "minimal", auth: true` keeps auth on.

### Studio deep links

```js
supabaseIntegration(supabase, Sentry, { studioLinks: true });
```

Query spans and breadcrumbs gain a `db.studio_url` attribute (and a `url` breadcrumb field) pointing at the Supabase Studio Table Editor for the queried table - e.g. `https://supabase.com/dashboard/project/<ref>/editor/public.orders`. For self-hosted Studio, pass `studioUrl: "https://studio.selfhosted.example"`. Links are only constructed for `*.supabase.co` hosts unless `studioUrl` is provided explicitly.

### Data contract

The insights snapshot shape is a versioned contract: [`schema/insights-snapshot-v1.schema.json`](schema/insights-snapshot-v1.schema.json). v1 fields never break; additive changes bump the minor version. Build dashboards, alert rules, and CI gates against it - the shipped [`supabase-observability-gate`](#ci-regression-gate) does exactly that.

### Debugging instrumentation

If nothing shows up in Sentry (most often a supabase-js copy mismatch in server bundles), enable debug logging:

```js
supabaseIntegration(supabase, Sentry, { debug: true });
```

Or run the diagnostic CLI against your project:

```sh
npx supabase-sentry-doctor
```

It scans your Sentry setup and reports duplicate-span misconfigurations, class-copy mismatch risks, missing error capture, and whether you should be on Sentry's built-in v9 integration instead.

### AI agent integrations (MCP)

This package ships a Model Context Protocol server that exposes its telemetry and diagnostics as tools for AI coding agents (Cursor, Claude Code, ...):

```sh
npx supabase-observability-mcp
```

Agents can pull the live insights snapshot, diagnose a project's wiring, classify any Supabase error into an actionable taxonomy, and gate snapshots for regressions - see [docs/AGENT-INTEGRATIONS.md](docs/AGENT-INTEGRATIONS.md).

### Error taxonomy

Captured errors are automatically classified when a known Supabase pattern matches (Postgres codes like `42501`, PGRST codes, GoTrue messages, storage errors), carrying `error.taxonomy` with a root-cause hint and documentation URL. Insights aggregate them under `issues`:

```js
{
  issues: [
    {
      category: "rls_violation",
      errors: 41,
      keys: [{ key: "profiles", count: 38 }],
    },
  ],
  db: {
    repeats: [{ key: "orders", calls: 40, maxInTrace: 12, n1: true }],
  },
}
```

`db.repeats` flags same-table operations repeated within a single trace - your N+1 candidates. The taxonomy is also available programmatically:

```js
import { classifySupabaseError } from "@supabase/sentry-js-integration";

classifySupabaseError({ code: "42501", message: "new row violates row-level security policy" });
// { category: "rls_violation", title, hint, severity, actionable, docUrl }
```

### CI regression gate

Make the insights contract load-bearing: snapshot before, snapshot after, gate.

```sh
npx supabase-observability-gate baseline.json current.json
# exit 0 = no regressions, exit 1 = p95/error regressions or new failing keys
```

```js
// produce snapshots via onFlush or programmatically:
import { flushSupabaseInsights } from "@supabase/sentry-js-integration";
const snapshot = flushSupabaseInsights(Sentry);
```

### Which integration should I use?

|                                                    | This package (`@supabase/sentry-js-integration`) | Sentry v9.14+ built-in |
| -------------------------------------------------- | ------------------------------------------------ | ---------------------- |
| Sentry SDK v7                                      | ✅ `SupabaseIntegration` class                    | ❌                     |
| Sentry SDK v8                                      | ✅ `supabaseIntegration`                         | ❌                     |
| Sentry SDK v9.14+                                  | ✅                                               | ✅                     |
| Query spans, breadcrumbs, errors                   | ✅                                               | ✅                     |
| `rpc()` / `schema()` instrumentation               | ✅                                               | ❌                     |
| Auth / Storage / Functions / Realtime              | ✅                                               | ❌                     |
| `sanitizeBody`, operation filters                  | ✅                                               | ❌ (`sendOperationData` only) |
| In-app insights aggregation                        | ✅                                               | ❌                     |


### Removing duplicated http/fetch spans

If you are using built-in `Http`, `Fetch` or `nativeNodeFetchIntegration` integrations in your current Sentry setup, you might want to skip some of the spans that will be already covered by `supabaseIntegration`. Here's a quick snippet how to do that:

```js
import * as Sentry from "@sentry/browser";
import { SupabaseClient } from "@supabase/supabase-js";
import { supabaseIntegration } from "@supabase/sentry-js-integration";

Sentry.init({
  dsn: SENTRY_DSN,
  integrations: [
    supabaseIntegration(SupabaseClient, Sentry, {
      tracing: true,
      breadcrumbs: true,
      errors: true,
    }),

    // @sentry/browser
    Sentry.browserTracingIntegration({
      shouldCreateSpanForRequest: (url) => {
        return !url.startsWith(`${SUPABASE_URL}/rest`);
      },
    }),

    // or @sentry/node
    Sentry.httpIntegration({
      tracing: {
        ignoreOutgoingRequests: (url) => {
          return url.startsWith(`${SUPABASE_URL}/rest`);
        },
      },
    }),

    // or @sentry/node with Fetch support
    Sentry.nativeNodeFetchIntegration({
      ignoreOutgoingRequests: (url) => {
        return url.startsWith(`${SUPABASE_URL}/rest`);
      },
    }),

    // or @sentry/WinterCGFetch for Next.js Middleware & Edge Functions
    Sentry.winterCGFetchIntegration({
      breadcrumbs: true,
      shouldCreateSpanForRequest: (url) => {
        return !url.startsWith(`${SUPABASE_URL}/rest`);
      },
    }),
  ],
});
```

<details>
  <summary>
    <h2>Example Next.js configuration</h2>
  </summary>

See this example for a setup with Next.js to cover browser, server, and edge environments. First, run through the [Sentry Next.js wizard](https://docs.sentry.io/platforms/javascript/guides/nextjs/#install) to generate the base Next.js configuration. Then add the Supabase Sentry Integration to all your `Sentry.init` calls with the appropriate filters.

`sentry.client.config.ts`

```js sentry.client.config.ts
import * as Sentry from "@sentry/nextjs";
import { SupabaseClient } from "@supabase/supabase-js";
import { supabaseIntegration } from "@supabase/sentry-js-integration";

Sentry.init({
  dsn: SENTRY_DSN,
  // Adjust this value in production, or use tracesSampler for greater control
  tracesSampleRate: 1,

  // Setting this option to true will print useful information to the console while you're setting up Sentry.
  debug: true,

  replaysOnErrorSampleRate: 1.0,

  // This sets the sample rate to be 10%. You may want this to be 100% while
  // in development and sample at a lower rate in production
  replaysSessionSampleRate: 0.1,

  // You can remove this option if you're not planning to use the Sentry Session Replay feature:
  integrations: [
    Sentry.replayIntegration({
      // Additional Replay configuration goes in here, for example:
      maskAllText: true,
      blockAllMedia: true,
    }),
    supabaseIntegration(SupabaseClient, Sentry, {
      tracing: true,
      breadcrumbs: true,
      errors: true,
    }),
    Sentry.browserTracingIntegration({
      shouldCreateSpanForRequest: (url) => {
        return !url.startsWith(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest`);
      },
    }),
  ],
});
```

`sentry.server.config.ts`

```js sentry.server.config.ts
import * as Sentry from "@sentry/nextjs";
import { SupabaseClient } from "@supabase/supabase-js";
import { supabaseIntegration } from "@supabase/sentry-js-integration";

Sentry.init({
  dsn: SENTRY_DSN,
  integrations: [
    supabaseIntegration(SupabaseClient, Sentry, {
      tracing: true,
      breadcrumbs: true,
      errors: true,
    }),
    Sentry.nativeNodeFetchIntegration({
      ignoreOutgoingRequests: (url) => {
        console.log(
          "server",
          `${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest`,
          url
        );
        return url.startsWith(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest`);
      },
    }),
  ],

  // Adjust this value in production, or use tracesSampler for greater control
  tracesSampleRate: 1,

  // Setting this option to true will print useful information to the console while you're setting up Sentry.
  debug: true,
});
```

`sentry.edge.config.ts`

```js sentry.edge.config.ts
import * as Sentry from "@sentry/nextjs";
import { SupabaseClient } from "@supabase/supabase-js";
import { supabaseIntegration } from "@supabase/sentry-js-integration";

Sentry.init({
  dsn: SENTRY_DSN,
  integrations: [
    supabaseIntegration(SupabaseClient, Sentry, {
      tracing: true,
      breadcrumbs: true,
      errors: true,
    }),
    Sentry.winterCGFetchIntegration({
      breadcrumbs: true,
      shouldCreateSpanForRequest: (url) => {
        return !url.startsWith(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest`);
      },
    }),
  ],
  // Adjust this value in production, or use tracesSampler for greater control
  tracesSampleRate: 1,

  // Setting this option to true will print useful information to the console while you're setting up Sentry.
  debug: true,
});
```

```js instrumentation.ts
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./sentry.server.config");
  }

  if (process.env.NEXT_RUNTIME === "edge") {
    await import("./sentry.edge.config");
  }
}
```

Afterward build your application (`npm run build`) and start it locally (`npm run start`). You will now see the transactions being logged in the terminal when making supabase-js requests.

</details>

## Guides

- [Next.js (App Router, Pages Router, Middleware)](docs/guides/nextjs.md) - includes the fix for [issue #18](https://github.com/supabase-community/sentry-integration-js/issues/18)
- [SvelteKit](docs/guides/sveltekit.md)
- [Remix](docs/guides/remix.md)
- [Nuxt](docs/guides/nuxt.md)

Strategy and project direction:

- [Next steps playbook](docs/NEXT-STEPS.md) - the step-by-step launch sequence
- [Platform architecture](docs/PLATFORM.md) - from integration to vendor-neutral platform
- [Supabase Insights](docs/INSIGHTS.md) - the aggregation layer and hosted product plan
- [Strategy](docs/STRATEGY.md) - positioning vs Sentry's built-in integration, monetization ladder, open questions
- [Roadmap](docs/ROADMAP.md)
- [Changelog](CHANGELOG.md)

## Support & sponsorship

This package is maintained as community open source. Support channels:

- [GitHub issues](https://github.com/supabase-community/sentry-integration-js/issues) for bugs and feature requests
- [Supabase Discord](https://discord.supabase.com) `#help` channel for usage questions
- [Sentry Discord](https://discord.gg/sentry) for Sentry-side questions

Companies relying on this integration in production can prioritize their needs via
[commercial support](docs/COMMERCIAL-SUPPORT.md), and everyone can support maintenance
through [GitHub Sponsors](https://github.com/sponsors/supabase).

## Developing

Run library unit tests:

```sh
npm install
npm run lint
npm run test
```

Try the diagnostic CLI against any project:

```sh
node bin/supabase-sentry-doctor.mjs /path/to/project
```

Run types tests for SDK v8:

```sh
cd tests-types/v8
npm install
npm run test
```

Run types tests for SDK v7:

```sh
cd tests-types/v7
npm install
npm run test
```

## Publishing

```sh
# Add new files to package.json#files if applicable
npm version <patch|minor|major>
git push --follow-tags
npm publish
```

Then bump release version + changelog in [https://github.com/supabase-community/sentry-integration-js/releases](https://github.com/supabase-community/sentry-integration-js/releases).

## Showcase

_(click to enlarge image)_

### Server-side Traces

<table>
  <tr>
    <td valign="top"><img src="screenshots/server-side.png" width="320" /></td>
    <td valign="top"><img src="screenshots/server-side-details.png" width="320" /></td>
  </tr>
</table>

### Client-side Traces

<table>
  <tr>
    <td valign="top"><img src="screenshots/client-side.png" width="320" /></td>
    <td valign="top"><img src="screenshots/client-side-details.png" width="320" /></td>
  </tr>
</table>

### Capturing Non-throwable Errors

<table>
  <tr>
    <td valign="top"><img src="screenshots/errors.png" width="320" /></td>
  </tr>
</table>

### Breadcrumbs

<table>
  <tr>
    <td valign="top"><img src="screenshots/breadcrumbs.png" width="320" /></td>
  </tr>
</table>

### Payload Sanitization

<table>
  <tr>
    <td valign="top"><img src="screenshots/body-sanitization.png" width="320" /></td>
  </tr>
</table>
